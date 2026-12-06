// Frota de bots parametrizável (P1.0). Usa o MESMO cliente do navegador (NetSession +
// WsTransport) sobre o WebSocket nativo do Node. Mede, num processo só (relógio comum):
// mensagens e bytes, latência origem→observador dos movimentos, RTT, cortes/recusas,
// reconexões e — num par fixo — fluidez por trajetórias alinhadas no tempo.
//
// Tokens são emitidos em memória a partir do segredo (env/.dev.vars) e NUNCA impressos.

import { keyCode, KEY_NONE } from '../../src/core/motion';
import { CONTENT_HASH } from '../../src/net/content';
import { NetSession, newClientSession } from '../../src/net/session';
import { WsTransport, type WsLike } from '../../src/net/transport';
import { scene } from '../../server/src/room/factory';
import { fluidity, latencySummary, rng, type Sample } from './sim';

export interface FleetOptions {
  url: string;
  origin: string;
  bots: number;
  seconds: number;
  /** Fração do tempo em que cada bot anda (o resto, parado conversando). */
  moveShare: number;
  /** Latência de ida injetada em cada sentido (ms) e jitter uniforme (± ms). */
  latency: number;
  jitter: number;
  seed: number;
  token(id: string): Promise<string>;
  /** Intervalo do laço de quadros (ms). */
  frameMs?: number;
  /** `spam`: entrada humana rápida (tecla, soltar, clique) a cada ~`spamGapMs` (achado do staging). */
  pattern?: 'normal' | 'spam';
  spamGapMs?: number;
  /** Só para reproduzir o achado: cliente sem o controle de frequência do movimento. */
  unthrottled?: boolean;
  log?(line: string): void;
}

const DIRS = [keyCode(1, 0), keyCode(-1, 0), keyCode(0, 1), keyCode(0, -1), keyCode(1, 1), keyCode(-1, -1), keyCode(1, -1), keyCode(-1, 1)];

/** WebSocket do Node com atraso injetado nos dois sentidos, preservando a ordem. */
function delayedWs(url: string, protocols: string[], origin: string, lat: number, jit: number, r: () => number): WsLike {
  const ws = new WebSocket(url, { protocols, headers: { Origin: origin } } as unknown as string[]);
  let lastUp = 0, lastDown = 0;
  const delay = (last: number) => Math.max(last, performance.now() + Math.max(0, lat + (r() * 2 - 1) * jit));
  const wrapper: WsLike = {
    get readyState() { return ws.readyState; },
    get protocol() { return ws.protocol; },
    send(data: string) {
      if (lat <= 0 && jit <= 0) return ws.send(data);
      const at = (lastUp = delay(lastUp));
      setTimeout(() => { if (ws.readyState === 1) ws.send(data); }, Math.max(0, at - performance.now()));
    },
    close(code?: number, reason?: string) { ws.close(code, reason); },
    onopen: null, onmessage: null, onclose: null, onerror: null,
  };
  ws.onopen = (e) => wrapper.onopen?.(e);
  ws.onerror = (e) => wrapper.onerror?.(e);
  ws.onmessage = (e) => {
    if (lat <= 0 && jit <= 0) return wrapper.onmessage?.({ data: e.data });
    const at = (lastDown = delay(lastDown));
    setTimeout(() => wrapper.onmessage?.({ data: e.data }), Math.max(0, at - performance.now()));
  };
  ws.onclose = (e) => {
    const at = Math.max(lastDown, performance.now());
    setTimeout(() => wrapper.onclose?.({ code: e.code, reason: e.reason }), Math.max(0, at - performance.now()));
  };
  return wrapper;
}

