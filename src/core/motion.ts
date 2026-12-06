// Movimento avaliado sob demanda e orçamento de deslocamento (P1.0, ADR-0004 rev. 1.2).
// Puro e determinístico: o servidor, os avatares remotos e a predição local usam
// exatamente estas funções, com o mesmo resultado em qualquer V8.
//
// Três grandezas, separadas:
//  - deslocamento autoritativo: intenção (teclado) ou caminho (clique) integrados a
//    AVATAR_SPEED desde t0 — não consome crédito;
//  - correção residual: diferença entre a âncora do cliente e a posição autoritativa;
//  - crédito de correção: repõe CREDIT_RATE tile/s, teto CREDIT_MAX; só correções o consomem.
// Limite: distância aceita em qualquer intervalo T ≤ CREDIT_MAX + (AVATAR_SPEED + CREDIT_RATE)·T.

import { collides, moveWithCollision } from './collision';
import { screenKeysToGrid } from './direction';
import { tileCenter, type Vec2 } from './iso';
import type { TileMap } from './map';
import { findPathToNearest } from './pathfinding';
import { AVATAR_RADIUS, AVATAR_SPEED } from './world';

/** Passo fixo da integração da intenção, em segundos (o mesmo em todos os lados). */
export const KEY_STEP = 1 / 30;
/** Sem nova âncora por este tempo, a intenção expira e o avatar para (cliente reancora a cada 1 s). */
export const KEY_TIMEOUT = 1.5;
/** Intervalo de reancoragem do teclado em movimento contínuo (s). */
export const ANCHOR_INTERVAL = 1;
export const CREDIT_RATE = 0.32;
export const CREDIT_MAX = 0.75;
/** Correção acima disto é um salto impossível: recusa (não corte). */
export const JUMP_REJECT = 1.5;
/** Amostragem do segmento de correção contra a colisão. */
const SEGMENT_STEP = 0.1;
/** Quantização das posições trafegadas (servidor e clientes partem do mesmo número). */
const Q = 1000;

export const q3 = (v: number): number => Math.round(v * Q) / Q;
export const qv = (p: Vec2): Vec2 => ({ x: q3(p.x), y: q3(p.y) });

/**
 * Quantiza sem entrar na colisão. Uma posição encostada na parede pode arredondar para dentro
 * dela (achado na carga da P1.0: ~0,05% das paradas em parede); a posição difundida passaria a
 * colidir e toda âncora honesta seguinte seria recusada como inválida. Entre os 4 vizinhos da
 * grade de 1e-3 (distância ≤ 1,42e-3), escolhe o mais próximo livre. Determinística: cliente e
 * servidor chegam ao mesmo ponto.
 */
export function qvFree(map: TileMap, p: Vec2): Vec2 {
  const q = qv(p);
  if (!collides(map, q.x, q.y, AVATAR_RADIUS)) return q;
  let best: Vec2 | null = null;
  let bd = Infinity;
  for (const x of [Math.floor(p.x * Q) / Q, Math.ceil(p.x * Q) / Q]) {
    for (const y of [Math.floor(p.y * Q) / Q, Math.ceil(p.y * Q) / Q]) {
      if (collides(map, x, y, AVATAR_RADIUS)) continue;
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bd) { bd = d; best = { x, y }; }
    }
  }
  return best ?? q;
}

// ---- teclado: 9 códigos (right, down) ∈ {-1,0,1}²; 4 = parado ----

export const KEY_NONE = 4;
export const keyCode = (right: number, down: number): number => (Math.sign(right) + 1) * 3 + (Math.sign(down) + 1);
export function keyAxes(d: number): [number, number] {
  return [Math.floor(d / 3) - 1, (d % 3) - 1];
}
export function keyVector(d: number): Vec2 {
  const [r, dn] = keyAxes(d);
  return screenKeysToGrid(r, dn);
}
/** Vetor em grade (saída do InputController) → código; null se não for um dos 9 vetores. */
export function keyCodeFromVector(v: Vec2): number | null {
  for (let d = 0; d < 9; d++) {
    const k = keyVector(d);
    if (Math.abs(k.x - v.x) < 1e-9 && Math.abs(k.y - v.y) < 1e-9) return d;
  }
  return null;
}

// ---- estados de movimento (tempo em ms do relógio de quem avalia) ----

export type Motion =
  | { kind: 'idle'; p: Vec2; t0: number }
  | { kind: 'key'; p: Vec2; t0: number; d: number }
  | { kind: 'path'; p: Vec2; t0: number; path: Vec2[] };

export interface Evaluated {
  p: Vec2;
  /** Ainda se movendo em t (para animação e para saber se a intenção expirou). */
  moving: boolean;
  /** Vetor do movimento em t (para a direção do avatar); zero se parado. */
  heading: Vec2;
}

