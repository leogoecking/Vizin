// Movimento sob demanda e orçamento de deslocamento (ADR-0004 rev. 1.2).
// Inclui testes de propriedade do limite D(t1,t2) ≤ 0,75 + 3,52·(t2 − t1).
import { describe, expect, it } from 'vitest';
import { TileMap } from '../src/core/map';
import { collides } from '../src/core/collision';
import {
  CREDIT_MAX, CREDIT_RATE, evaluate, judgeAnchor, KEY_NONE, KEY_TIMEOUT, keyCode, keyCodeFromVector, keyVector,
  newCredit, pathLength, planPath, qv, qvFree, reachable, segmentBlocked, type Credit, type Motion,
} from '../src/core/motion';
import { AVATAR_RADIUS, AVATAR_SPEED } from '../src/core/world';
import { buildRoom } from '../src/world/room';
import { MP_FURNITURE, MP_ROOM } from '../src/net/content';
import type { Vec2 } from '../src/core/iso';

const V = AVATAR_SPEED;
const BOUND = (T: number) => CREDIT_MAX + (V + CREDIT_RATE) * T;
const open = new TileMap(40, 40);
const walled = new TileMap(12, 12, [{ id: 'w', kind: 'wall', blocking: true, x: 6, y: 0, w: 1, h: 12 }]);
const resenhaScene = buildRoom(MP_ROOM, MP_FURNITURE);
const resenha = resenhaScene.map;
const SPAWN = { x: resenhaScene.spawn().tile[0] + 0.5, y: resenhaScene.spawn().tile[1] + 0.5 };

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('códigos de teclado', () => {
  it('os 9 códigos cobrem os vetores do InputController e voltam iguais', () => {
    for (let d = 0; d < 9; d++) expect(keyCodeFromVector(keyVector(d))).toBe(d);
    expect(keyCode(0, 0)).toBe(KEY_NONE);
    expect(keyVector(KEY_NONE)).toEqual({ x: 0, y: 0 });
  });
});

describe('avaliação sob demanda', () => {
  it('intenção anda à velocidade nominal em espaço aberto', () => {
    const d = keyCode(1, 1); // W+D… (direita+baixo) = +x puro
    const m: Motion = { kind: 'key', p: { x: 5, y: 5 }, t0: 0, d };
    const e = evaluate(open, m, 1000);
    expect(Math.hypot(e.p.x - 5, e.p.y - 5)).toBeCloseTo(V, 6);
    expect(e.moving).toBe(true);
  });

  it('intenção expira após KEY_TIMEOUT: custo limitado mesmo após horas sem âncora', () => {
    const m: Motion = { kind: 'key', p: { x: 5, y: 5 }, t0: 0, d: keyCode(1, 1) };
    const a = evaluate(open, m, KEY_TIMEOUT * 1000);
    const b = evaluate(open, m, 10 * 3600 * 1000);
    expect(b.p).toEqual(a.p);
    expect(b.moving).toBe(false);
    const t = performance.now();
    for (let i = 0; i < 1000; i++) evaluate(open, m, 1e9 + i);
    expect((performance.now() - t) / 1000).toBeLessThan(1); // < 1 ms por avaliação
  });

  it('intenção contra a parede para e não atravessa', () => {
    const m: Motion = { kind: 'key', p: { x: 5, y: 5.5 }, t0: 0, d: keyCode(1, 1) };
    const e = evaluate(walled, m, 1400);
    expect(e.p.x).toBeLessThanOrEqual(6 - 0.25 + 1e-9);
    expect(e.moving).toBe(false);
  });

  it('caminho é analítico: posição = distância percorrida, depois para no fim', () => {
    const path = planPath(open, { x: 2.5, y: 2.5 }, { x: 8, y: 2 })!;
    const m: Motion = { kind: 'path', p: { x: 2.5, y: 2.5 }, t0: 1000, path };
    expect(evaluate(open, m, 1000 + 500).p.x).toBeCloseTo(2.5 + V * 0.5, 6);
    const L = pathLength(m.p, path);
    const end = evaluate(open, m, 1000 + (L / V) * 1000 + 5000);
    expect(end.p).toEqual({ x: 8.5, y: 2.5 });
    expect(end.moving).toBe(false);
  });
});

