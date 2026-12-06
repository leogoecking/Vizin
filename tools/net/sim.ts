// Simulação determinística de rede (P1.0): RoomCore real + NetSession reais, links com
// latência e jitter que preservam a ordem (TCP), relógios de cliente com desvio, e métricas
// de fluidez por trajetórias alinhadas no tempo (roadmap §P1.0). Sem rede, sem Cloudflare:
// resultado "local (simulação)", reprodutível pela semente.

import type { Vec2 } from '../../src/core/iso';
import { keyCode, KEY_NONE } from '../../src/core/motion';
import { CONTENT_HASH } from '../../src/net/content';
import { LATENCY_BIN_MS, NetSession } from '../../src/net/session';
import { MemoryRoom, type MemoryConn } from '../../server/src/room/memory';
import { scene } from '../../server/src/room/factory';

export function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Latência de ida (ms): base + jitter uniforme; `spikes` = instantes com +extra. */
export interface LinkSpec { base: number; jitter: number; spike?: { at: number; extra: number; dur: number } }

class Link {
  private last = 0;
  constructor(private readonly spec: LinkSpec, private readonly r: () => number) {}
  arrival(t: number): number {
    let d = this.spec.base + (this.r() * 2 - 1) * this.spec.jitter;
    const s = this.spec.spike;
    if (s && t >= s.at && t < s.at + s.dur) d += s.extra;
    const at = Math.max(this.last, t + Math.max(1, d)); // ordem preservada
    this.last = at;
    return at;
  }
}

type Ev = { t: number; seq: number; fn: () => void };

export class Sim {
  t = 0;
  private q: Ev[] = [];
  private n = 0;
  room: MemoryRoom;
  constructor(seed = 1) {
    this.room = new MemoryRoom(() => this.t, { probes: true, seed });
  }
  at(t: number, fn: () => void): void {
    const ev = { t, seq: this.n++, fn };
    // inserção ordenada (filas pequenas)
    let i = this.q.length;
    while (i > 0 && (this.q[i - 1].t > t || (this.q[i - 1].t === t && this.q[i - 1].seq > ev.seq))) i--;
    this.q.splice(i, 0, ev);
  }
  run(until: number): void {
    while (this.q.length && this.q[0].t <= until) {
      const ev = this.q.shift()!;
      this.t = ev.t;
      ev.fn();
    }
    this.t = until;
  }
}

export interface Sample { t: number; p: Vec2; moving: boolean }

/** Cliente simulado: NetSession + transporte por Links + relógio local com desvio. */
export class SimClient {
  session: NetSession;
  conn: MemoryConn | null = null;
  up: Link;
  down: Link;
  /** Trajetória do próprio avatar (predição, relógio global). */
  own: Sample[] = [];
  /** Trajetórias desenhadas dos outros, por id. */
  seen = new Map<string, Sample[]>();
  closes: Array<{ code: number; reason: string }> = [];
  constructor(private readonly sim: Sim, readonly id: string, link: LinkSpec, seed: number, readonly skew = 0, unthrottled = false) {
    const r = rng(seed);
    this.up = new Link(link, r);
    this.down = new Link(link, r);
    const cs = `cs${id}`.padEnd(16, 'x').slice(0, 16);
    this.session = new NetSession({
      map: scene.map, now: () => this.sim.t + this.skew, send: (text) => this.sendUp(text),
      build: 'sim', contentHash: CONTENT_HASH, cs, unthrottled,
    });
  }
  private sendUp(text: string): void {
    const c = this.conn;
    if (!c) return;
    this.sim.at(this.up.arrival(this.sim.t), () => this.sim.room.message(c, text));
  }
  connect(): void {
    const c = this.sim.room.connect(this.id,
      (text) => this.sim.at(this.down.arrival(this.sim.t), () => { if (this.conn === c) this.session.onText(text); }),
      (code, reason) => this.sim.at(this.down.arrival(this.sim.t), () => {
        this.closes.push({ code, reason });
        if (this.conn === c) { this.conn = null; this.session.onClose(); }
      }));
    this.conn = c;
    this.session.onOpen();
  }
  disconnect(): void {
    const c = this.conn;
    if (!c) return;
    this.conn = null;
    this.session.onClose();
    this.sim.at(this.up.arrival(this.sim.t), () => this.sim.room.clientClose(c));
  }
  /** Quadro: tick da sessão e amostragem. */
  frame(): void {
    this.session.tick();
    const now = this.sim.t + this.skew;
    const s = this.session.self;
    if (s) {
      const ev = s.predictor.eval(now);
      this.own.push({ t: this.sim.t, p: ev.p, moving: ev.moving });
    }
    const rt = this.session.renderT();
    for (const [id, peer] of this.session.peers) {
      let arr = this.seen.get(id);
      if (!arr) this.seen.set(id, (arr = []));
      arr.push({ t: this.sim.t, p: peer.remote.pos(rt), moving: peer.remote.moving(rt) });
    }
  }
}