/**
 * Integra a intenção na grade fixa de passos a partir de t0 e interpola dentro do passo: a posição
 * é contínua no tempo (avaliar em t e em t + 16 ms não muda a partição dos passos, que perto das
 * paredes mudaria o resultado do deslize). Termina cedo se travar (direção constante ⇒ continua
 * travado). Se o ponto interpolado tocar um bloqueio (quina), fica no último passo válido.
 */
function integrateKey(map: TileMap, p: Vec2, d: number, seconds: number): { p: Vec2; stuck: boolean } {
  const v = keyVector(d);
  if (v.x === 0 && v.y === 0) return { p, stuck: true };
  const step = { x: v.x * AVATAR_SPEED * KEY_STEP, y: v.y * AVATAR_SPEED * KEY_STEP };
  const whole = Math.floor(seconds / KEY_STEP + 1e-9);
  const frac = seconds / KEY_STEP - whole;
  let pos = p;
  for (let i = 0; i < whole; i++) {
    const next = moveWithCollision(map, pos, step, AVATAR_RADIUS);
    if (Math.abs(next.x - pos.x) + Math.abs(next.y - pos.y) < 1e-12) return { p: pos, stuck: true };
    pos = next;
  }
  if (frac <= 1e-9) return { p: pos, stuck: false };
  const next = moveWithCollision(map, pos, step, AVATAR_RADIUS);
  if (Math.abs(next.x - pos.x) + Math.abs(next.y - pos.y) < 1e-12) return { p: pos, stuck: true };
  return { p: withinStep(map, pos, next, frac), stuck: false };
}

/**
 * Ponto a fração `f` do passo pos→next. Um passo (≤ 0,107 tile < 0,9·raio) é um único subpasso de
 * moveWithCollision: x primeiro, depois y — os dois trechos desse "L" já foram validados. Se o
 * segmento reto estiver livre, usa a reta (sem serrilhado); senão o L, decidido por passo (contínuo).
 */
function withinStep(map: TileMap, pos: Vec2, next: Vec2, f: number): Vec2 {
  if (segmentClear(map, pos, next)) return { x: pos.x + (next.x - pos.x) * f, y: pos.y + (next.y - pos.y) * f };
  const l1 = Math.abs(next.x - pos.x);
  const l2 = Math.abs(next.y - pos.y);
  const s = f * (l1 + l2);
  if (s <= l1) return { x: pos.x + Math.sign(next.x - pos.x) * s, y: pos.y };
  return { x: next.x, y: pos.y + Math.sign(next.y - pos.y) * (s - l1) };
}

/**
 * Segmento a→b inteiramente livre, de forma EXATA (não amostrada): a ocupação da caixa só muda
 * quando uma de suas bordas cruza uma linha inteira da grade; testa as pontas e um ponto entre
 * cada par de cruzamentos consecutivos. Usado no passo do teclado, curto demais para a amostragem
 * de `segmentBlocked` (que só veria as pontas e deixaria a reta raspar uma quina).
 */
export function segmentClear(map: TileMap, a: Vec2, b: Vec2): boolean {
  const ts = [0, 1];
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [o, d] of [[a.x, dx], [a.y, dy]] as const) {
    if (Math.abs(d) < 1e-15) continue;
    for (const off of [-AVATAR_RADIUS, AVATAR_RADIUS - 1e-6]) { // mesmo EPS de collides
      const e0 = o + off, e1 = o + d + off;
      for (let k = Math.ceil(Math.min(e0, e1)); k <= Math.floor(Math.max(e0, e1)); k++) {
        const t = (k - e0) / d;
        if (t > 0 && t < 1) ts.push(t);
      }
    }
  }
  ts.sort((u, v) => u - v);
  const at = (t: number) => collides(map, a.x + dx * t, a.y + dy * t, AVATAR_RADIUS);
  if (at(0) || at(1)) return false;
  for (let i = 0; i + 1 < ts.length; i++) {
    if (ts[i + 1] - ts[i] < 1e-12) continue;
    if (at((ts[i] + ts[i + 1]) / 2)) return false;
  }
  return true;
}

/** Posição ao longo do caminho (centros de tile, em linha reta) após percorrer `dist`. */
function walkPath(p0: Vec2, path: Vec2[], dist: number): { p: Vec2; done: boolean; heading: Vec2 } {
  let p = p0;
  let left = dist;
  for (const tile of path) {
    const c = tileCenter(tile.x, tile.y);
    const dx = c.x - p.x;
    const dy = c.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) { p = c; continue; }
    if (left < len) return { p: { x: p.x + (dx / len) * left, y: p.y + (dy / len) * left }, done: false, heading: { x: dx / len, y: dy / len } };
    left -= len;
    p = c;
  }
  return { p, done: true, heading: { x: 0, y: 0 } };
}

