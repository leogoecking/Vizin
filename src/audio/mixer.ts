export type AudioChannel = 'music' | 'ambience' | 'effects';
export type Volume = 'master' | AudioChannel;

export interface AmbienceTrack {
  readonly id: string;
  readonly label: string;
  readonly src: string;
}

export interface MusicTrack {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly src: string;
}

export interface AudioMediaElement {
  src: string;
  preload: string;
  currentTime: number;
  paused?: boolean;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute?(name: string): void;
}

export interface AudioAssets {
  readonly music?: readonly MusicTrack[];
  readonly ambience?: readonly AmbienceTrack[];
  readonly effects?: string;
}

export const AUDIO_CHANNELS = ['music', 'ambience', 'effects'] as const;
export const AUDIO_KEY = 'vizin.audio.v1';
export const DEFAULT_AUDIO = {
  master: 100,
  music: 25,
  ambience: 20,
  effects: 100,
  muted: false,
  ambienceId: 'chuva',
  musicEnabled: true,
};
export type AudioPreferences = typeof DEFAULT_AUDIO;
export type AudioStatus = 'off' | 'loading' | 'playing' | 'interrupted' | 'error';
type AudioStorage = Pick<Storage, 'getItem' | 'setItem'>;

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.min(100, Math.max(0, value))) : fallback;
}

function loadPreferences(storage: AudioStorage | null, ambiences: readonly AmbienceTrack[]): AudioPreferences {
  const defaultId = ambiences[0]?.id ?? '';
  try {
    const saved: Partial<AudioPreferences> | null = JSON.parse(storage?.getItem(AUDIO_KEY) ?? 'null');
    const validId = saved?.ambienceId === ''
      ? ''
      : typeof saved?.ambienceId === 'string' && ambiences.some((t) => t.id === saved.ambienceId)
        ? saved.ambienceId : defaultId;
    return {
      master: volume(saved?.master, DEFAULT_AUDIO.master),
      music: volume(saved?.music, DEFAULT_AUDIO.music),
      ambience: volume(saved?.ambience, DEFAULT_AUDIO.ambience),
      effects: volume(saved?.effects, DEFAULT_AUDIO.effects),
      muted: saved?.muted === true,
      ambienceId: validId,
      musicEnabled: saved?.musicEnabled === false ? false : true,
    };
  } catch {
    return { ...DEFAULT_AUDIO, ambienceId: defaultId };
  }
}

interface Playback {
  context: AudioContext;
  master: GainNode;
  channels: Record<AudioChannel, GainNode>;
  abort: AbortController;
  ambienceAbort: AbortController | null;
  ambienceToken: number;
  ambienceSource: AudioBufferSourceNode | null;
  musicElement: AudioMediaElement | null;
  musicSource: MediaElementAudioSourceNode | null;
  musicToken: number;
  sources: Set<AudioBufferSourceNode>;
  initializing: boolean;
  loading: boolean;
  resume?: Promise<void>;
}

/** Um mixer por página. A interface e a conexão da sala podem mudar sem recriar o áudio. */
export class AudioMixer {
  private playback: Playback | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly listeners = new Set<() => void>();
  private settings: AudioPreferences;
  private status: AudioStatus = 'off';
  private failed: AudioChannel[] = [];
  private disposed = false;
  private effect: AudioBufferSourceNode | null = null;
  private trackIndex = 0;

  constructor(
    private readonly assets: AudioAssets,
    private readonly storage: AudioStorage | null,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
    private readonly request: typeof fetch = (...args) => fetch(...args),
    private readonly createMedia: () => AudioMediaElement = () => {
      const el = new Audio();
      el.preload = 'none';
      return el as unknown as AudioMediaElement;
    },
  ) {
    this.settings = loadPreferences(storage, this.ambiences);
  }

  get ambiences(): readonly AmbienceTrack[] {
    return this.assets.ambience ?? [];
  }

  get musicTracks(): readonly MusicTrack[] {
    return this.assets.music ?? [];
  }

  get currentTrack(): MusicTrack | null {
    return this.musicTracks[this.trackIndex] ?? null;
  }

  get state() {
    return {
      status: this.status,
      preferences: { ...this.settings },
      failed: [...this.failed],
      currentTrack: this.currentTrack,
    };
  }

  available(channel: AudioChannel): boolean {
    if (channel === 'music') return this.musicTracks.length > 0;
    if (channel === 'ambience') return this.ambiences.length > 0;
    return this.assets.effects !== undefined;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    listener();
    return () => { this.listeners.delete(listener); };
  }