describe('crédito de correção', () => {
  const ps = { x: 5, y: 5 };
  it('correção pequena é aceita e consome só a correção', () => {
    const v = judgeAnchor(open, ps, { x: 5.2, y: 5 }, newCredit(0), 0);
    expect(v.kind).toBe('accept');
    expect(v.credit.value).toBeCloseTo(CREDIT_MAX - 0.2, 6);
  });
  it('correção acima do crédito é cortada no crédito disponível', () => {
    const v = judgeAnchor(open, ps, { x: 6.2, y: 5 }, newCredit(0), 0);
    expect(v.kind).toBe('cut');
    expect(Math.hypot(v.p.x - 5, v.p.y - 5)).toBeLessThanOrEqual(CREDIT_MAX);
    expect(v.credit.value).toBeGreaterThanOrEqual(0);
  });
  it('teleporte (salto impossível) é recusado, sem deslocar nem consumir', () => {
    const v = judgeAnchor(open, ps, { x: 10, y: 5 }, newCredit(0), 0);
    expect(v).toMatchObject({ kind: 'reject', reason: 'jump', p: ps });
    expect(v.credit.value).toBe(CREDIT_MAX);
  });
  it('atravessar parede é recusado; âncora dentro de bloqueio é inválida', () => {
    // atravessar uma parede de 1 tile exige ≥ 1,5 tile (parede + 2 raios): sempre recusa
    expect(judgeAnchor(walled, { x: 5.74, y: 5.5 }, { x: 7.26, y: 5.5 }, newCredit(0), 0).kind).toBe('reject');
    // contornar a quina de um bloco (em L, sem atravessar) é legítimo
    const corner = new TileMap(12, 12, [{ id: 'b', kind: 'wall', blocking: true, x: 6, y: 5, w: 1, h: 1 }]);
    expect(judgeAnchor(corner, { x: 5.6, y: 5.6 }, { x: 6.6, y: 6.6 }, newCredit(0), 0).kind).not.toBe('reject');
    // espremer-se na diagonal entre dois blocos (nenhuma rota livre): bloqueado
    const squeeze = new TileMap(12, 12, [
      { id: 'b1', kind: 'wall', blocking: true, x: 6, y: 5, w: 1, h: 1 },
      { id: 'b2', kind: 'wall', blocking: true, x: 5, y: 6, w: 1, h: 1 },
    ]);
    expect(judgeAnchor(squeeze, { x: 5.6, y: 5.6 }, { x: 6.6, y: 6.6 }, newCredit(0), 0)).toMatchObject({ kind: 'reject', reason: 'blocked' });
    expect(judgeAnchor(walled, { x: 5.6, y: 5.5 }, { x: 6.5, y: 5.5 }, newCredit(0), 0)).toMatchObject({ kind: 'reject', reason: 'invalid' });
    expect(judgeAnchor(open, ps, { x: NaN, y: 5 }, newCredit(0), 0).kind).toBe('reject');
  });
  it('reposição de 0,32 tile/s, teto de 0,75', () => {
    const empty: Credit = { value: 0, at: 0 };
    expect(judgeAnchor(open, ps, { x: 5.3, y: 5 }, empty, 1000).kind).toBe('accept'); // 0,32 disponível
    expect(judgeAnchor(open, ps, { x: 5.4, y: 5 }, empty, 1000).kind).toBe('cut');
    const long = judgeAnchor(open, ps, ps, empty, 3_600_000);
    expect(long.credit.value).toBe(CREDIT_MAX);
  });
  it('segmentBlocked detecta quinas', () => {
    expect(segmentBlocked(walled, { x: 5.5, y: 3 }, { x: 7.5, y: 3 })).toBe(true);
    expect(segmentBlocked(open, { x: 5.5, y: 3 }, { x: 7.5, y: 3 })).toBe(false);
  });
});

// ---------- simulação do lado do servidor (mesma regra do RoomCore) ----------

type Msg = { t: number; kind: 'key'; d: number; p: Vec2 } | { t: number; kind: 'to'; to: Vec2 };

/** Aplica mensagens (instantes de chegada no servidor) e devolve a trajetória aceita amostrada. */
function runServer(map: TileMap, start: Vec2, msgs: Msg[], tEnd: number, dtSample = 10) {
  let m: Motion = { kind: 'idle', p: start, t0: 0 };
  let credit = newCredit(0);
  let cuts = 0, rejects = 0;
  const samples: Array<{ t: number; p: Vec2 }> = [];
  let mi = 0;
  for (let t = 0; t <= tEnd; t += dtSample) {
    while (mi < msgs.length && msgs[mi].t <= t) {
      const msg = msgs[mi++];
      const ps: Vec2 = evaluate(map, m, msg.t).p;
      if (msg.kind === 'to') {
        const path = planPath(map, ps, msg.to);
        if (path) m = { kind: 'path', p: ps, t0: msg.t, path };
        continue;
      }
      const v = judgeAnchor(map, ps, msg.p, credit, msg.t);
      credit = v.credit;
      if (v.kind === 'cut') cuts++;
      if (v.kind === 'reject') rejects++;
      const p = v.kind === 'reject' ? ps : v.p;
      // a correção aceita é um salto em msg.t: registra antes e depois
      samples.push({ t: msg.t, p: ps });
      samples.push({ t: msg.t, p });
      m = msg.d === KEY_NONE ? { kind: 'idle', p, t0: msg.t } : { kind: 'key', p, t0: msg.t, d: msg.d };
    }
    samples.push({ t, p: evaluate(map, m, t).p });
  }
  samples.sort((a, b) => a.t - b.t);
  return { samples, cuts, rejects };
}

