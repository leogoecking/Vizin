import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AUDIO_KEY, AudioMixer, DEFAULT_AUDIO, type AudioMediaElement } from '../src/audio/mixer';

function gain() {
  return {
    gain: {
      value: 1,
      cancelScheduledValues: vi.fn(),
      setValueAtTime: vi.fn(),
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

function mediaSource() {
  return { connect: vi.fn(), disconnect: vi.fn() };
}

function mediaElement(): AudioMediaElement & {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  removeAttribute: ReturnType<typeof vi.fn>;
} {
  const el = {
    src: '',
    preload: 'auto',
    currentTime: 0,
    paused: true,
    onended: null as (() => void) | null,
    onerror: null as (() => void) | null,
    play: vi.fn(async () => { el.paused = false; }),
    pause: vi.fn(() => { el.paused = true; }),
    load: vi.fn(),
    removeAttribute: vi.fn((name: string) => { if (name === 'src') el.src = ''; }),
  };
  return el;
}

function audioContext() {
  const gains: ReturnType<typeof gain>[] = [];
  const sources: ReturnType<typeof source>[] = [];
  const mediaSources: ReturnType<typeof mediaSource>[] = [];
  const audio = {
    state: 'suspended' as AudioContextState,
    onstatechange: null as (() => void) | null,
    currentTime: 2,
    destination: {},
    resume: vi.fn(async () => { audio.state = 'running'; }),
    close: vi.fn(async () => { audio.state = 'closed'; }),
    createGain: vi.fn(() => { const node = gain(); gains.push(node); return node; }),
    createBufferSource: vi.fn(() => { const node = source(); sources.push(node); return node; }),
    createMediaElementSource: vi.fn(() => { const node = mediaSource(); mediaSources.push(node); return node; }),
    decodeAudioData: vi.fn(async () => ({ duration: 1 }) as AudioBuffer),
  };
  return { audio, gains, sources, mediaSources, context: audio as unknown as AudioContext };
}

const MUSIC_TRACKS = [
  { id: 'late-night-radio', title: 'Late Night Radio', artist: 'Kevin MacLeod', src: '/audio/music/late-night-radio.mp3' },
  { id: 'past-sadness', title: 'Past Sadness', artist: 'Kevin MacLeod', src: '/audio/music/past-sadness.mp3' },
] as const;

const AMBIENCES = [
  { id: 'chuva', label: 'Chuva', src: '/audio/chuva.mp3' },
  { id: 'cafeteria', label: 'Cafeteria', src: '/audio/cafeteria.mp3' },
  { id: 'noite', label: 'Noite', src: '/audio/noite.mp3' },
  { id: 'lareira', label: 'Lareira', src: '/audio/lareira.mp3' },
] as const;

function setup(stored?: string) {
  const contexts: ReturnType<typeof audioContext>[] = [];
  const mediaElements: ReturnType<typeof mediaElement>[] = [];
  const create = vi.fn(() => { const value = audioContext(); contexts.push(value); return value.context; });
  const createMedia = vi.fn(() => { const el = mediaElement(); mediaElements.push(el); return el; });
  const values = new Map(stored === undefined ? [] : [[AUDIO_KEY, stored]]);
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  };
  const request = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1, 2, 3])));
  const assets = { music: MUSIC_TRACKS, ambience: AMBIENCES, effects: '/effects' };
  return {
    contexts, mediaElements, create, createMedia, storage, assets, request,
    mixer: new AudioMixer(assets, storage, create, request, createMedia),
  };
}

function requestedUrls(request: ReturnType<typeof vi.fn<typeof fetch>>): string[] {
  return request.mock.calls.map(([input]) => String(input));
}

function listAudioFiles(dir: URL, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'ASSETS.json' && prefix === '') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listAudioFiles(new URL(`${entry.name}/`, dir), rel));
    else out.push(rel);
  }
  return out.sort();
}