export interface Bot {
  id: string;
  session: NetSession;
  transport: WsTransport;
  own: Sample[];
  seen: Map<string, Sample[]>;
  rtts: number[];
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

export async function runFleet(opt: FleetOptions) {
  const r = rng(opt.seed);
  const t0 = performance.now();
  const bots: Bot[] = [];
  /** envio de movimento: chave id|x,y → instante, para a latência origem→observador */
  const sentAt = new Map<string, number>();
  const relay: number[] = [];
  const selfEcho: number[] = [];
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  for (let i = 0; i < opt.bots; i++) {
    const id = `bot-${String(i + 1).padStart(2, '0')}`;
    const br = rng(opt.seed * 1000 + i);
    const token = await opt.token(id);
    const bot: Bot = { id, session: null!, transport: null!, own: [], seen: new Map(), rtts: [] };
    bot.session = new NetSession({
      map: scene.map, now: () => performance.now(), send: (t) => {
        bot.transport.send(t);
        // marca o envio de movimento (posição de partida) para medir a chegada nos outros
        if (t.startsWith('{"t":"move.')) {
          const m = JSON.parse(t) as { p?: [number, number] };
          if (m.p) sentAt.set(`${id}|${m.p[0]},${m.p[1]}`, performance.now());
        }
      },
      build: 'bots', contentHash: CONTENT_HASH, cs: newClientSession((n) => crypto.getRandomValues(new Uint8Array(n))),
      unthrottled: opt.unthrottled,
    });
    const onText = bot.session.onText.bind(bot.session);
    bot.session.onText = (text: string) => {
      if (text.startsWith('{"t":"move"')) {
        const m = JSON.parse(text) as { id: string; m: { p: [number, number] } };
        const at = sentAt.get(`${m.id}|${m.m.p[0]},${m.m.p[1]}`);
        if (at !== undefined) (m.id === id ? selfEcho : relay).push(performance.now() - at);
      }
      onText(text);
    };
    bot.transport = new WsTransport({
      url: opt.url, token, session: bot.session,
      create: (u, p) => delayedWs(u, p, opt.origin, opt.latency, opt.jitter, br),
      now: () => performance.now(), random: br,
      setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });
    bots.push(bot);
    bot.transport.start();
    // entrada escalonada (não é um ataque de reconexão)
    await new Promise((res) => setTimeout(res, 150));
  }

  // comportamento: ciclos parado ↔ andando (teclado ou clique); andar dura ~5 s em média e a
  // pausa é dimensionada para a fração `moveShare` do tempo andando
  const plans = bots.map(() => ({ until: performance.now() + r() * 3000, moving: false }));
  const idleMean = opt.moveShare > 0 ? (5000 * (1 - opt.moveShare)) / opt.moveShare : Infinity;
  const frameMs = opt.frameMs ?? 16;
  const tracked = bots.length >= 2 ? [bots[0], bots[1]] : [];
  const spamGap = opt.spamGapMs ?? 120;
  const interval = setInterval(() => {
    const now = performance.now();
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      b.session.tick();
      const plan = plans[i];
      if (opt.pattern === 'spam') {
        if (b.session.self && now >= plan.until) {
          plan.until = now + spamGap * (0.6 + r() * 0.8);
          const x = r();
          if (x < 0.2) b.session.key(KEY_NONE);
          else if (x < 0.4) b.session.click({ x: 2 + Math.floor(r() * (scene.map.width - 4)), y: 2 + Math.floor(r() * (scene.map.height - 4)) });
          else b.session.key(DIRS[Math.floor(r() * DIRS.length)]);
        }
        continue;
      }
      if (b.session.self && now >= plan.until) {
        plan.moving = !plan.moving && opt.moveShare > 0;
        if (plan.moving) {
          plan.until = now + 2000 + r() * 6000;
          if (r() < 0.4) {
            if (!b.session.click({ x: Math.floor(r() * scene.map.width), y: Math.floor(r() * scene.map.height) })) b.session.key(DIRS[Math.floor(r() * DIRS.length)]);
          } else b.session.key(DIRS[Math.floor(r() * DIRS.length)]);
        } else {
          plan.until = now + (Number.isFinite(idleMean) ? idleMean * (0.4 + r() * 1.2) : 3_600_000);
          b.session.key(KEY_NONE);
        }
      } else if (plan.moving && b.session.self?.predictor.m.kind === 'key' && r() < 0.01) {
        b.session.key(DIRS[Math.floor(r() * DIRS.length)]); // curvas
      }
    }
    // par medido: bot-01 (origem) e o que o bot-02 desenha dele
    if (tracked.length === 2) {
      const [a, o] = tracked;
      if (a.session.self) { const ev = a.session.self.predictor.eval(now); a.own.push({ t: now, p: ev.p, moving: ev.moving }); }
      const peer = o.session.peers.get(a.id);
      if (peer) {
        const rt = o.session.renderT();
        let arr = o.seen.get(a.id);
        if (!arr) o.seen.set(a.id, (arr = []));
        arr.push({ t: now, p: peer.remote.pos(rt), moving: peer.remote.moving(rt) });
      }
    }
  }, frameMs);

