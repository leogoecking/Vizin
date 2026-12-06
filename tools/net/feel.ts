// Medição da SENSAÇÃO do movimento (revisão de arquitetura, pós-PR #8). O mesmo roteiro de entrada
// humana (teclas físicas W/A/S/D com sobreposição, toques, cliques) dirige ao mesmo tempo:
//  - a referência OFFLINE (World da P0, sem rede) — o que o jogador sente sem multiplayer;
//  - o cliente MULTIPLAYER (NetSession + RoomCore reais, rede simulada com latência/jitter),
//    desenhado exatamente como em src/net/mp.ts (drawPos + `moving` da predição).
// E compara quadro a quadro (60 fps). Determinístico pela semente.
import type { Vec2 } from '../../src/core/iso';
import { evaluate, keyCode, keyVector, KEY_NONE, type Motion } from '../../src/core/motion';
import { AVATAR_SPEED, World } from '../../src/core/world';
import { motionFromWire } from '../../src/net/protocol';
import { scene } from '../../server/src/room/factory';
import { rng, Sim, SimClient, type LinkSpec } from './sim';

export type FeelKind = 'combo' | 'taps' | 'turns' | 'stopgo' | 'walls' | 'clicks' | 'mixed';
type Phys = 'W' | 'A' | 'S' | 'D';
type Ev = { t: number; kind: 'down' | 'up'; key: Phys } | { t: number; kind: 'click'; tile: Vec2 };

const AXES: Record<Phys, [number, number]> = { W: [0, -1], S: [0, 1], A: [-1, 0], D: [1, 0] };
const KEYS: Phys[] = ['W', 'A', 'S', 'D'];
const FRAME = 1000 / 60;

/** Roteiro de teclas físicas e cliques, com tempos humanos (ms). */
export function feelScript(kind: FeelKind, seconds: number, seed: number, t0 = 1500): Ev[] {
  const r = rng(seed * 7919 + kind.length);
  const ev: Ev[] = [];
  const u = (a: number, b: number) => a + r() * (b - a);
  const pick = (n: number): Phys[] => { const k = [...KEYS]; const out: Phys[] = []; while (out.length < n) out.push(k.splice(Math.floor(r() * k.length), 1)[0]); return out; };
  // nunca W+S nem A+D juntos no roteiro (se anulam; não é o que o jogador quer)
  const combo = (): Phys[] => { const a = pick(1)[0]; const perp = a === 'W' || a === 'S' ? (r() < 0.5 ? 'A' : 'D') : (r() < 0.5 ? 'W' : 'S'); return [a, perp]; };
  const click = (t: number) => ev.push({ t, kind: 'click', tile: { x: Math.floor(r() * scene.map.width), y: Math.floor(r() * scene.map.height) } });
  let t = t0;
  const end = t0 + seconds * 1000;
  let mode: FeelKind = kind;
  while (t < end) {
    if (kind === 'mixed') mode = r() < 0.6 ? (['combo', 'turns', 'stopgo'] as const)[Math.floor(r() * 3)] : 'clicks';
    if (mode === 'combo') {
      // 2–3 teclas em sequência rápida: ex. W, D (diagonal), solta W (fica D), solta D
      const ks = r() < 0.6 ? combo() : [...combo(), pick(1)[0]].filter((k, i, a) => a.indexOf(k) === i).slice(0, 3);
      for (const k of ks) { ev.push({ t, kind: 'down', key: k }); t += u(25, 90); }
      t += u(100, 420);
      for (const k of ks.sort(() => r() - 0.5)) { ev.push({ t, kind: 'up', key: k }); t += u(25, 110); }
      t += u(60, 350);
    } else if (mode === 'taps') {
      const k = pick(1)[0];
      ev.push({ t, kind: 'down', key: k });
      t += u(50, 130);
      ev.push({ t, kind: 'up', key: k });
      t += u(70, 220);
    } else if (mode === 'turns') {
      // sempre há uma tecla segurada: aperta a próxima e solta a anterior logo depois
      let prev = pick(1)[0];
      ev.push({ t, kind: 'down', key: prev });
      for (let i = 0; i < 6; i++) {
        t += u(150, 350);
        const next = KEYS.filter((k) => k !== prev)[Math.floor(r() * 3)];
        ev.push({ t, kind: 'down', key: next });
        t += u(20, 80);
        ev.push({ t, kind: 'up', key: prev });
        prev = next;
      }
      t += u(150, 350);
      ev.push({ t, kind: 'up', key: prev });
      t += u(100, 300);
    } else if (mode === 'stopgo') {
      const ks = r() < 0.5 ? pick(1) : combo();
      for (const k of ks) { ev.push({ t, kind: 'down', key: k }); t += u(10, 40); }
      t += u(250, 900);
      for (const k of ks) { ev.push({ t, kind: 'up', key: k }); t += u(5, 30); }
      t += u(120, 600);
    } else if (mode === 'walls') {
      const ks = r() < 0.6 ? combo() : pick(1);
      for (const k of ks) { ev.push({ t, kind: 'down', key: k }); t += u(10, 40); }
      t += u(800, 2200);
      for (const k of ks) { ev.push({ t, kind: 'up', key: k }); t += u(5, 30); }
      t += u(80, 300);
    } else {
      click(t);
      t += u(250, 1200);
      if (kind === 'mixed') { t += u(200, 600); continue; }
    }
  }
  return ev.filter((e) => e.t < end + 2000);
}

