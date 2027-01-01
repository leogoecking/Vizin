export type AudioChannel = 'music' | 'ambience' | 'effects';
export type Volume = 'master' | AudioChannel;

export const AUDIO_CHANNELS = ['music', 'ambience', 'effects'] as const;
export const AUDIO_KEY = 'vizin.audio.v1';
export const DEFAULT_AUDIO = { master: 65, music: 40, ambience: 45, effects: 45, muted: false };
export type AudioPreferences = typeof DEFAULT_AUDIO;
export type AudioStatus = 'off' | 'loading' | 'playing' | 'interrupted' | 'error';
type AudioAssets = Readonly<Partial<Record<AudioChannel, string>>>;
type AudioStorage = Pick<Storage, 'getItem' | 'setItem'>;

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.min(100, Math.max(0, value))) : fallback;
}

function loadPreferences(storage: AudioStorage | null): AudioPreferences {
  try {
    const saved: Partial<AudioPreferences> | null = JSON.parse(storage?.getItem(AUDIO_KEY) ?? 'null');
    return {
      master: volume(saved?.master, DEFAULT_AUDIO.master),
      music: volume(saved?.music, DEFAULT_AUDIO.music),
      ambience: volume(saved?.ambience, DEFAULT_AUDIO.ambience),
      effects: volume(saved?.effects, DEFAULT_AUDIO.effects),
      muted: saved?.muted === true,
    };
  } catch {
    return { ...DEFAULT_AUDIO };
  }
}

interface Playback {
  context: AudioContext;
  master: GainNode;
  channels: Record<AudioChannel, GainNode>;
  abort: AbortController;
  sources: Set<AudioBufferSourceNode>;
  loading: boolean;
  resume?: Promise<void>;
}

/** Um mixer por página. A interface e a conexão da sala podem mudar sem recriar o áudio. */
export class AudioMixer {
  private playback: Playback | null = null;
  private readonly buffers = new Map<AudioChannel, AudioBuffer>();
  private readonly listeners = new Set<() => void>();
  private settings: AudioPreferences;
  private status: AudioStatus = 'off';
  private failed: AudioChannel[] = [];
  private disposed = false;
  private effect: AudioBufferSourceNode | null = null;

  constructor(
    private readonly assets: AudioAssets,
    private readonly storage: AudioStorage | null,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
    private readonly request: typeof fetch = (...args) => fetch(...args),
  ) {
    this.settings = loadPreferences(storage);
  }

  get state() {
    return { status: this.status, preferences: { ...this.settings }, failed: [...this.failed] };
  }

  available(channel: AudioChannel): boolean {
    return this.assets[channel] !== undefined;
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

  private updatePreferences(): void {
    try { this.storage?.setItem(AUDIO_KEY, JSON.stringify(this.settings)); }
    catch { /* Preferências continuam disponíveis para esta página. */ }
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
        context, master, channels, abort: new AbortController(), sources: new Set(), loading: true,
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

      const media = AUDIO_CHANNELS.filter((channel) => this.available(channel));
      const loaded = await Promise.allSettled(media.map(async (channel) => {
        if (!this.buffers.has(channel)) {
          const response = await this.request(this.assets[channel]!, { signal: run.abort.signal });
          if (!response.ok) throw new Error('Áudio indisponível');
          const data = await response.arrayBuffer();
          if (this.playback !== run) return;
          const buffer = await run.context.decodeAudioData(data);
          if (this.playback !== run) return;
          this.buffers.set(channel, buffer);
        }
        if (channel !== 'effects') this.startSource(run, channel);
      }));
      if (this.playback !== run) return;
      this.failed = media.filter((_, i) => loaded[i].status === 'rejected');
      run.loading = false;
      if (this.failed.length === media.length) this.stop('error');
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

  private startSource(run: Playback, channel: AudioChannel): AudioBufferSourceNode {
    const source = run.context.createBufferSource();
    source.buffer = this.buffers.get(channel)!;
    source.loop = channel !== 'effects';
    source.connect(run.channels[channel]);
    try { source.start(); } catch (error) { source.disconnect(); throw error; }
    run.sources.add(source);
    source.onended = () => {
      source.disconnect();
      run.sources.delete(source);
      if (this.effect === source) this.effect = null;
    };
    return source;
  }

  playEffect(): void {
    const run = this.playback;
    if (!run || this.status !== 'playing' || this.settings.muted || !this.settings.master
      || !this.settings.effects || !this.buffers.has('effects') || this.effect) return;
    try { this.effect = this.startSource(run, 'effects'); }
    catch {
      if (!this.failed.includes('effects')) this.failed.push('effects');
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