/** Comprimento total do caminho a partir de p0. */
export function pathLength(p0: Vec2, path: Vec2[]): number {
  let p = p0;
  let total = 0;
  for (const tile of path) {
    const c = tileCenter(tile.x, tile.y);
    total += Math.hypot(c.x - p.x, c.y - p.y);
    p = c;
  }
  return total;
}

/**
 * Posição autoritativa em `t` (ms). Custo limitado mesmo após longa inatividade:
 * a intenção integra no máximo KEY_TIMEOUT (45 passos) e o caminho é analítico.
 */
export function evaluate(map: TileMap, m: Motion, t: number): Evaluated {
  const elapsed = Math.max(0, (t - m.t0) / 1000);
  if (m.kind === 'idle') return { p: m.p, moving: false, heading: { x: 0, y: 0 } };
  if (m.kind === 'key') {
    const span = Math.min(elapsed, KEY_TIMEOUT);
    const r = integrateKey(map, m.p, m.d, span);
    const moving = !r.stuck && elapsed < KEY_TIMEOUT;
    return { p: r.p, moving, heading: moving ? keyVector(m.d) : { x: 0, y: 0 } };
  }
  const w = walkPath(m.p, m.path, elapsed * AVATAR_SPEED);
  return { p: w.p, moving: !w.done, heading: w.heading };
}

/**
 * Caminho de clique a partir de uma posição contínua. Entre centros o A* não corta quinas. Da
 * posição atual, vai DIRETO ao primeiro centro se o trecho reto estiver livre (verificação exata,
 * `segmentClear`) — como no offline; senão passa antes pelo centro do próprio tile, que de uma
 * posição livre só cobre tiles que a caixa já cobria (sair em linha reta de uma posição encostada
 * na parede cortaria a quina). Antes da revisão da movimentação, sempre voltava ao centro: clicar
 * andando fazia o avatar recuar até meio tile antes de seguir.
 */
export function planPath(map: TileMap, from: Vec2, goal: Vec2): Vec2[] | null {
  const start = { x: Math.floor(from.x), y: Math.floor(from.y) };
  const path = findPathToNearest(map, start, goal);
  if (!path) return null;
  const c = tileCenter(start.x, start.y);
  const centered = Math.hypot(c.x - from.x, c.y - from.y) < 1e-6;
  if (path.length === 0) return [start]; // já no tile: centraliza (como antes)
  if (centered || segmentClear(map, from, tileCenter(path[0].x, path[0].y))) return path;
  return [start, ...path];
}

/** O segmento a→b (caixa do avatar) cruza algum tile bloqueado? Amostra a cada 0,1 tile. */
export function segmentBlocked(map: TileMap, a: Vec2, b: Vec2): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(len / SEGMENT_STEP));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    if (collides(map, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, AVATAR_RADIUS)) return true;
  }
  return false;
}

/**
 * Rota livre de a até b, verificada de forma EXATA (`segmentClear`): a reta, ou um "L" por eixo
 * (x→y ou y→x) com os dois trechos livres — o caso de quem contorna uma quina com alguns ms de
 * diferença. Devolve os vértices ([a, b] ou [a, quina, b]) ou null se nenhuma rota servir.
 * Nenhuma das rotas atravessa parede; a distância creditada continua sendo |b − a|.
 */
export function correctionRoute(map: TileMap, a: Vec2, b: Vec2): Vec2[] | null {
  if (collides(map, a.x, a.y, AVATAR_RADIUS) || collides(map, b.x, b.y, AVATAR_RADIUS)) return null;
  if (segmentClear(map, a, b)) return [a, b];
  for (const k of [{ x: b.x, y: a.y }, { x: a.x, y: b.y }]) {
    if (segmentClear(map, a, k) && segmentClear(map, k, b)) return [a, k, b];
  }
  return null;
}

/** `b` é alcançável a partir de `a` por uma rota de correção livre (reta ou L, exata)? */
export function reachable(map: TileMap, a: Vec2, b: Vec2): boolean {
  return correctionRoute(map, a, b) !== null;
}

/**
 * Quantiza `x` para o fio (grade de 1e-3) preservando a rota a partir de `from`: entre qv(x) e os
 * 4 vizinhos da grade (distância ≤ 1,42e-3), o primeiro livre e alcançável de `from`. Uma posição
 * quantizada perto de quina pode cair do outro lado dela; esta escolha nunca cai. Null se nenhum
 * candidato servir (ex.: o próprio `x` não alcançável). Determinística.
 */