  let lastLog = t0;
  await new Promise<void>((res) => {
    const check = () => {
      const now = performance.now();
      if (now - lastLog >= 60_000) {
        lastLog = now;
        const online = bots.filter((b) => b.transport.status === 'online').length;
        opt.log?.(`[${Math.round((now - t0) / 1000)} s] online ${online}/${bots.length} · relay p50 ${pct(relay, 0.5)?.toFixed(0)} ms p95 ${pct(relay, 0.95)?.toFixed(0)} ms`);
      }
      if (now - t0 >= opt.seconds * 1000) return res();
      timers.push(setTimeout(check, 1000));
    };
    check();
  });
  clearInterval(interval);
  const statuses = bots.map((b) => b.transport.status);
  for (const b of bots) b.session.key(KEY_NONE);
  await new Promise((res) => setTimeout(res, 500));
  for (const b of bots) b.transport.stop();
  for (const h of timers) clearTimeout(h);

  const elapsed = (performance.now() - t0) / 1000;
  const sum = (f: (b: Bot) => number) => bots.reduce((a, b) => a + f(b), 0);
  const peersSeen = bots.map((b) => b.session.peers.size);
  let fl = null;
  if (tracked.length === 2) {
    const src = tracked[0].own, obs = tracked[1].seen.get(tracked[0].id) ?? [];
    if (src.length > 100 && obs.length > 100) fl = fluidity(src, obs, src[0].t + 10_000, src[src.length - 1].t - 1000);
  }
  return {
    params: { bots: opt.bots, seconds: opt.seconds, moveShare: opt.moveShare, latency: opt.latency, jitter: opt.jitter, seed: opt.seed },
    elapsed,
    clientOut: { msgs: sum((b) => b.session.stats.out), bytes: sum((b) => b.session.stats.bytesOut) },
    clientIn: { msgs: sum((b) => b.session.stats.in), bytes: sum((b) => b.session.stats.bytesIn), invalid: sum((b) => b.session.stats.invalid) },
    perBotPerMin: { out: sum((b) => b.session.stats.out) / opt.bots / (elapsed / 60), in: sum((b) => b.session.stats.in) / opt.bots / (elapsed / 60) },
    cuts: sum((b) => b.session.stats.cuts), rejects: sum((b) => b.session.stats.rejects), resyncs: sum((b) => b.session.stats.resyncs),
    rateLimited: sum((b) => b.session.stats.rateLimited), moveDeferred: sum((b) => b.session.stats.moveDeferred), moveCoalesced: sum((b) => b.session.stats.moveCoalesced),
    moveMaxQueueAge: bots.reduce((a, b) => Math.max(a, b.session.stats.moveMaxQueueAge), 0),
    moveLatency: latencySummary(bots.map((b) => b.session.stats.moveLatencyHist), sum((b) => b.session.stats.moveImmediate)),
    welcomes: sum((b) => b.session.stats.welcomes), opens: sum((b) => b.transport.stats.opens),
    closes: bots.flatMap((b) => b.transport.stats.closes.map((c) => c.code)),
    statuses,
    peersSeenAtEnd: { min: Math.min(...peersSeen), max: Math.max(...peersSeen) },
    gaps: sum((b) => b.session.seq.stats.gaps),
    relayMs: { n: relay.length, p50: pct(relay, 0.5), p95: pct(relay, 0.95), p99: pct(relay, 0.99), max: relay.length ? relay.reduce((a, b) => (b > a ? b : a), -Infinity) : null },
    selfEchoMs: { n: selfEcho.length, p50: pct(selfEcho, 0.5), p95: pct(selfEcho, 0.95) },
    fluidity: fl,
  };
}