/** Maior excesso sobre o limite em qualquer janela [t1, t2] (O(n) por sufixo máximo). */
function worstExcess(samples: Array<{ t: number; p: Vec2 }>): number {
  const n = samples.length;
  const S = new Float64Array(n);
  for (let i = 1; i < n; i++) S[i] = S[i - 1] + Math.hypot(samples[i].p.x - samples[i - 1].p.x, samples[i].p.y - samples[i - 1].p.y);
  const k = V + CREDIT_RATE;
  // excesso(i,j) = (S[j] − k·t_j) − (S[i] − k·t_i) − Cmax
  let bestSuffix = -Infinity;
  let worst = -Infinity;
  for (let i = n - 1; i >= 0; i--) {
    const g = S[i] - (k * samples[i].t) / 1000;
    bestSuffix = Math.max(bestSuffix, g);
    worst = Math.max(worst, bestSuffix - g - CREDIT_MAX);
  }
  return worst;
}

/** Cliente adversário: mensagens a `hz`, sempre pedindo `ask` tiles além da posição autoritativa. */
function adversary(map: TileMap, seed: number, hz: number, ask: number, seconds: number, mixClicks = false, start: Vec2 = { x: 20, y: 20 }): Msg[] {
  const r = rng(seed);
  const msgs: Msg[] = [];
  let m: Motion = { kind: 'idle', p: start, t0: 0 };
  for (let t = 50; t < seconds * 1000; t += 1000 / hz) {
    const ps: Vec2 = evaluate(map, m, t).p;
    if (mixClicks && r() < 0.3) {
      const to = { x: Math.floor(r() * map.width), y: Math.floor(r() * map.height) };
      msgs.push({ t, kind: 'to', to });
      const path = planPath(map, ps, to);
      if (path) m = { kind: 'path', p: ps, t0: t, path };
      continue;
    }
    const d = Math.floor(r() * 9);
    const a = r() * Math.PI * 2;
    const k = keyVector(d);
    const dirx = k.x || Math.cos(a), diry = k.y || Math.sin(a);
    const len = Math.hypot(dirx, diry) || 1;
    const p = { x: ps.x + (dirx / len) * ask, y: ps.y + (diry / len) * ask };
    msgs.push({ t, kind: 'key', d, p });
    m = { kind: 'key', p, t0: t, d }; // o adversário supõe que tudo foi aceito
  }
  return msgs;
}