describe('mixer de áudio da página', () => {
  it('usa os defaults balanceados aprovados sem preferência salva e respeita o localStorage existente', () => {
    const fresh = setup();
    expect(fresh.mixer.state).toMatchObject({
      status: 'off',
      preferences: {
        master: 100,
        music: 25,
        ambience: 20,
        effects: 100,
        muted: false,
        ambienceId: 'chuva',
        musicEnabled: true,
      },
    });
    const custom = setup('{"master":55,"music":60,"ambience":15,"effects":70,"muted":false,"ambienceId":"noite","musicEnabled":false}');
    expect(custom.mixer.state.preferences).toEqual({
      master: 55,
      music: 60,
      ambience: 15,
      effects: 70,
      muted: false,
      ambienceId: 'noite',
      musicEnabled: false,
    });
  });

  it('valida preferências, migra campos inválidos/ausentes e começa desligado sem mídia nem contexto', () => {
    const { create, createMedia, storage, request, assets, mixer } = setup(
      '{"master":130,"music":"alto","ambience":-6,"muted":true,"ambienceId":"inexistente"}',
    );
    expect(mixer.state).toEqual({
      status: 'off', failed: [],
      preferences: { ...DEFAULT_AUDIO, master: 100, ambience: 0, muted: true, ambienceId: 'chuva', musicEnabled: true },
      currentTrack: MUSIC_TRACKS[0],
    });
    mixer.setVolume('effects', 12);
    mixer.setVolume('master', 85);
    mixer.setVolume('music', 33);
    mixer.setMuted(true);
    void mixer.setMusicEnabled(false);
    void mixer.selectAmbience('lareira');
    const reopened = new AudioMixer(assets, storage, create, request, createMedia);
    expect(reopened.state).toMatchObject({
      status: 'off',
      preferences: { master: 85, music: 33, effects: 12, muted: true, ambienceId: 'lareira', musicEnabled: false },
    });
    expect(create).not.toHaveBeenCalled();
    expect(createMedia).not.toHaveBeenCalled();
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

  it('ignora ambienceId desconhecido e não faz fetch nem cria <audio> com áudio desligado', async () => {
    const { mixer, create, createMedia, request } = setup();
    await mixer.selectAmbience('vulcao');
    expect(mixer.state.preferences.ambienceId).toBe('chuva');
    await mixer.selectAmbience('noite');
    await mixer.setMusicEnabled(false);
    expect(mixer.state.preferences).toMatchObject({ ambienceId: 'noite', musicEnabled: false });
    expect(create).not.toHaveBeenCalled();
    expect(createMedia).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();

    // Com rádio desligada, ativar carrega só ambiente e efeito (nenhum <audio>).
    await mixer.activate();
    expect(createMedia).not.toHaveBeenCalled();
    expect(requestedUrls(request)).toEqual(['/audio/noite.mp3', '/effects']);
  });

  it('permite ouvir só rádio (sem ambiente) e não baixa arquivos de ambiência', async () => {
    const { mixer, createMedia, request, contexts } = setup('{"ambienceId":"","musicEnabled":true}');
    expect(mixer.state.preferences.ambienceId).toBe('');
    await mixer.activate();
    expect(requestedUrls(request)).toEqual(['/effects']);
    expect(createMedia).toHaveBeenCalledOnce();
    expect(contexts[0].sources).toHaveLength(0);
    expect(contexts[0].mediaSources).toHaveLength(1);
    expect(mixer.state.status).toBe('playing');
  });

  it('liga cada fonte ao seu ganho, ajusta canais independentemente e restaura o master depois do mudo', async () => {
    const { mixer, contexts, mediaElements } = setup();
    await mixer.activate();
    const { audio, gains, sources, mediaSources } = contexts[0];
    const [master, music, ambience, effects] = gains;
    expect(audio.resume).toHaveBeenCalledOnce();
    expect(mediaElements).toHaveLength(1);
    expect(mediaElements[0].src).toBe('/audio/music/late-night-radio.mp3');
    expect(mediaElements[0].preload).toBe('none');
    expect(mediaElements[0].play).toHaveBeenCalledOnce();
    expect(mediaSources).toHaveLength(1);
    expect(mediaSources[0].connect).toHaveBeenCalledWith(music);
    expect(sources).toHaveLength(1);
    expect(sources[0].loop).toBe(true);
    expect(sources[0].connect).toHaveBeenCalledWith(ambience);
    for (const channel of [music, ambience, effects]) expect(channel.connect).toHaveBeenCalledWith(master);
    expect(master.connect).toHaveBeenCalledWith(audio.destination);
    mixer.setVolume('music', 18);
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.18, 2, 0.025);
    expect(ambience.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.2, 2, 0.025);
    mixer.setMuted(true);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 2, 0.025);
    mixer.playEffect();
    expect(sources).toHaveLength(1);
    mixer.setVolume('master', 73);
    mixer.setMuted(false);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.73, 2, 0.025);
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.18, 2, 0.025);

    mixer.playEffect();
    mixer.playEffect();
    expect(sources).toHaveLength(2);
    expect(sources[1].connect).toHaveBeenCalledWith(effects);
    expect(sources[1].loop).toBe(false);
    sources[1].onended?.();
    expect(sources[1].disconnect).toHaveBeenCalledOnce();
    mixer.playEffect();
    expect(sources).toHaveLength(3);

    mixer.dispose();
    expect(audio.close).toHaveBeenCalledOnce();
    expect(mediaElements[0].onended).toBeNull();
    expect(mediaElements[0].onerror).toBeNull();
    expect(mediaElements[0].pause).toHaveBeenCalledOnce();
    expect(mediaElements[0].removeAttribute).toHaveBeenCalledWith('src');
    expect(mediaElements[0].load).toHaveBeenCalledOnce();
    expect(mediaSources[0].disconnect).toHaveBeenCalledOnce();
    expect(sources[2].stop).toHaveBeenCalledOnce();
    expect(sources[2].onended).toBeNull();
    expect(master.disconnect).toHaveBeenCalledOnce();
  });

  it('avança automaticamente na playlist, faz loop e pula faixa com nextTrack reutilizando o mesmo nó', async () => {
    const { mixer, contexts, mediaElements } = setup();
    await mixer.activate();
    const el = mediaElements[0];
    const musicGain = contexts[0].gains[1];
    expect(mixer.state.currentTrack?.id).toBe('late-night-radio');

    // Fim natural da faixa 1 -> faixa 2 -> volta para faixa 1.
    el.onended?.();
    await Promise.resolve();
    expect(mixer.state.currentTrack?.id).toBe('past-sadness');
    expect(el.src).toBe('/audio/music/past-sadness.mp3');

    el.onended?.();
    await Promise.resolve();
    expect(mixer.state.currentTrack?.id).toBe('late-night-radio');
    expect(el.src).toBe('/audio/music/late-night-radio.mp3');

    await mixer.nextTrack();
    expect(mixer.state.currentTrack?.id).toBe('past-sadness');
    expect(el.src).toBe('/audio/music/past-sadness.mp3');
    expect(musicGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 2);
    expect(musicGain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.25, 2, 0.06);

    // Desligar e religar a estação reutiliza o mesmo MediaElementAudioSourceNode.
    await mixer.setMusicEnabled(false);
    expect(el.pause).toHaveBeenCalledOnce();
    expect(el.onended).toBeNull();
    expect(el.onerror).toBeNull();
    expect(mixer.state.preferences.musicEnabled).toBe(false);
    await mixer.setMusicEnabled(true);
    expect(contexts[0].audio.createMediaElementSource).toHaveBeenCalledOnce();
    expect(mixer.state.preferences.musicEnabled).toBe(true);
    expect(mixer.state.status).toBe('playing');
  });

  it('pula faixa que falha e degrada silenciosamente quando toda a playlist falha', async () => {
    const { mixer, mediaElements } = setup();
    let calls = 0;
    const orig = mediaElements;
    const failOnce = await (async () => {
      const s = setup();
      s.createMedia.mockImplementationOnce(() => {
        const el = mediaElement();
        el.play.mockImplementation(async () => {
          calls++;
          if (calls === 1) throw new Error('network');
          el.paused = false;
        });
        s.mediaElements.push(el);
        return el;
      });
      await s.mixer.activate();
      return s;
    })();
    expect(failOnce.mixer.state).toMatchObject({ status: 'playing', failed: [] });
    expect(failOnce.mixer.state.currentTrack?.id).toBe('past-sadness');
    expect(failOnce.mediaElements[0].src).toBe('/audio/music/past-sadness.mp3');

    // Agora todas as faixas falham: marca 'music' em failed sem loop infinito e mantém ambiente ativo.
    await mixer.activate();
    const el = mediaElements[0];
    el.play.mockRejectedValue(new Error('offline'));
    await mixer.nextTrack();
    expect(mixer.state).toMatchObject({ status: 'playing', failed: ['music'] });
    expect(orig).toHaveLength(1);
    expect(el.pause).toHaveBeenCalledOnce();
  });

  it('faz lazy load por faixa de ambiente, usa cache em memória e encerra a fonte anterior ao trocar', async () => {
    const { mixer, contexts, request, storage } = setup();
    await mixer.activate();
    const { gains, sources } = contexts[0];
    const ambienceGain = gains[2];
    expect(requestedUrls(request)).toEqual(['/audio/chuva.mp3', '/effects']);
    const firstAmbience = sources[0];

    await mixer.selectAmbience('cafeteria');
    expect(requestedUrls(request)).toEqual(['/audio/chuva.mp3', '/effects', '/audio/cafeteria.mp3']);
    expect(firstAmbience.stop).toHaveBeenCalledOnce();
    expect(firstAmbience.disconnect).toHaveBeenCalledOnce();
    expect(firstAmbience.onended).toBeNull();
    expect(sources).toHaveLength(2);
    expect(ambienceGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 2);
    expect(ambienceGain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.2, 2, 0.06);
    expect(JSON.parse(storage.setItem.mock.calls.at(-1)![1]).ambienceId).toBe('cafeteria');

    // Selecionar o mesmo ambiente ativo não reinicia nem baixa nada.
    await mixer.selectAmbience('cafeteria');
    expect(sources).toHaveLength(2);
    expect(request).toHaveBeenCalledTimes(3);

    // Desligar ambiente encerra o loop sem baixar nada e mantém a rádio ativa.
    await mixer.selectAmbience('');
    expect(sources[1].stop).toHaveBeenCalledOnce();
    expect(mixer.state).toMatchObject({ status: 'playing', preferences: { ambienceId: '', musicEnabled: true } });

    // Voltar para chuva reutiliza o buffer em cache sem novo fetch.
    await mixer.selectAmbience('chuva');
    expect(request).toHaveBeenCalledTimes(3);
    expect(sources).toHaveLength(3);
    expect(sources[2].connect).toHaveBeenCalledWith(ambienceGain);
  });

  it('aborta downloads em trocas rápidas consecutivas e ignora respostas atrasadas', async () => {
    const { mixer, contexts, request } = setup();
    await mixer.activate();
    let releaseCafe!: () => void;
    let cafeSignal: AbortSignal | null | undefined;
    request.mockImplementationOnce((_url, init) => {
      cafeSignal = init?.signal;
      return new Promise((resolve) => { releaseCafe = () => resolve(new Response(new Uint8Array([9]))); });
    });

    const switchingCafe = mixer.selectAmbience('cafeteria');
    await vi.waitFor(() => expect(cafeSignal).toBeDefined());
    await mixer.selectAmbience('lareira');
    expect(cafeSignal?.aborted).toBe(true);
    releaseCafe();
    await switchingCafe;

    const { sources } = contexts[0];
    expect(sources).toHaveLength(2);
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(sources[1].stop).not.toHaveBeenCalled();
    expect(mixer.state.preferences.ambienceId).toBe('lareira');
    expect(mixer.state.status).toBe('playing');
  });

  it('aborta troca de ambiente em andamento ao pausar e não inicia fonte depois', async () => {
    const { mixer, contexts, request } = setup();
    await mixer.activate();
    let release!: () => void;
    let signal: AbortSignal | null | undefined;
    request.mockImplementationOnce((_url, init) => {
      signal = init?.signal;
      return new Promise((resolve) => { release = () => resolve(new Response(new Uint8Array([7]))); });
    });
    const switching = mixer.selectAmbience('noite');
    await vi.waitFor(() => expect(signal).toBeDefined());
    mixer.pause();
    expect(signal?.aborted).toBe(true);
    release();
    await switching;
    expect(mixer.state.status).toBe('off');
    expect(contexts[0].sources).toHaveLength(1);
    expect(contexts[0].sources[0].stop).toHaveBeenCalledOnce();
  });

  it('encerra o ambiente anterior se o novo falhar e recupera ao escolher outro ambiente válido', async () => {
    const { mixer, contexts, request } = setup();
    await mixer.activate();
    const { sources } = contexts[0];
    const rainSource = sources[0];

    request.mockImplementationOnce(async () => new Response('', { status: 404 }));
    await mixer.selectAmbience('noite');
    expect(rainSource.stop).toHaveBeenCalledOnce();
    expect(rainSource.disconnect).toHaveBeenCalledOnce();
    expect(mixer.state).toMatchObject({ status: 'playing', failed: ['ambience'] });

    await mixer.selectAmbience('chuva');
    expect(mixer.state).toMatchObject({ status: 'playing', failed: [] });
    expect(sources).toHaveLength(2);
  });

  it('consolida ativações, mantém a fonte ao remontar o painel ou retomar o contexto', async () => {
    const { mixer, contexts, create, request, mediaElements } = setup();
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
    expect(request).toHaveBeenCalledTimes(2);
    expect(audio.resume).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(1);
    expect(mediaElements).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledOnce();
  });

  it('preserva os canais saudáveis quando download, decodificação ou música falham', async () => {
    const { mixer, contexts, createMedia } = setup();
    createMedia.mockImplementationOnce(() => {
      const el = mediaElement();
      el.play.mockRejectedValue(new Error('offline'));
      return el;
    });
    const starting = mixer.activate();
    contexts[0].audio.decodeAudioData.mockRejectedValueOnce(new Error('codec'));
    await starting;
    expect(mixer.state).toMatchObject({ status: 'playing', failed: ['music', 'ambience'] });
    expect(contexts[0].sources).toHaveLength(0);
    mixer.playEffect();
    expect(contexts[0].sources).toHaveLength(1);
  });

  it('limpa o contexto em falha de autoplay ou de todos os canais e permite nova tentativa', async () => {
    const { mixer, contexts, create, createMedia, request } = setup();
    create.mockImplementationOnce(() => {
      const blocked = audioContext();
      blocked.audio.resume.mockRejectedValueOnce(new Error('autoplay'));
      contexts.push(blocked);
      return blocked.context;
    });
    await mixer.activate();
    expect(mixer.state.status).toBe('error');
    expect(request).not.toHaveBeenCalled();
    expect(createMedia).not.toHaveBeenCalled();
    expect(contexts[0].audio.close).toHaveBeenCalledOnce();

    request.mockResolvedValue(new Response('', { status: 503 }));
    createMedia.mockImplementationOnce(() => {
      const el = mediaElement();
      el.play.mockRejectedValue(new Error('offline'));
      return el;
    });
    await mixer.activate();
    expect(mixer.state).toMatchObject({ status: 'error', failed: ['music', 'ambience', 'effects'] });
    expect(contexts[1].audio.close).toHaveBeenCalledOnce();

    request.mockImplementation(async () => new Response('ok'));
    await mixer.activate();
    expect(mixer.state.status).toBe('playing');
  });
});