  setVolume(channel: Volume, value: number): void {
    this.settings[channel] = volume(value, this.settings[channel]);
    this.updatePreferences();
  }

  setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.updatePreferences();
  }

  async setMusicEnabled(enabled: boolean): Promise<void> {
    if (!this.available('music')) return;
    if (this.settings.musicEnabled !== enabled) {
      this.settings.musicEnabled = enabled;
      this.persistPreferences();
      this.notify();
    }
    const run = this.playback;
    if (!run || this.disposed) return;
    if (enabled) {
      await this.playMusicTrack(run, this.trackIndex, true, 0);
    } else {
      this.stopMusicElement(run, false);
      this.setFailed('music', false);
      this.syncStatus(run);
    }
  }

  async nextTrack(): Promise<void> {
    if (this.musicTracks.length === 0) return;
    this.trackIndex = (this.trackIndex + 1) % this.musicTracks.length;
    this.notify();
    const run = this.playback;
    if (!run || !this.settings.musicEnabled || this.disposed) return;
    await this.playMusicTrack(run, this.trackIndex, true, 0);
  }

  async selectAmbience(id: string): Promise<void> {
    if (id !== '' && !this.ambiences.some((track) => track.id === id)) return;
    const same = id === this.settings.ambienceId;
    if (!same) {
      this.settings.ambienceId = id;
      this.persistPreferences();
      this.notify();
    }
    const run = this.playback;
    if (!run || this.disposed) return;
    if (id === '') {
      run.ambienceAbort?.abort();
      run.ambienceAbort = null;
      run.ambienceToken++;
      this.stopAmbienceSource(run);
      this.setFailed('ambience', false);
      this.syncStatus(run);
      return;
    }
    if (same && run.ambienceSource && !this.failed.includes('ambience')) return;
    await this.loadAndPlayAmbience(run, id, true);
  }

  private persistPreferences(): void {
    try { this.storage?.setItem(AUDIO_KEY, JSON.stringify(this.settings)); }
    catch { /* Preferências continuam disponíveis para esta página. */ }
  }

  private updatePreferences(): void {
    this.persistPreferences();
    if (this.playback) this.setGains(this.playback, true);
    this.notify();
  }

  private setGains(run: Playback, smooth: boolean): void {
    const set = (node: GainNode, value: number) => {
      if (!smooth) { node.gain.value = value; return; }
      const now = run.context.currentTime;
      node.gain.cancelScheduledValues(now);
      node.gain.setTargetAtTime(value, now, 0.025);
    };
    set(run.master, this.settings.muted ? 0 : this.settings.master / 100);
    for (const channel of AUDIO_CHANNELS) set(run.channels[channel], this.settings[channel] / 100);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private changeStatus(status: AudioStatus): void {
    this.status = status;
    this.notify();
  }

  private setFailed(channel: AudioChannel, isFailed: boolean): void {
    const failed = new Set(this.failed);
    if (isFailed) failed.add(channel);
    else failed.delete(channel);
    this.failed = AUDIO_CHANNELS.filter((item) => failed.has(item));
  }

  private activeChannels(): AudioChannel[] {
    const active: AudioChannel[] = [];
    if (this.available('music') && this.settings.musicEnabled) active.push('music');
    if (this.available('ambience') && this.settings.ambienceId !== '') active.push('ambience');
    if (this.available('effects')) active.push('effects');
    return active;
  }

  private stopAmbienceSource(run: Playback): void {
    const prev = run.ambienceSource;
    if (!prev) return;
    run.ambienceSource = null;
    prev.onended = null;
    prev.stop();
    prev.disconnect();
    run.sources.delete(prev);
  }

  private stopMusicElement(run: Playback, disconnectSource: boolean): void {
    run.musicToken++;
    const el = run.musicElement;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.pause();
      if (el.removeAttribute) el.removeAttribute('src');
      else el.src = '';
      el.load();
    }
    if (disconnectSource) {
      run.musicSource?.disconnect();
      run.musicSource = null;
      run.musicElement = null;
    }
  }

  private async playMusicTrack(run: Playback, index: number, fadeIn: boolean, attempts: number): Promise<boolean> {
    const track = this.musicTracks[index];
    if (!track) return false;
    const token = ++run.musicToken;

    let el = run.musicElement;
    if (!el) {
      try {
        el = this.createMedia();
        el.preload = 'none';
        const node = run.context.createMediaElementSource(el as unknown as HTMLMediaElement);
        node.connect(run.channels.music);
        run.musicElement = el;
        run.musicSource = node;
      } catch {
        if (this.playback !== run || run.musicToken !== token) return false;
        this.setFailed('music', true);
        if (!run.initializing) this.notify();
        return false;
      }
    }

    el.onended = null;
    el.onerror = null;
    el.src = track.src;
    el.currentTime = 0;

    if (fadeIn) {
      const gain = run.channels.music.gain;
      const now = run.context.currentTime;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(0, now);
      gain.setTargetAtTime(this.settings.music / 100, now, 0.06);
    }

    const handleFailure = async (): Promise<boolean> => {
      if (this.playback !== run || run.musicToken !== token || !this.settings.musicEnabled) return false;
      run.musicToken++;
      if (attempts + 1 < this.musicTracks.length) {
        this.trackIndex = (index + 1) % this.musicTracks.length;
        this.notify();
        return this.playMusicTrack(run, this.trackIndex, false, attempts + 1);
      }
      this.stopMusicElement(run, false);
      this.setFailed('music', true);
      if (!run.initializing) {
        const active = this.activeChannels();
        if (active.length > 0 && active.every((channel) => this.failed.includes(channel))) this.stop('error');
        else this.notify();
      }
      return false;
    };

    el.onended = () => {
      if (this.playback !== run || run.musicToken !== token || !this.settings.musicEnabled) return;
      this.trackIndex = (index + 1) % this.musicTracks.length;
      this.notify();
      void this.playMusicTrack(run, this.trackIndex, false, 0);
    };
    el.onerror = () => { void handleFailure(); };

    try {
      await el.play();
      if (this.playback !== run || run.musicToken !== token) return false;
      this.setFailed('music', false);
      if (!run.initializing) this.notify();
      return true;
    } catch {
      return handleFailure();
    }
  }

  private async loadAndPlayAmbience(run: Playback, id: string, fadeIn: boolean): Promise<boolean> {
    const track = this.ambiences.find((item) => item.id === id);
    if (!track) return false;
    run.ambienceAbort?.abort();
    const ctrl = new AbortController();
    run.ambienceAbort = ctrl;
    const token = ++run.ambienceToken;
    const key = `ambience:${track.id}`;
    const cached = this.buffers.has(key);

    if (!cached && !run.initializing) {
      run.loading = true;
      this.changeStatus('loading');
    }

    try {
      let buffer = this.buffers.get(key);
      if (!buffer) {
        const response = await this.request(track.src, { signal: ctrl.signal });
        if (!response.ok) throw new Error('Áudio indisponível');
        const data = await response.arrayBuffer();
        if (this.playback !== run || run.ambienceToken !== token) return false;
        buffer = await run.context.decodeAudioData(data);
        if (this.playback !== run || run.ambienceToken !== token) return false;
        this.buffers.set(key, buffer);
      }

      if (this.playback !== run || run.ambienceToken !== token) return false;
      this.stopAmbienceSource(run);

      if (fadeIn) {
        const gain = run.channels.ambience.gain;
        const now = run.context.currentTime;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(0, now);
        gain.setTargetAtTime(this.settings.ambience / 100, now, 0.06);
      }

      const source = this.startSource(run, 'ambience', buffer);
      run.ambienceSource = source;
      this.setFailed('ambience', false);
      return true;
    } catch {
      if (this.playback !== run || run.ambienceToken !== token) return false;
      this.stopAmbienceSource(run);
      this.setFailed('ambience', true);
      return false;
    } finally {
      if (run.ambienceAbort === ctrl) run.ambienceAbort = null;
      if (this.playback === run && !run.initializing && run.ambienceToken === token) {
        run.loading = false;
        const active = this.activeChannels();
        if (active.length > 0 && active.every((channel) => this.failed.includes(channel))) this.stop('error');
        else this.syncStatus(run);
      }
    }
  }

  /** Chamar no evento de clique/tecla, antes de aguardar qualquer arquivo. */
  async activate(): Promise<void> {
    if (this.disposed) return;
    if (this.playback) {
      if (this.status === 'interrupted') await this.resume(this.playback);
      return;
    }

    let context: AudioContext | undefined;
    let owned = false;
    try {
      context = this.createContext();
      const master = context.createGain();
      const channels = {
        music: context.createGain(), ambience: context.createGain(), effects: context.createGain(),
      };
      const run: Playback = {
        context, master, channels,
        abort: new AbortController(),
        ambienceAbort: null,
        ambienceToken: 0,
        ambienceSource: null,
        musicElement: null,
        musicSource: null,
        musicToken: 0,
        sources: new Set(),
        initializing: true,
        loading: true,
      };
      this.playback = run;
      owned = true;
      this.failed = [];
      this.setGains(run, false);
      master.connect(context.destination);
      for (const channel of AUDIO_CHANNELS) channels[channel].connect(master);
      context.onstatechange = () => this.syncStatus(run);
      const ready = context.resume();
      this.changeStatus('loading');
      await ready;
      if (this.playback !== run) return;

      const media = this.activeChannels();
      const loaded = await Promise.allSettled(media.map(async (channel) => {
        if (channel === 'music') {
          const ok = await this.playMusicTrack(run, this.trackIndex, false, 0);
          if (!ok && this.playback === run) throw new Error('Música indisponível');
          return;
        }
        if (channel === 'ambience') {
          const ok = await this.loadAndPlayAmbience(run, this.settings.ambienceId, false);
          if (!ok && this.playback === run) throw new Error('Áudio indisponível');
          return;
        }
        const url = this.assets.effects!;
        let buffer = this.buffers.get('effects');
        if (!buffer) {
          const response = await this.request(url, { signal: run.abort.signal });
          if (!response.ok) throw new Error('Áudio indisponível');
          const data = await response.arrayBuffer();
          if (this.playback !== run) return;
          buffer = await run.context.decodeAudioData(data);
          if (this.playback !== run) return;
          this.buffers.set('effects', buffer);
        }
      }));
      if (this.playback !== run) return;
      media.forEach((channel, i) => {
        if (channel === 'effects') this.setFailed('effects', loaded[i].status === 'rejected');
      });
      run.initializing = false;
      run.loading = false;
      const active = this.activeChannels();
      if (active.length > 0 && active.every((channel) => this.failed.includes(channel))) this.stop('error');
      else this.syncStatus(run);
    } catch {
      // Uma ativação cancelada já desligou este contexto e pode ter iniciado outro.
      if (context && this.playback?.context === context) this.stop('error');
      else if (!owned) {
        if (context) void context.close().catch(() => {});
        this.changeStatus('error');
      }
    }
  }

  private async resume(run: Playback): Promise<void> {
    if (run.resume) return;
    try {
      run.resume = run.context.resume();
      await run.resume;
      if (this.playback === run && run.context.state === 'running' && this.settings.musicEnabled && run.musicElement?.paused) {
        void run.musicElement.play().catch(() => {});
      }
    } catch {
      // A interface mantém a opção de retomar ou desligar.
    } finally {
      run.resume = undefined;
      this.syncStatus(run);
    }
  }

  private syncStatus(run: Playback): void {
    if (this.playback !== run || run.loading) return;
    this.changeStatus(run.context.state === 'running' ? 'playing' : 'interrupted');
  }

  private startSource(run: Playback, channel: AudioChannel, buffer: AudioBuffer): AudioBufferSourceNode {
    const source = run.context.createBufferSource();
    source.buffer = buffer;
    source.loop = channel !== 'effects';
    source.connect(run.channels[channel]);
    try { source.start(); } catch (error) { source.disconnect(); throw error; }
    run.sources.add(source);
    source.onended = () => {
      source.disconnect();
      run.sources.delete(source);
      if (this.effect === source) this.effect = null;
      if (run.ambienceSource === source) run.ambienceSource = null;
    };
    return source;
  }

  playEffect(): void {
    const run = this.playback;
    const buffer = this.buffers.get('effects');
    if (!run || this.status !== 'playing' || this.settings.muted || !this.settings.master
      || !this.settings.effects || !buffer || this.effect) return;
    try { this.effect = this.startSource(run, 'effects', buffer); }
    catch {
      this.setFailed('effects', true);
      this.notify();
    }
  }

  pause(): void {
    this.stop('off');
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
    this.buffers.clear();
    this.listeners.clear();
  }

  private stop(status: 'off' | 'error'): void {
    const run = this.playback;
    this.playback = null;
    this.effect = null;
    if (run) {
      run.abort.abort();
      run.ambienceAbort?.abort();
      run.ambienceAbort = null;
      run.ambienceSource = null;
      this.stopMusicElement(run, true);
      run.context.onstatechange = null;
      run.master.disconnect();
      for (const channel of AUDIO_CHANNELS) run.channels[channel].disconnect();
      for (const source of run.sources) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      run.sources.clear();
      void run.context.close().catch(() => {});
    }
    this.changeStatus(status);
  }
}
