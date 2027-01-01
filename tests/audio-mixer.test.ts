import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AUDIO_KEY, AudioMixer, DEFAULT_AUDIO } from '../src/audio/mixer';

function gain() {
  return {
    gain: {
      value: 1,
      cancelScheduledValues: vi.fn(),
      setTargetAtTime: vi.fn(),
    },
    connect: vi.fn(), disconnect: vi.fn(),
  };
}

function source() {
  return {
    buffer: null as AudioBuffer | null, loop: false,
    onended: null as (() => void) | null,
    start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
  };
}

function audioContext() {
  const gains: ReturnType<typeof gain>[] = [];
  const sources: ReturnType<typeof source>[] = [];
  const audio = {
    state: 'suspended' as AudioContextState,
    onstatechange: null as (() => void) | null,
    currentTime: 2,
    destination: {},
    resume: vi.fn(async () => { audio.state = 'running'; }),
    close: vi.fn(async () => { audio.state = 'closed'; }),
    createGain: vi.fn(() => { const node = gain(); gains.push(node); return node; }),
    createBufferSource: vi.fn(() => { const node = source(); sources.push(node); return node; }),
    decodeAudioData: vi.fn(async () => ({ duration: 1 }) as AudioBuffer),
  };
  return { audio, gains, sources, context: audio as unknown as AudioContext };
}

function setup(stored?: string) {
  const contexts: ReturnType<typeof audioContext>[] = [];
  const create = vi.fn(() => { const value = audioContext(); contexts.push(value); return value.context; });
  const values = new Map(stored === undefined ? [] : [[AUDIO_KEY, stored]]);
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  };
  const request = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1, 2, 3])));
  const assets = { music: '/music', ambience: '/ambience', effects: '/effects' };
  return { contexts, create, storage, assets, request, mixer: new AudioMixer(assets, storage, create, request) };
}