// ---------- roteiros de entrada ----------

export type Script = (c: SimClient, t: number, r: () => number) => void;

const DIRS = [keyCode(1, 0), keyCode(-1, 0), keyCode(0, 1), keyCode(0, -1), keyCode(1, 1), keyCode(-1, -1), keyCode(1, -1), keyCode(-1, 1)];

/** Teclado contínuo trocando de direção a cada 1,5–4 s (sem soltar). */
export function keyboardScript(): Script {
  let next = 0;
  return (c, t, r) => {
    if (t < next) return;
    next = t + 1500 + r() * 2500;
    c.session.key(DIRS[Math.floor(r() * DIRS.length)]);
  };
}

/** Alterna teclado e clique (e paradas curtas) a cada 1–3 s. */
export function mixedScript(): Script {
  let next = 0;
  return (c, t, r) => {
    if (t < next) return;
    next = t + 1000 + r() * 2000;
    const x = r();
    if (x < 0.45) {
      const ok = c.session.click({ x: Math.floor(r() * scene.map.width), y: Math.floor(r() * scene.map.height) });
      if (!ok) c.session.key(DIRS[Math.floor(r() * DIRS.length)]);
    } else if (x < 0.9) c.session.key(DIRS[Math.floor(r() * DIRS.length)]);
    else c.session.key(KEY_NONE);
  };
}

// ---------- métricas ----------

function at(samples: Sample[], t: number): Sample | null {
  // busca binária + interpolação linear
  let lo = 0, hi = samples.length - 1;
  if (hi < 0 || t < samples[0].t || t > samples[hi].t) return null;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (samples[mid].t <= t) lo = mid; else hi = mid; }
  const a = samples[lo], b = samples[hi];
  const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  return { t, p: { x: a.p.x + (b.p.x - a.p.x) * k, y: a.p.y + (b.p.y - a.p.y) * k }, moving: a.moving };
}

/** Instantes (da origem) em que ela se move: só eles informam o atraso. */
function movingTimes(src: Sample[], t0: number, t1: number, step: number): number[] {
  const out: number[] = [];
  for (let t = t0; t <= t1; t += step) {
    const a = at(src, t), b = at(src, t - step);
    if (a && b && Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) > 1e-3) out.push(t);
  }
  return out;
}

function meanErr(src: Sample[], obs: Sample[], delta: number, times: number[]): number {
  let sum = 0, n = 0;
  for (const ts of times) {
    const o = at(obs, ts + delta), s = at(src, ts);
    if (!o || !s) continue;
    sum += Math.hypot(o.p.x - s.p.x, o.p.y - s.p.y);
    n++;
  }
  return n ? sum / n : Infinity;
}

/** δ* por correlação cruzada (busca em 5 ms); null se a janela tiver pouco movimento. */
function bestDelta(src: Sample[], obs: Sample[], t0: number, t1: number, minMoving = 0.5): number | null {
  const step = 40;
  const times = movingTimes(src, t0, t1, step);
  if (times.length < minMoving * ((t1 - t0) / step)) return null;
  let best = 0, bestE = Infinity;
  for (let d = 0; d <= 1500; d += 5) {
    const e = meanErr(src, obs, d, times);
    if (e < bestE) { bestE = e; best = d; }
  }
  return best;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

export interface Fluidity {
  /** Atraso intencional estimado por correlação (ms). */
  delta: number;
  /** Desvio padrão de δ* em janelas de 5 s (ms). */
  deltaStd: number;
  errP95: number;
  errMax: number;
  falseStops: number;
  jumpsPerMin: number;
  /** Pior tempo, após a origem parar, até o erro alinhado ficar ≤ 0,1 tile (ms). */
  convergenceMax: number;
  stops: number;
}

/** Compara a trajetória desenhada por um observador com a trajetória própria da origem. */
export function fluidity(src: Sample[], obs: Sample[], from: number, to: number): Fluidity {
  const delta = bestDelta(src, obs, from, to, 0) ?? 0;
  const windows: number[] = [];
  for (let w = from; w + 5000 <= to; w += 5000) {
    const d = bestDelta(src, obs, w, w + 5000);
    if (d !== null) windows.push(d);
  }
  const mean = windows.reduce((a, b) => a + b, 0) / Math.max(1, windows.length);
  const deltaStd = Math.sqrt(windows.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, windows.length));
  const errs: number[] = [];
  let falseStops = 0, jumps = 0;
  let stopRun = 0;
  let convergenceMax = 0, stops = 0;
  let waitingSince = -1;
  let srcWasMoving = false;
  let prev: Sample | null = null;
  for (let t = from; t <= to; t += 1000 / 60) {
    const o = at(obs, t), s = at(src, t - delta);
    if (!o || !s) continue;
    const e = Math.hypot(o.p.x - s.p.x, o.p.y - s.p.y);
    errs.push(e);
    // convergência após parar: da parada (já alinhada) até e ≤ 0,1
    if (srcWasMoving && !s.moving) { waitingSince = t; stops++; }
    srcWasMoving = s.moving;
    if (waitingSince >= 0 && e <= 0.1) { convergenceMax = Math.max(convergenceMax, t - waitingSince); waitingSince = -1; }
    // parada falsa: origem andando o tempo todo, observador parado por ≥ 100 ms
    const sPrev = at(src, t - delta - 1000 / 60);
    const srcMoving = sPrev ? Math.hypot(s.p.x - sPrev.p.x, s.p.y - sPrev.p.y) > 1e-3 : false;
    const obsMoving = prev ? Math.hypot(o.p.x - prev.p.x, o.p.y - prev.p.y) > 1e-3 : true;
    if (srcMoving && !obsMoving) { stopRun += 1000 / 60; if (stopRun >= 100 && stopRun < 100 + 1000 / 60) falseStops++; } else stopRun = 0;
    // salto: deslocamento num quadro > 2× o máximo de um quadro a 3,2 tiles/s
    if (prev && Math.hypot(o.p.x - prev.p.x, o.p.y - prev.p.y) > 2 * 3.2 / 60) jumps++;
    prev = o;
  }
  return {
    delta, deltaStd, errP95: pct(errs, 0.95), errMax: errs.reduce((a, b) => (b > a ? b : a), 0), // sem spread: séries longas estouram a pilha
    falseStops, jumpsPerMin: jumps / ((to - from) / 60_000), convergenceMax, stops,
  };
}