describe('propriedade: limite de deslocamento', () => {
  it('qualquer agenda (0,1–50 msg/s), âncora adversária e janela: D ≤ 0,75 + 3,52·T', () => {
    const r = rng(2026);
    for (let trial = 0; trial < 120; trial++) {
      const hz = [0.1, 0.5, 1, 2, 5, 10, 20, 50][trial % 8];
      const ask = [0.05, 0.3, 0.74, 1.2, 1.49][Math.floor(r() * 5)];
      const msgs = adversary(open, 1000 + trial, hz, ask, 6, trial % 3 === 0);
      const { samples } = runServer(open, { x: 20, y: 20 }, msgs, 6000);
      expect(worstExcess(samples)).toBeLessThanOrEqual(1e-6);
    }
  });

  it('independência da frequência: 10 s com 1, 5, 20 e 50 msg/s pedindo +0,3 tile ⇒ ≤ 35,95 tiles', () => {
    for (const hz of [1, 5, 20, 50]) {
      const msgs = adversary(open, 7, hz, 0.3, 10).map((m) => (m.kind === 'key' ? { ...m, d: keyCode(1, 1) } : m));
      const { samples } = runServer(open, { x: 20, y: 20 }, msgs, 10_000);
      let total = 0;
      for (let i = 1; i < samples.length; i++) total += Math.hypot(samples[i].p.x - samples[i - 1].p.x, samples[i].p.y - samples[i - 1].p.y);
      expect(total).toBeLessThanOrEqual(BOUND(10) + 1e-6);
      expect(BOUND(10)).toBeCloseTo(35.95, 6);
    }
  });

  it('alternância rápida teclado/clique (a cada 100–200 ms) com âncoras adiantadas: sem ganho por troca', () => {
    for (let seed = 0; seed < 30; seed++) {
      const msgs = adversary(open, 500 + seed, 7, 0.7, 8, true);
      const { samples } = runServer(open, { x: 20, y: 20 }, msgs, 8000);
      expect(worstExcess(samples)).toBeLessThanOrEqual(1e-6);
    }
  });

  it('rajada após 5 s parado: ganho ≤ Cmax', () => {
    const msgs: Msg[] = [{ t: 5000, kind: 'key', d: KEY_NONE, p: { x: 21.4, y: 20 } }];
    const { samples } = runServer(open, { x: 20, y: 20 }, msgs, 6000);
    const end = samples[samples.length - 1].p;
    expect(Math.hypot(end.x - 20, end.y - 20)).toBeLessThanOrEqual(CREDIT_MAX + 1e-9);
  });

  it('nenhuma posição aceita fica dentro de bloqueio, e cada trecho é alcançável sem atravessar parede (A Resenha)', () => {
    for (let seed = 0; seed < 40; seed++) {
      const start = { x: SPAWN.x, y: SPAWN.y };
      const msgs = adversary(resenha, 900 + seed, 10, 1.4, 4, seed % 2 === 0, start);
      const { samples } = runServer(resenha, start, msgs, 4000);
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1].p, b = samples[i].p;
        expect(resenha.isWalkable(Math.floor(b.x), Math.floor(b.y))).toBe(true);
        if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-9 && !reachable(resenha, a, b)) throw new Error(`seed ${seed} t=${samples[i].t} ${JSON.stringify(a)} -> ${JSON.stringify(b)} collA=${collides(resenha, a.x, a.y, 0.25)} collB=${collides(resenha, b.x, b.y, 0.25)}`);
      }
    }
  });
});

// ---------- cliente honesto ----------

/**
 * Cliente honesto (teclado): prediz localmente com as mesmas funções, envia mudança de direção
 * e âncora a cada 1 s; latência de ida varia no máximo `jitter` entre mensagens. A alternância
 * com clique depende da reconciliação do cliente (eco autoritativo) e é testada com o RoomCore
 * e a NetSession reais em tests/net-sim.test.ts.
 */
function honest(map: TileMap, seed: number, seconds: number, baseLatency: number, jitter: number): Msg[] {
  const r = rng(seed);
  const msgs: Msg[] = [];
  let local: Motion = { kind: 'idle', p: { x: 20, y: 20 }, t0: 0 };
  let L = baseLatency;
  let lastArrive = 0;
  let nextTurn = 0;
  let nextAnchor = Infinity;
  let d = KEY_NONE;
  const send = (t: number, dd: number, p: Vec2) => {
    L = Math.max(5, Math.min(baseLatency + jitter, Math.max(baseLatency - jitter, L + (r() * 2 - 1) * jitter)));
    const arrive = Math.max(lastArrive, t + L); // TCP: ordem preservada
    lastArrive = arrive;
    msgs.push({ t: arrive, kind: 'key', d: dd, p });
  };
  for (let t = 0; t < seconds * 1000; t += 1000 / 60) {
    if (t >= nextTurn || (t >= nextAnchor && d !== KEY_NONE)) {
      const turn = t >= nextTurn;
      if (turn) {
        nextTurn = t + 2000 + r() * 3000;
        d = [keyCode(1, 0), keyCode(-1, 0), keyCode(0, 1), keyCode(0, -1), keyCode(1, 1), keyCode(-1, -1)][Math.floor(r() * 6)];
      }
      const pos: Vec2 = evaluate(map, local, t).p;
      local = { kind: 'key', p: pos, t0: t, d };
      send(t, d, pos);
      nextAnchor = t + 1000;
    }
  }
  return msgs;
}