export interface FeelRun {
  kind: FeelKind; base: number; jitter: number; seed: number;
  inputs: number;
  /** Resposta visual: do input até a velocidade desenhada coincidir com a da referência offline (ms). */
  respP50: number; respP95: number; respMax: number;
  /** Inputs nunca refletidos na tela antes do input seguinte (mudança "engolida"). */
  missed: number;
  /** Deslizamento após soltar: distância desenhada além da referência, até o próximo input (tiles). */
  slideP95: number; slideMax: number;
  /**
   * Divergência desenhada × offline, quadro a quadro (tiles). A referência é reposicionada onde o
   * desenho está a cada input: mede o erro da RESPOSTA a cada input, não a deriva acumulada (a
   * integração do offline por quadro e a do movimento em passos de 1/30 s deslizam diferente
   * nas paredes, e isso o jogador não percebe).
   */
  divP95: number; divMax: number;
  /** Quadros com animação incoerente com o deslocamento desenhado (anda parado / desliza parado). */
  animIncoherent: number; slideIdleTiles: number;
  /** Correções do eco autoritativo vistas pelo jogador (tiles) e cortes/recusas do servidor. */
  corrections: number; maxCorrection: number; cuts: number; rejects: number; rateLimited: number;
  /** Mensagens de movimento enviadas por segundo (média e pior janela de 1 s). */
  movePerSec: number; maxMovePerSecWindow: number; bytesPerMove: number;
  /** Posição final: predição × servidor (tiles), depois de parar. */
  finalDesync: number;
  /** Observador: maior correção do remoto (tiles) e quantas viraram salto (> 2 tiles). */
  observerMaxCorrection: number; observerSnaps: number;
  /** Observador: soma das correções por minuto (tiles/min) — o "deslizar" que quem observa vê. */
  observerCorrPerMin: number;
  /** Observador: maior atraso extra adotado para este avatar (ms). */
  observerMaxExtra: number;
  /** Observador: desenho × trajetória autoritativa final no instante desenhado (tiles). */
  observerDivP95: number; observerDivMax: number;
  closes: number;
}