it('registra a procedência de cada áudio (ambientes, efeito e estação lo-fi) e valida orçamentos', () => {
  const directory = new URL('../public/audio/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('ASSETS.json', directory), 'utf8')) as {
    assets: {
      file: string;
      channel: string;
      license: string;
      licenseUrl: string;
      source: string;
      author: string;
      attribution: string;
      bytes: number;
      sha256: string;
    }[];
  };
  const allowedLicenses = new Set(['CC0-1.0', 'Public Domain', 'CC-BY-4.0']);
  expect(manifest.assets.map((item) => item.file).sort()).toEqual(listAudioFiles(directory));
  expect(manifest.assets.map((item) => item.file).sort()).toEqual([
    'cafeteria.mp3',
    'chuva.mp3',
    'clique-suave.wav',
    'lareira.mp3',
    'music/late-night-radio.mp3',
    'music/past-sadness.mp3',
    'noite.mp3',
  ]);
  let ambienceAndEffects = 0;
  let total = 0;
  for (const asset of manifest.assets) {
    const data = readFileSync(new URL(asset.file, directory));
    expect(allowedLicenses.has(asset.license)).toBe(true);
    expect(asset.licenseUrl).toMatch(/^https:\/\//);
    expect(asset.source).toMatch(/^https:\/\//);
    expect(asset.author).toBeTruthy();
    expect(asset.attribution).toBeTruthy();
    expect(data.length).toBe(asset.bytes);
    expect(createHash('sha256').update(data).digest('hex')).toBe(asset.sha256);
    if (asset.channel === 'music') expect(asset.bytes).toBeLessThanOrEqual(3_000_000);
    else ambienceAndEffects += asset.bytes;
    total += asset.bytes;
  }
  expect(ambienceAndEffects).toBeLessThan(1_500_000);
  expect(total).toBeLessThan(6_000_000);
});