describe('mixer de áudio da página', () => {
  it('valida preferências, preserva volumes/mute e começa desligado sem mídia nem contexto', () => {
    const { create, storage, request, assets, mixer } = setup('{"master":130,"music":"alto","ambience":-6,"muted":true}');
    expect(mixer.state).toEqual({
      status: 'off', failed: [],
      preferences: { ...DEFAULT_AUDIO, master: 100, ambience: 0, muted: true },
    });
    mixer.setVolume('effects', 12);
    mixer.setVolume('master', 85);
    mixer.setMuted(true);
    const reopened = new AudioMixer(assets, storage, create, request);
    expect(reopened.state).toMatchObject({ status: 'off', preferences: { master: 85, effects: 12, muted: true } });
    expect(create).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    mixer.playEffect();
    expect(request).not.toHaveBeenCalled();
  });

  it('sobrevive a JSON inválido e ao navegador bloquear a gravação', () => {
    const { mixer, storage } = setup('{');
    expect(mixer.state.preferences).toEqual(DEFAULT_AUDIO);
    storage.setItem.mockImplementation(() => { throw new Error('quota'); });
    expect(() => mixer.setVolume('ambience', 21)).not.toThrow();
    expect(mixer.state.preferences.ambience).toBe(21);
  });

  it('liga cada fonte ao seu ganho, ajusta canais independentemente e restaura o master depois do mudo', async () => {
    const { mixer, contexts } = setup();
    await mixer.activate();
    const { audio, gains, sources } = contexts[0];
    const [master, music, ambience, effects] = gains;
    expect(audio.resume).toHaveBeenCalledOnce();
    expect(sources).toHaveLength(2);
    expect(sources.every((node) => node.loop)).toBe(true);
    expect(sources[0].connect).toHaveBeenCalledWith(music);
    expect(sources[1].connect).toHaveBeenCalledWith(ambience);
    for (const channel of [music, ambience, effects]) expect(channel.connect).toHaveBeenCalledWith(master);
    expect(master.connect).toHaveBeenCalledWith(audio.destination);
    mixer.setVolume('music', 18);
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.18, 2, 0.025);
    expect(ambience.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.45, 2, 0.025);
    mixer.setMuted(true);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 2, 0.025);
    mixer.playEffect();
    expect(sources).toHaveLength(2);
    mixer.setVolume('master', 73);
    mixer.setMuted(false);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.73, 2, 0.025);
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.18, 2, 0.025);

    mixer.playEffect();
    mixer.playEffect();
    expect(sources).toHaveLength(3);
    expect(sources[2].connect).toHaveBeenCalledWith(effects);
    expect(sources[2].loop).toBe(false);
    sources[2].onended?.();
    expect(sources[2].disconnect).toHaveBeenCalledOnce();
    mixer.playEffect();
    expect(sources).toHaveLength(4);

    mixer.dispose();
    expect(audio.close).toHaveBeenCalledOnce();
    expect(sources[3].stop).toHaveBeenCalledOnce();
    expect(sources[3].onended).toBeNull();
    expect(master.disconnect).toHaveBeenCalledOnce();
  });

  it('consolida ativações, mantém a fonte ao remontar o painel ou retomar o contexto', async () => {
    const { mixer, contexts, create, request } = setup();
    const render = vi.fn();
    const unmount = mixer.subscribe(render);
    await Promise.all([mixer.activate(), mixer.activate()]);
    unmount();
    const { audio, sources } = contexts[0];
    mixer.subscribe(vi.fn());
    audio.state = 'suspended';
    audio.onstatechange?.();
    expect(mixer.state.status).toBe('interrupted');
    await Promise.all([mixer.activate(), mixer.activate()]);
    expect(mixer.state.status).toBe('playing');
    expect(create).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(3);
    expect(audio.resume).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(2);
    for (const node of sources) expect(node.start).toHaveBeenCalledOnce();
  });

  it('aborta carregamentos na saída e ignora uma resposta antiga que chegou após uma nova ativação', async () => {
    const { mixer, contexts, request, storage, assets, create } = setup();
    let release!: () => void;
    let signal: AbortSignal | null | undefined;
    request.mockImplementationOnce((_url, init) => {
      signal = init?.signal;
      return new Promise((resolve) => { release = () => resolve(new Response('atrasado')); });
    });
    const before = mixer.activate();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    mixer.pause();
    expect(signal?.aborted).toBe(true);
    expect(contexts[0].audio.close).toHaveBeenCalledOnce();
    expect(contexts[0].sources.every((node) => node.stop.mock.calls.length === 1)).toBe(true);
    await mixer.activate();
    release();
    await before;
    expect(mixer.state.status).toBe('playing');
    expect(contexts[1].sources).toHaveLength(2);
    mixer.dispose();
    await mixer.activate();
    expect(create).toHaveBeenCalledTimes(2);
    expect(new AudioMixer(assets, storage, create, request).state.status).toBe('off');
  });

  it('preserva os canais saudáveis quando download, decodificação ou início da outra fonte falham', async () => {
    const { mixer, contexts, request } = setup();
    request.mockImplementationOnce(async () => new Response('', { status: 404 }));
    const starting = mixer.activate();
    contexts[0].audio.decodeAudioData.mockRejectedValueOnce(new Error('codec'));
    await starting;
    expect(mixer.state).toMatchObject({ status: 'playing', failed: ['music', 'ambience'] });
    expect(contexts[0].sources).toHaveLength(0);
    mixer.playEffect();
    expect(contexts[0].sources).toHaveLength(1);
    mixer.pause();
    const retry = mixer.activate();
    const ctx = contexts[1];
    ctx.audio.createBufferSource.mockImplementationOnce(() => {
      const broken = source();
      broken.start.mockImplementation(() => { throw new Error('saída indisponível'); });
      ctx.sources.push(broken);
      return broken;
    });
    await retry;
    expect(ctx.sources[0].disconnect).toHaveBeenCalledOnce();
    expect(mixer.state.status).toBe('playing');
    expect(mixer.state.failed).toHaveLength(1);
  });

  it('limpa o contexto em falha de autoplay ou de todos os downloads e permite nova tentativa', async () => {
    const { mixer, contexts, create, request } = setup();
    create.mockImplementationOnce(() => {
      const blocked = audioContext();
      blocked.audio.resume.mockRejectedValueOnce(new Error('autoplay'));
      contexts.push(blocked);
      return blocked.context;
    });
    await mixer.activate();
    expect(mixer.state.status).toBe('error');
    expect(request).not.toHaveBeenCalled();
    expect(contexts[0].audio.close).toHaveBeenCalledOnce();
    request.mockResolvedValue(new Response('', { status: 503 }));
    await mixer.activate();
    expect(mixer.state).toMatchObject({ status: 'error', failed: ['music', 'ambience', 'effects'] });
    expect(contexts[1].audio.close).toHaveBeenCalledOnce();
    request.mockImplementation(async () => new Response('ok'));
    await mixer.activate();
    expect(mixer.state.status).toBe('playing');
  });
});

it('registra a procedência de cada áudio do build e respeita o limite de 1,5 MB da P1.7', () => {
  const directory = new URL('../public/audio/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('ASSETS.json', directory), 'utf8')) as {
    assets: { file: string; license: string; source: string; author: string; bytes: number; sha256: string }[];
  };
  expect(manifest.assets.map((item) => item.file).sort())
    .toEqual(readdirSync(directory).filter((path) => path !== 'ASSETS.json').sort());
  let total = 0;
  for (const asset of manifest.assets) {
    const data = readFileSync(new URL(asset.file, directory));
    expect(asset.license).toBe('CC0-1.0');
    expect(asset.source).toMatch(/^https:\/\//);
    expect(asset.author).toBeTruthy();
    expect(data.length).toBe(asset.bytes);
    expect(createHash('sha256').update(data).digest('hex')).toBe(asset.sha256);
    total += asset.bytes;
  }
  expect(total).toBeLessThan(1_500_000);
});