export function settle(map: TileMap, from: Vec2, x: Vec2): Vec2 | null {
  const q = qv(x);
  const cands: Vec2[] = [q];
  for (const cx of [Math.floor(x.x * Q) / Q, Math.ceil(x.x * Q) / Q]) {
    for (const cy of [Math.floor(x.y * Q) / Q, Math.ceil(x.y * Q) / Q]) {
      if (!cands.some((c) => c.x === cx && c.y === cy)) cands.push({ x: cx, y: cy });
    }
  }
  const head = cands.shift()!;
  cands.sort((u, v) => Math.hypot(u.x - x.x, u.y - x.y) - Math.hypot(v.x - x.x, v.y - x.y));
  for (const c of [head, ...cands]) if (reachable(map, from, c)) return c;
  return null;
}

/** Quantização da posição autoritativa sem correção (parada, recusa, retomada): fica alcançável. */
export function settleAt(map: TileMap, p: Vec2): Vec2 {
  return settle(map, p, p) ?? qvFree(map, p);
}

/** Ponto da rota (polilinha de trechos por eixo ou reta) a distância EUCLIDIANA `b` de route[0]. */
function alongRoute(route: Vec2[], b: number): Vec2 {
  const a = route[0];
  if (route.length === 2) {
    const c = Math.hypot(route[1].x - a.x, route[1].y - a.y);
    const f = c > 0 ? Math.min(1, b / c) : 0;
    return { x: a.x + (route[1].x - a.x) * f, y: a.y + (route[1].y - a.y) * f };
  }
  // L: o 1º trecho sai de `a` por um eixo e o 2º é perpendicular — |p − a| cresce monotonamente.
  const [, k, e] = route;
  const l1 = Math.hypot(k.x - a.x, k.y - a.y);
  if (b <= l1) {
    const f = l1 > 0 ? b / l1 : 0;
    return { x: a.x + (k.x - a.x) * f, y: a.y + (k.y - a.y) * f };
  }
  const l2 = Math.hypot(e.x - k.x, e.y - k.y);
  const s = Math.min(l2, Math.sqrt(Math.max(0, b * b - l1 * l1)));
  const f = l2 > 0 ? s / l2 : 0;
  return { x: k.x + (e.x - k.x) * f, y: k.y + (e.y - k.y) * f };
}

// ---- crédito de correção ----

export interface Credit {
  /** Crédito disponível (tiles) no instante `at`. */
  value: number;
  /** ms */
  at: number;
}

export const newCredit = (at: number): Credit => ({ value: CREDIT_MAX, at });

export function creditAt(c: Credit, t: number): number {
  return Math.min(CREDIT_MAX, c.value + CREDIT_RATE * Math.max(0, (t - c.at) / 1000));
}

export type AnchorVerdict =
  | { kind: 'accept'; p: Vec2; correction: number; credit: Credit }
  | { kind: 'cut'; p: Vec2; correction: number; credit: Credit }
  | { kind: 'reject'; p: Vec2; reason: 'invalid' | 'blocked' | 'jump'; credit: Credit };

/**
 * Valida a âncora `p` do cliente no instante `t` (relógio do servidor), dada a posição
 * autoritativa `ps`. Só a correção ps→p consome crédito. Recusas não consomem nem deslocam.
 */
export function judgeAnchor(map: TileMap, ps: Vec2, p: Vec2, credit: Credit, t: number): AnchorVerdict {
  const avail = creditAt(credit, t);
  const keep: Credit = { value: avail, at: t };
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || collides(map, p.x, p.y, AVATAR_RADIUS)) return { kind: 'reject', p: ps, reason: 'invalid', credit: keep };
  const c = Math.hypot(p.x - ps.x, p.y - ps.y);
  if (c > JUMP_REJECT) return { kind: 'reject', p: ps, reason: 'jump', credit: keep };
  const route = c > 0 ? correctionRoute(map, ps, p) : [ps, p];
  if (!route) return { kind: 'reject', p: ps, reason: 'blocked', credit: keep };
  // a correção é medida até o ponto QUANTIZADO que será difundido, escolhido alcançável de ps
  // (pela mesma rota): o crédito nunca fica negativo e a posição difundida nunca cruza uma quina
  const pq = settle(map, ps, p);
  if (pq) {
    const cq = Math.hypot(pq.x - ps.x, pq.y - ps.y);
    if (cq <= avail) return { kind: 'accept', p: pq, correction: cq, credit: { value: avail - cq, at: t } };
  }
  // corte AO LONGO DA ROTA validada (reta ou L): na reta ps→p de uma âncora aceita em L, o ponto
  // cortado poderia estar dentro da quina ou do outro lado dela. Recua 3e-3 para que a
  // quantização (erro ≤ 1,42e-3) não exceda o crédito.
  const b = Math.max(0, Math.min(avail, c) - 0.003);
  const cut = settle(map, ps, alongRoute(route, b)) ?? settleAt(map, ps);
  const used = Math.min(avail, Math.hypot(cut.x - ps.x, cut.y - ps.y));
  return { kind: 'cut', p: cut, correction: used, credit: { value: avail - used, at: t } };
}