describe('propriedade: cliente honesto nunca é cortado', () => {
  it('60 s de teclado contínuo com curvas, latência 50/150/250 ms e variação ≤ 50 ms: 0 cortes, 0 recusas', () => {
    for (const base of [50, 150, 250]) for (let seed = 0; seed < 10; seed++) {
      const msgs = honest(open, 100 + seed, 60, base, 50);
      const { cuts, rejects } = runServer(open, { x: 20, y: 20 }, msgs, 61_000, 50);
      expect({ base, seed, cuts, rejects }).toEqual({ base, seed, cuts: 0, rejects: 0 });
    }
  });

  it('pico isolado de +200 ms (achado F1): entrada aceita; a saída pede outra correção e é cortada em ≈ 0,21 tile', () => {
    // Teclado em linha reta, latência constante de 80 ms, âncoras a cada 1 s; a âncora de 5 s
    // sofre +200 ms. Entrada: o servidor avalia 200 ms "a mais" → correção de 0,64 (aceita,
    // crédito 0,75 → 0,11). Saída (âncora de 6 s, latência normal): o tempo do servidor se
    // comprime 200 ms → outra correção de 0,64 com crédito 0,11 + 0,32 = 0,43 → corte de ≈ 0,21.
    // A ADR-0004 rev. 1.2 previa "0 cortes" com uma só correção; ver docs/p1.0-multiplayer-poc.md §F1.
    const d = keyCode(1, 1);
    const msgs: Msg[] = [];
    for (let k = 0; k <= 8; k++) {
      const send = k * 1000;
      msgs.push({ t: send + 80 + (k === 5 ? 200 : 0), kind: 'key', d, p: { x: 5 + V * (send / 1000), y: 20 } });
    }
    const { cuts, rejects } = runServer(open, { x: 5, y: 20 }, msgs, 9000, 10);
    expect(rejects).toBe(0);
    expect(cuts).toBe(1);
    // espaçadas ≥ 1,7 s (crédito repõe 0,64), entrada e saída passam sem corte
    const spaced: Msg[] = [];
    for (let k = 0; k <= 8; k++) {
      const send = k * 1000;
      spaced.push({ t: send + 80 + (k === 5 ? 200 : 0), kind: 'key', d, p: { x: 5 + V * (send / 1000), y: 20 } });
    }
    spaced.splice(6, 1); // sem a âncora de 6 s: a saída fica para 7 s (2 s depois da entrada)
    expect(runServer(open, { x: 5, y: 20 }, spaced, 9000, 10).cuts).toBe(0);
  });
});

describe('posições difundidas nunca colidem (achado da carga P1.0)', () => {
  // Antes: o passo do teclado interpolava em reta verificada só nas pontas (amostragem de 0,1
  // tile > passo de 0,107) e raspava quinas; a posição autoritativa colidia e toda âncora
  // honesta seguinte era recusada como inválida (avatar preso). Visto em bots: 1–2 recusas/15 min.
  it('caso real reproduzido: teclado contra a quina não termina dentro dela', () => {
    const m = resenhaScene.map;
    const p = { x: 12.877135160379112, y: 1.2656903064344078 };
    const ev = evaluate(m, { kind: 'key', p, t0: 0, d: 3 }, 934.3298653839156);
    expect(collides(m, ev.p.x, ev.p.y, AVATAR_RADIUS)).toBe(false);
    const ps = qvFree(m, ev.p);
    expect(judgeAnchor(m, ps, ps, newCredit(0), 1000).kind).toBe('accept');
  });

  it('propriedade: avaliação de teclado e sua quantização nunca colidem', () => {
    const m = resenhaScene.map;
    const r = rng(5);
    let n = 0;
    for (let i = 0; i < 100_000; i++) {
      const p = { x: 1 + r() * (m.width - 2), y: 1 + r() * (m.height - 2) };
      if (collides(m, p.x, p.y, AVATAR_RADIUS)) continue;
      const d = Math.floor(r() * 9);
      if (d === KEY_NONE) continue;
      const ev = evaluate(m, { kind: 'key', p, t0: 0, d }, r() * 1500);
      n++;
      expect(collides(m, ev.p.x, ev.p.y, AVATAR_RADIUS)).toBe(false);
      const q = qv(ev.p), f = qvFree(m, ev.p);
      expect(collides(m, q.x, q.y, AVATAR_RADIUS)).toBe(false);
      expect(f).toEqual(q); // a rede de segurança só age se q colidir
    }
    expect(n).toBeGreaterThan(30_000);
  });

  it('propriedade: caminhos de clique nunca colidem', () => {
    const m = resenhaScene.map;
    const r = rng(9);
    for (let i = 0; i < 800; i++) {
      const p = { x: 1 + r() * (m.width - 2), y: 1 + r() * (m.height - 2) };
      if (collides(m, p.x, p.y, AVATAR_RADIUS)) continue;
      const path = planPath(m, p, { x: Math.floor(r() * m.width), y: Math.floor(r() * m.height) });
      if (!path) continue;
      for (let t = 0; t < 6000; t += 37) {
        const e = evaluate(m, { kind: 'path', p, t0: 0, path }, t);
        expect(collides(m, e.p.x, e.p.y, AVATAR_RADIUS)).toBe(false);
      }
    }
  });
});