const pct = (xs: number[], q: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function feelRun(kind: FeelKind, link: LinkSpec, seed: number, seconds = 40): FeelRun {
  const sim = new Sim(seed);
  const a = new SimClient(sim, 'alice', link, seed * 3 + 1);
  const b = new SimClient(sim, 'bob', link, seed * 3 + 2);
  sim.at(0, () => a.connect());
  sim.at(0, () => b.connect());
  // heartbeat simulado (sem ele o RoomDO fecharia por inatividade em execuções longas)
  const endT = 1500 + seconds * 1000 + 8000; // 8 s finais parados: o caminho de um clique termina
  for (let t = 0; t < endT; t += 20_000) sim.at(t, () => { for (const c of sim.room.conns) c.ping = sim.t; });

  const world = new World(scene.map);
  let ref: ReturnType<World['get']> | null = null;
  const held = new Set<Phys>();
  let lastD = KEY_NONE;
  const inputs: Array<{ t: number; stop: boolean; next: number }> = [];
  const script = feelScript(kind, seconds, seed);
  const dOf = () => { let rr = 0, dn = 0; for (const k of held) { rr += AXES[k][0]; dn += AXES[k][1]; } return keyCode(Math.sign(rr), Math.sign(dn)); };
  for (const e of script) {
    sim.at(e.t, () => {
      if (!ref) return;
      const sync = () => { const s = a.session.self; if (s && ref) ref.pos = { ...s.predictor.drawPos(sim.t) }; };
      if (e.kind === 'click') {
        sync();
        held.clear(); lastD = KEY_NONE;
        a.session.click(e.tile); world.moveTo('me', e.tile);
        inputs.push({ t: sim.t, stop: false, next: Infinity });
        return;
      }
      if (e.kind === 'down') held.add(e.key); else held.delete(e.key);
      const d = dOf();
      if (d === lastD) return;
      lastD = d;
      sync();
      a.session.key(d); world.setIntent('me', keyVector(d));
      inputs.push({ t: sim.t, stop: d === KEY_NONE, next: Infinity });
    });
  }
  for (let i = 0; i + 1 < inputs.length; i++) inputs[i].next = inputs[i + 1].t;

  type F = { t: number; mp: Vec2; off: Vec2; moving: boolean };
  const frames: F[] = [];
  let moves = 0; const moveTimes: number[] = []; let moveBytes = 0;
  // história autoritativa final de alice (t0 não decresce; um movimento reaplicado reescreve só o futuro)
  const truth: Motion[] = [];
  const origMsg = sim.room.message.bind(sim.room);
  sim.room.message = (c, text) => {
    if (c.att.id === 'alice' && text.includes('"t":"move.')) { moves++; moveTimes.push(sim.t); moveBytes += text.length; }
    const before = c.att.m;
    origMsg(c, text);
    if (c.att.id === 'alice' && c.att.m && c.att.m !== before) {
      const m = motionFromWire(c.att.m);
      while (truth.length && truth[truth.length - 1].t0 > m.t0) truth.pop();
      truth.push(m);
    }
  };
  const truthAt = (t: number): Vec2 | null => { let m: Motion | null = null; for (const x of truth) { if (x.t0 <= t) m = x; else break; } return m ? evaluate(scene.map, m, t).p : null; };
  const obsDiv: number[] = [];
  for (let t = 0; t < endT; t += FRAME) {
    sim.at(t, () => {
      a.frame(); b.frame();
      const pv = b.session.peers.get('alice');
      if (pv && b.session.clock.isSynced && sim.t > 1500) {
        const rt = b.session.renderT();
        const op = pv.remote.pos(rt);
        // o remoto é desenhado `extraDelay` ms mais atrás de propósito: compara no mesmo instante
        const tp = truthAt(rt - ((pv.remote as { extraDelay?: number }).extraDelay ?? 0));
        if (tp) obsDiv.push(Math.hypot(op.x - tp.x, op.y - tp.y));
      }
      const s = a.session.self;
      if (!s) return;
      if (!ref) {
        const p = s.predictor.eval(sim.t).p;
        ref = world.spawnAvatar('me', { x: Math.floor(p.x), y: Math.floor(p.y) }, {} as never);
        ref.pos = { ...p };
      } else world.update(FRAME / 1000);
      const ev = s.predictor.eval(sim.t);
      frames.push({ t: sim.t, mp: s.predictor.drawPos(sim.t), off: { ...ref.pos }, moving: ev.moving });
    });
  }
  sim.run(endT);
  for (let i = 0; i + 1 < inputs.length; i++) inputs[i].next = inputs[i + 1].t;

  // velocidades desenhadas
  const v = (i: number, k: 'mp' | 'off'): Vec2 => i === 0 ? { x: 0, y: 0 } : { x: (frames[i][k].x - frames[i - 1][k].x) / (FRAME / 1000), y: (frames[i][k].y - frames[i - 1][k].y) / (FRAME / 1000) };
  const resp: number[] = []; let missed = 0; const slides: number[] = [];
  let fi = 0;
  for (const inp of inputs) {
    while (fi < frames.length && frames[fi].t < inp.t) fi++;
    let hit = -1;
    const limit = Math.min(inp.next, inp.t + 1500);
    // a referência offline reage no quadro seguinte; a resposta é quando o desenho passa a
    // andar como a referência (mesma velocidade ± 35%) — e assim fica por 2 quadros
    for (let j = fi + 1; j + 1 < frames.length && frames[j].t <= limit + FRAME; j++) {
      const ok = (k: number) => { const m = v(k, 'mp'), o = v(k, 'off'); return Math.hypot(m.x - o.x, m.y - o.y) < 0.35 * AVATAR_SPEED; };
      if (ok(j) && ok(j + 1)) { hit = j; break; }
    }
    // entrada curta demais para ser vista mesmo offline (< 4 quadros) não conta como "engolida"
    if (hit < 0) { if (inp.next - inp.t >= 4 * FRAME) missed++; }
    else resp.push(Math.max(0, frames[hit].t - inp.t - FRAME)); // desconta o quadro que a própria referência leva
    if (inp.stop) {
      let dm = 0, dof = 0;
      for (let j = fi + 1; j < frames.length && frames[j].t <= Math.min(inp.next, inp.t + 1000); j++) {
        dm += Math.hypot(frames[j].mp.x - frames[j - 1].mp.x, frames[j].mp.y - frames[j - 1].mp.y);
        dof += Math.hypot(frames[j].off.x - frames[j - 1].off.x, frames[j].off.y - frames[j - 1].off.y);
      }
      slides.push(Math.max(0, dm - dof));
    }
  }
  const div = frames.map((f) => Math.hypot(f.mp.x - f.off.x, f.mp.y - f.off.y));
  // o quadro em que o movimento começa/termina anda só parte do quadro: conta incoerência só se
  // persistir por 2 quadros seguidos, e deslize parado só depois do primeiro quadro parado
  let incoh = 0, idleSlide = 0;
  const bad = (i: number) => (Math.hypot(v(i, 'mp').x, v(i, 'mp').y) > 0.25 * AVATAR_SPEED) !== frames[i].moving;
  for (let i = 2; i < frames.length; i++) {
    if (bad(i) && bad(i - 1)) incoh++;
    if (!frames[i].moving && !frames[i - 1].moving) idleSlide += Math.hypot(v(i, 'mp').x, v(i, 'mp').y) * FRAME / 1000;
  }
  let maxWin = 0;
  for (let i = 0, j = 0; i < moveTimes.length; i++) { while (moveTimes[i] - moveTimes[j] >= 1000) j++; maxWin = Math.max(maxWin, i - j + 1); }
  const self = a.session.self!;
  const srv = sim.room.conns.find((c) => !c.closed && c.att.id === 'alice')?.att;
  const sp = srv?.m ? evaluate(scene.map, motionFromWire(srv.m), sim.t).p : null;
  const cp = self.predictor.eval(sim.t).p;
  const peer = b.session.peers.get('alice');
  return {
    kind, base: link.base, jitter: link.jitter, seed, inputs: inputs.length,
    respP50: Math.round(pct(resp, 0.5)), respP95: Math.round(pct(resp, 0.95)), respMax: Math.round(Math.max(0, ...resp)), missed,
    slideP95: r3(pct(slides, 0.95)), slideMax: r3(Math.max(0, ...slides)),
    divP95: r3(pct(div, 0.95)), divMax: r3(Math.max(...div)),
    animIncoherent: incoh, slideIdleTiles: r3(idleSlide),
    corrections: self.predictor.stats.corrections, maxCorrection: r3(self.predictor.stats.maxCorrection),
    cuts: a.session.stats.cuts, rejects: a.session.stats.rejects, rateLimited: a.session.stats.rateLimited,
    movePerSec: +(moves / seconds).toFixed(2), maxMovePerSecWindow: maxWin, bytesPerMove: Math.round(moveBytes / Math.max(1, moves)),
    finalDesync: sp ? r3(Math.hypot(sp.x - cp.x, sp.y - cp.y)) : -1,
    observerMaxCorrection: r3(peer?.remote.stats.maxCorrection ?? -1), observerSnaps: peer?.remote.stats.snaps ?? -1, observerCorrPerMin: r3((peer?.remote.stats.sumCorrection ?? 0) / (seconds / 60)), observerMaxExtra: Math.round((peer?.remote.stats as { maxExtra?: number } | undefined)?.maxExtra ?? 0),
    observerDivP95: r3(pct(obsDiv, 0.95)), observerDivMax: r3(Math.max(0, ...obsDiv)),
    closes: a.closes.length + b.closes.length,
  };
}

export const FEEL_KINDS: FeelKind[] = ['combo', 'taps', 'turns', 'stopgo', 'walls', 'clicks', 'mixed'];
export const FEEL_LINKS: LinkSpec[] = [{ base: 30, jitter: 10 }, { base: 100, jitter: 30 }, { base: 200, jitter: 60 }];

/** Resumo por tipo de entrada (pior caso entre latências e sementes). */
export function feelSummary(rows: FeelRun[]) {
  const by = new Map<string, FeelRun[]>();
  for (const r of rows) by.set(r.kind, [...(by.get(r.kind) ?? []), r]);
  const out: Record<string, unknown> = {};
  const mx = (rs: FeelRun[], f: (r: FeelRun) => number) => Math.max(...rs.map(f));
  const sm = (rs: FeelRun[], f: (r: FeelRun) => number) => rs.reduce((s, r) => s + f(r), 0);
  for (const [k, rs] of by) {
    out[k] = {
      respP50: mx(rs, (r) => r.respP50), respP95: mx(rs, (r) => r.respP95), respMax: mx(rs, (r) => r.respMax),
      missedShare: +(sm(rs, (r) => r.missed) / Math.max(1, sm(rs, (r) => r.inputs))).toFixed(3),
      slideP95: mx(rs, (r) => r.slideP95), slideMax: mx(rs, (r) => r.slideMax),
      divP95: mx(rs, (r) => r.divP95), divMax: mx(rs, (r) => r.divMax),
      animIncoherentShare: +(sm(rs, (r) => r.animIncoherent) / (rs.length * 60 * 48)).toFixed(4), slideIdleTiles: mx(rs, (r) => r.slideIdleTiles),
      maxCorrection: mx(rs, (r) => r.maxCorrection), corrections: sm(rs, (r) => r.corrections), cuts: sm(rs, (r) => r.cuts), rejects: sm(rs, (r) => r.rejects),
      rateLimited: sm(rs, (r) => r.rateLimited), maxMovePerSec: mx(rs, (r) => r.movePerSec), maxMovePerSecWindow: mx(rs, (r) => r.maxMovePerSecWindow),
      bytesPerMove: mx(rs, (r) => r.bytesPerMove), finalDesync: mx(rs, (r) => r.finalDesync), observerMaxCorrection: mx(rs, (r) => r.observerMaxCorrection),
      observerSnaps: sm(rs, (r) => r.observerSnaps), observerCorrPerMin: mx(rs, (r) => r.observerCorrPerMin), observerMaxExtra: mx(rs, (r) => r.observerMaxExtra), observerDivP95: mx(rs, (r) => r.observerDivP95), observerDivMax: mx(rs, (r) => r.observerDivMax),
      closes: sm(rs, (r) => r.closes),
    };
  }
  return out;
}