/** Cenário padrão: A move-se com `script`, B observa. Devolve métricas e contadores. */
export function twoClients(opts: { seconds: number; link: LinkSpec; script: () => Script; seed: number; skewB?: number; warmup?: number }) {
  const sim = new Sim(opts.seed);
  const a = new SimClient(sim, 'alice', opts.link, opts.seed * 7 + 1, 0);
  const b = new SimClient(sim, 'bruno', opts.link, opts.seed * 7 + 2, opts.skewB ?? 12_345);
  const r = rng(opts.seed);
  const script = opts.script();
  sim.at(0, () => a.connect());
  sim.at(50, () => b.connect());
  const startMove = 4000; // depois da sincronização de relógio (3 amostras em 2 s)
  // aquecimento: o observador aprende a latência (atraso de interpolação) com o movimento real;
  // medido à parte (warm) e excluído da janela principal
  const warm = opts.warmup ?? 10_000;
  const end = startMove + warm + opts.seconds * 1000;
  for (let t = 0; t <= end + 1000; t += 1000 / 60) {
    sim.at(t, () => {
      if (sim.t >= startMove && sim.t <= end) script(a, sim.t - startMove, r);
      if (sim.t > end && a.session.self?.predictor.d !== KEY_NONE) a.session.key(KEY_NONE);
      a.frame();
      b.frame();
    });
  }
  sim.run(end + 1000);
  const seen = b.seen.get('alice') ?? [];
  const fl = fluidity(a.own, seen, startMove + warm, end);
  const warmFl = warm > 0 ? fluidity(a.own, seen, startMove + 500, startMove + warm) : null;
  const movingMinutes = (warm + opts.seconds * 1000) / 60_000;
  return {
    sim, a, b, fluidity: fl, warmup: warmFl,
    cuts: a.session.stats.cuts, rejects: a.session.stats.rejects,
    msgsPerMin: (a.session.stats.out) / movingMinutes,
    selfCorrections: a.session.self?.predictor.stats,
  };
}

/**
 * Resumo do histograma de latência efetiva (input → aplicado na predição) do controle de
 * frequência: percentis como limite superior da faixa de 50 ms ("≤ X ms"); `immediate` = enviadas
 * no mesmo instante do input (0 ms).
 */
export function latencySummary(hists: number[][], immediate: number) {
  const bins = hists[0]?.length ?? 0;
  const h = new Array<number>(bins).fill(0);
  for (const x of hists) x.forEach((v, i) => { h[i] += v; });
  const n = h.reduce((a, b) => a + b, 0);
  const pct = (q: number) => {
    if (!n) return 0;
    let acc = 0;
    for (let i = 0; i < bins; i++) { acc += h[i]; if (acc >= q * n) return (i + 1) * LATENCY_BIN_MS; }
    return bins * LATENCY_BIN_MS;
  };
  let maxBin = -1;
  h.forEach((v, i) => { if (v) maxBin = i; });
  return { n, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: (maxBin + 1) * LATENCY_BIN_MS, immediateShare: n ? +(immediate / n).toFixed(3) : 1 };
}
