// Protocolo multiplayer v1 (P1.0, ADR-0005 rev. 1.1). Puro: tipos, validadores e
// codificação, compartilhados por cliente, servidor, bots e testes. Sem dependências.

import type { Vec2 } from '../core/iso';
import type { Motion } from '../core/motion';
import { q3 } from '../core/motion';
import { CHAT_WIRE_MAX } from './chat-text';

/**
 * v2 (revisão da movimentação): `move.key`/`move.to` podem trazer `a` (a entrada aconteceu `a` ms
 * antes do envio) e `h` (entradas anteriores ainda não enviadas). v1 não é aceito: um cliente v1
 * prediz cliques com o caminho antigo e seria corrigido a cada clique — recarregar resolve.
 */
export const PROTO = 3;
export const PROTO_MIN = 3;
export const PROTO_MAX = 3;
/**
 * v3 (P1.5a): assentos (`sit`/`stand` do cliente; evento de estado `seat`; `seat` no avatar).
 * v2 não é aceito: um cliente v2 não conhece o evento `seat` (veria um buraco de sequência a cada
 * pessoa que senta) nem desenharia ninguém sentado — recarregar resolve.
 */
/**
 * Agrupamento de comandos (v2). O cliente aplica toda entrada na hora e envia no ritmo do
 * controle de frequência; o que se acumulou vai numa só mensagem, cada entrada com seu instante
 * relativo e sua âncora, e o servidor as reaplica em ordem. Janela máxima de reaplicação (ms) e
 * máximo de entradas por mensagem (a principal + MAX_BATCH − 1 em `h`).
 */
export const MAX_REPLAY_MS = 600;
export const MAX_BATCH = 8;
/** Subprotocolo WebSocket negociado; o token de admissão vai como segundo item ("vz.<token>"). */
export const SUBPROTOCOL = 'vizin.v1';
export const TOKEN_PREFIX = 'vz.';
export const MAX_MESSAGE_BYTES = 2048;
export const PING = 'ping';
export const PONG = 'pong';

export const CLOSE = {
  bad_request: 4000,
  proto_unsupported: 4001,
  replaced: 4002,
  unauthorized: 4003,
  room_full: 4004,
  budget_closed: 4005,
  kicked: 4006,
  banned: 4007,
  rate_limited: 4008,
  nickname_taken: 4009,
} as const;
export type CloseName = keyof typeof CLOSE;

// ---- formato de fio ----

export type P2 = [number, number];
/** Movimento no fio: k = i(dle) | k(ey) | p(ath); t0 em ms do servidor. */
/**
 * `t0`: instante autoritativo (chegada no servidor) — só ele vale para a regra de movimento.
 * `ts`: instante de envio declarado pelo cliente (relógio do servidor), limitado pelo servidor a
 * [t0 − TS_WINDOW_MS, t0] e monotônico; usado SÓ para desenhar remotos sem o jitter de subida.
 * `a` (v2): o movimento começou `a` ms antes do envio (entrada agrupada). Só para a estimativa de
 * latência dos observadores (origem do envio = ts + a); não afeta a regra.
 */
export type MotionWire =
  | { k: 'i'; p: P2; t0: number; ts?: number; a?: number }
  | { k: 'k'; p: P2; t0: number; d: number; ts?: number; a?: number }
  | { k: 'p'; p: P2; t0: number; path: P2[]; ts?: number; a?: number };
export const TS_WINDOW_MS = 300;

/**
 * Assento ocupado (v3, P1.5a). `t0` = instante (relógio do servidor) em que a pessoa senta: o
 * próprio pedido, ou a chegada ao tile de acesso quando o pedido veio com o caminho ainda em curso
 * (reserva). Até `t0` o assento já é dela (ninguém mais senta), mas ela ainda está andando.
 */
export interface SeatWire { id: string; t0: number }

export interface AvatarWire {
  id: string;
  name: string;
  /** Aparência saneada pelo servidor (objeto vizin.avatar-look). */
  look: unknown;
  dir: 'NE' | 'NW' | 'SE' | 'SW';
  m: MotionWire;
  /** v3: assento ocupado ou reservado. Ausente = em pé. */
  seat?: SeatWire;
}

// Cliente → servidor
export type ClientMsg =
  | { t: 'hello'; proto: number; build: string; catalog: string; cs: string; look?: unknown; resume?: boolean }
  | { t: 'time'; c: number }
  | { t: 'resync' }
  | { t: 'move.to'; to: P2; /** posição de partida do cliente (validada como âncora) */ p?: P2; c?: number; a?: number; h?: HistEntry[] }
  | { t: 'move.key'; d: number; p: P2; c?: number; a?: number; h?: HistEntry[] }
  | { t: 'probe'; q: number }
  /**
   * P1.1: aparência nova (saneada no servidor com `sanitizeLook`). `q` = idempotência por `cs`
   * (ADR-0005): `q ≤ lastQ` é duplicada e só é confirmada de novo, sem efeito.
   */
  | { t: 'look'; look: unknown; q: number }
  /**
   * P1.3a: chat público da sala (efêmero, ADR-0005 rev. 1.4). Só o texto vem do cliente: autor,
   * nickname e horário são do servidor. `q` = idempotência por `cs` (não idempotente: exatamente
   * uma vez com o marco, no máximo uma vez sem ele).
   */
  | { t: 'chat'; text: string; q: number }
  /**
   * v3 (P1.5a): sentar no assento `seat` (id da sala, ex. "sofa-1#0"). Idempotente (define estado):
   * `q ≤ lastQ` só é confirmada de novo. A regra (assento livre, avatar no acesso) é do servidor.
   */
  | { t: 'sit'; seat: string; q: number }
  /** v3: levantar (ou desistir da reserva). Idempotente. Andar também levanta (implícito). */
  | { t: 'stand'; q: number };

/**
 * Entrada anterior ainda não enviada (v2), da mais antiga para a mais nova: [há quantos ms antes
 * do envio, x, y da âncora, código do teclado] ou [ms, x, y, tile x, tile y] (clique).
 */
export type HistEntry = [number, number, number, number] | [number, number, number, number, number];

// Servidor → cliente
export type ServerMsg =
  | {
    t: 'welcome'; you: string; ep: string; rs: number; now: number; lastQ: number | null;
    /**
     * P1.3a (aditivo, ADR-0005 rev. 1.5): com marco, as `q` de chat ACEITAS nesta `cs` (`qs`, até 16)
     * e desde qual `q` a lista é completa (`from`). `q ≤ lastQ` fora de `qs` e ≥ `from` foi recusada;
     * abaixo de `from`, indeterminada. Ausente = nada provado além de `lastQ`.
     */
    chat?: { qs: number[]; from: number };
    room: { id: string; version: number }; avatars: AvatarWire[]; cap: number;
  }
  | { t: 'time'; c: number; s: number }
  | { t: 'snapshot'; ep: string; rs: number; avatars: AvatarWire[] }
  | { t: 'join'; ep: string; rs: number; avatar: AvatarWire }
  | { t: 'leave'; ep: string; rs: number; id: string }
  /**
   * `h` (v2): trechos reaplicados antes de `m` na mesma mensagem agrupada, em ordem. O observador
   * reproduz os que ainda não começaram no instante que desenha (sem eles, o início de `m` não
   * coincide com a extrapolação do movimento anterior e vira correção — até salto).
   */
  | { t: 'move'; ep: string; rs: number; id: string; dir: AvatarWire['dir']; m: MotionWire; h?: MotionWire[] }
  | { t: 'move.reject'; m: MotionWire; dir: AvatarWire['dir']; cut: boolean; reason?: string }
  /**
   * v3 (P1.5a): assento de um avatar mudou (estado, sequenciado). `seat` = id ocupado/reservado ou
   * null (levantou, desistiu, ou a reserva foi cancelada); `t0` = quando vale (relógio do servidor:
   * o observador aplica quando o instante desenhado o alcança). `m`, quando presente, é o
   * movimento autoritativo depois do evento (parado no tile de acesso). Um `move` do avatar também
   * o tira do assento, a partir do início do movimento.
   */
  | { t: 'seat'; ep: string; rs: number; id: string; seat: string | null; t0: number; dir: AvatarWire['dir']; m?: MotionWire }
  /** P1.1: aparência de um avatar mudou (estado, sequenciado; já saneada). */
  | { t: 'look'; ep: string; rs: number; id: string; look: unknown }
  | { t: 'ack'; q: number }
  /** `wait` (P1.3a): espera mínima em ms antes de tentar de novo (modo lento). */
  | { t: 'error'; code: string; q?: number; /** tipo da mensagem que causou o erro */ re?: string; wait?: number }
  /** `until` (P1.3a): até quando o aviso vale, no relógio do servidor (ex.: modo lento). */
  | { t: 'notice'; code: string; text?: string; until?: number }
  /**
   * P1.3a: mensagem de chat (efêmera: sem `ep`/`rs`, sem reenvio). `id` único do evento
   * (deduplicação visual); `from`/`name`/`ts` definidos pelo servidor; `q` só no eco para o autor.
   */
  | { t: 'chat'; id: string; from: string; name: string; text: string; ts: number; q?: number };

export type StateMsg = Extract<ServerMsg, { t: 'join' | 'leave' | 'move' | 'look' | 'seat' }>;
export const isStateMsg = (m: ServerMsg): m is StateMsg => m.t === 'join' || m.t === 'leave' || m.t === 'move' || m.t === 'look' || m.t === 'seat';
/** Forma de um id de assento ("<móvel>#<índice>"); a existência é conferida pela sala. */
export const SEAT_ID = /^[A-Za-z0-9_.:-]{1,48}#[0-9]{1,2}$/;
/** Tamanho máximo do JSON de uma aparência (a do catálogo atual tem ~300 B). */
export const MAX_LOOK_JSON = 1200;
/** Forma de aparência aceita no fio (objeto, JSON ≤ MAX_LOOK_JSON). O conteúdo é saneado no servidor. */
export const lookFits = (look: unknown): boolean => isObj(look) && JSON.stringify(look).length <= MAX_LOOK_JSON;

// ---- conversão de movimento ----

const p2 = (v: Vec2): P2 => [q3(v.x), q3(v.y)];
const v2 = (p: P2): Vec2 => ({ x: p[0], y: p[1] });

export function motionToWire(m: Motion): MotionWire {
  if (m.kind === 'idle') return { k: 'i', p: p2(m.p), t0: Math.round(m.t0) };
  if (m.kind === 'key') return { k: 'k', p: p2(m.p), t0: Math.round(m.t0), d: m.d };
  return { k: 'p', p: p2(m.p), t0: Math.round(m.t0), path: m.path.map((t) => [t.x, t.y] as P2) };
}

/**
 * `shift` converte o t0 do relógio do servidor para o local (t0 − offset).
 * `render`: usa `ts` (origem de desenho dos remotos) no lugar de t0, quando houver.
 */
export function motionFromWire(w: MotionWire, shift = 0, render = false): Motion {
  const t0 = (render && w.ts !== undefined ? w.ts : w.t0) - shift;
  if (w.k === 'i') return { kind: 'idle', p: v2(w.p), t0 };
  if (w.k === 'k') return { kind: 'key', p: v2(w.p), t0, d: w.d };
  return { kind: 'path', p: v2(w.p), t0, path: w.path.map((t) => ({ x: t[0], y: t[1] })) };
}

// ---- validação (recusa campos desconhecidos, números não finitos e strings longas) ----

export type Parsed<T> = { ok: true; msg: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown, min = -1e15, max = 1e15): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const int = (v: unknown, min: number, max: number): v is number => fin(v, min, max) && Number.isInteger(v);
const str = (v: unknown, max: number, re?: RegExp): v is string => typeof v === 'string' && v.length <= max && v === v.normalize('NFC') && (!re || re.test(v));
const pt = (v: unknown, lim = 1000): v is P2 => Array.isArray(v) && v.length === 2 && fin(v[0], -lim, lim) && fin(v[1], -lim, lim);
const onlyKeys = (o: Record<string, unknown>, allowed: string[]): boolean => Object.keys(o).every((k) => allowed.includes(k));

const CS = /^[A-Za-z0-9_-]{8,32}$/;
const seatOk = (v: unknown): boolean => str(v, 64, SEAT_ID);
const DIRS = new Set(['NE', 'NW', 'SE', 'SW']);

const utf8 = new TextEncoder();
/** Tamanho em bytes UTF-8 (o limite é de bytes; cada caractere ocupa até 3 bytes neste cálculo). */
export const byteLength = (text: string): number => (text.length * 3 <= MAX_MESSAGE_BYTES ? text.length : utf8.encode(text).length);

/** `a` e `h` (v2): instantes inteiros em [0, MAX_REPLAY_MS], do mais antigo ao mais novo (não crescentes), ≥ a. */
function batchOk(o: Record<string, unknown>): boolean {
  const a = o.a ?? 0;
  if (!int(a, 0, MAX_REPLAY_MS)) return false;
  if (o.h === undefined) return true;
  if (!Array.isArray(o.h) || o.h.length < 1 || o.h.length > MAX_BATCH - 1) return false;
  let prev = MAX_REPLAY_MS;
  for (const e of o.h as unknown[]) {
    if (!Array.isArray(e) || (e.length !== 4 && e.length !== 5)) return false;
    if (!int(e[0], a, prev) || !fin(e[1], -1000, 1000) || !fin(e[2], -1000, 1000)) return false;
    if (e.length === 4 ? !int(e[3], 0, 8) : !int(e[3], -1, 1000) || !int(e[4], -1, 1000)) return false;
    prev = e[0];
  }
  return true;
}

export function parseClient(text: string): Parsed<ClientMsg> {
  if (text.length > MAX_MESSAGE_BYTES || byteLength(text) > MAX_MESSAGE_BYTES) return { ok: false, error: 'too_large' };
  let o: unknown;
  try { o = JSON.parse(text); } catch { return { ok: false, error: 'bad_json' }; }
  if (!isObj(o) || typeof o.t !== 'string') return { ok: false, error: 'bad_envelope' };
  const bad = (e = 'bad_fields'): Parsed<ClientMsg> => ({ ok: false, error: e });
  switch (o.t) {
    case 'hello':
      if (!onlyKeys(o, ['t', 'proto', 'build', 'catalog', 'cs', 'look', 'resume'])) return bad();
      if (!int(o.proto, 0, 1e6) || !str(o.build, 40) || !str(o.catalog, 40) || !str(o.cs, 32, CS)) return bad();
      if (o.resume !== undefined && typeof o.resume !== 'boolean') return bad();
      if (o.look !== undefined && !lookFits(o.look)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'time':
      if (!onlyKeys(o, ['t', 'c']) || !fin(o.c, 0, 1e14)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'resync':
      if (!onlyKeys(o, ['t'])) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'move.to':
      if (!onlyKeys(o, ['t', 'to', 'p', 'c', 'a', 'h']) || !batchOk(o) || (o.c !== undefined && !fin(o.c, 0, 1e14)) || (o.p !== undefined && !pt(o.p)) || !Array.isArray(o.to) || o.to.length !== 2 || !int(o.to[0], -1, 1000) || !int(o.to[1], -1, 1000)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'move.key':
      if (!onlyKeys(o, ['t', 'd', 'p', 'c', 'a', 'h']) || !batchOk(o) || (o.c !== undefined && !fin(o.c, 0, 1e14)) || !int(o.d, 0, 8) || !pt(o.p)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'probe':
      if (!onlyKeys(o, ['t', 'q']) || !int(o.q, 1, 2 ** 31)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'look':
      if (!onlyKeys(o, ['t', 'look', 'q']) || !int(o.q, 1, 2 ** 31) || !lookFits(o.look)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'chat':
      // forma só; limpeza, tamanho visível e conteúdo vazio são decididos pela sala (cleanChatText)
      if (!onlyKeys(o, ['t', 'text', 'q']) || !int(o.q, 1, 2 ** 31) || typeof o.text !== 'string' || o.text.length > CHAT_WIRE_MAX) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'sit':
      if (!onlyKeys(o, ['t', 'seat', 'q']) || !int(o.q, 1, 2 ** 31) || !seatOk(o.seat)) return bad();
      return { ok: true, msg: o as ClientMsg };
    case 'stand':
      if (!onlyKeys(o, ['t', 'q']) || !int(o.q, 1, 2 ** 31)) return bad();
      return { ok: true, msg: o as ClientMsg };
    default:
      return bad('unknown_type');
  }
}

function motionOk(m: unknown): m is MotionWire {
  if (!isObj(m) || !pt(m.p) || !fin(m.t0, 0, 1e14) || (m.ts !== undefined && !fin(m.ts, 0, 1e14)) || (m.a !== undefined && !int(m.a, 0, MAX_REPLAY_MS))) return false;
  if (m.k === 'i') return onlyKeys(m, ['k', 'p', 't0', 'ts', 'a']);
  if (m.k === 'k') return onlyKeys(m, ['k', 'p', 't0', 'd', 'ts', 'a']) && int(m.d, 0, 8);
  if (m.k === 'p') return onlyKeys(m, ['k', 'p', 't0', 'path', 'ts', 'a']) && Array.isArray(m.path) && m.path.length <= 4096 && m.path.every((t) => pt(t));
  return false;
}
function avatarOk(a: unknown): a is AvatarWire {
  return isObj(a) && str(a.id, 64) && str(a.name, 40) && isObj(a.look) && DIRS.has(a.dir as string) && motionOk(a.m)
    && (a.seat === undefined || (isObj(a.seat) && onlyKeys(a.seat, ['id', 't0']) && seatOk(a.seat.id) && fin(a.seat.t0, 0, 1e14)));
}

/** Validação do lado do cliente (defesa em profundidade e testes de contrato). */
export function parseServer(text: string): Parsed<ServerMsg> {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return { ok: false, error: 'bad_json' }; }
  if (!isObj(o) || typeof o.t !== 'string') return { ok: false, error: 'bad_envelope' };
  const ok = (cond: boolean): Parsed<ServerMsg> => (cond ? { ok: true, msg: o as ServerMsg } : { ok: false, error: `bad_${o.t}` });
  const seq = (): boolean => str(o.ep, 32) && int(o.rs, 0, 2 ** 53);
  switch (o.t) {
    case 'welcome': return ok(str(o.you, 64) && seq() && fin(o.now, 0, 1e14) && (o.lastQ === null || int(o.lastQ, 0, 2 ** 31)) && isObj(o.room) && Array.isArray(o.avatars) && o.avatars.every(avatarOk) && int(o.cap, 1, 1000)
      && (o.chat === undefined || (isObj(o.chat) && Array.isArray(o.chat.qs) && o.chat.qs.length <= 64 && o.chat.qs.every((q) => int(q, 1, 2 ** 31)) && int(o.chat.from, 1, 2 ** 31))));
    case 'time': return ok(fin(o.c, 0, 1e14) && fin(o.s, 0, 1e14));
    case 'snapshot': return ok(seq() && Array.isArray(o.avatars) && o.avatars.every(avatarOk));
    case 'join': return ok(seq() && avatarOk(o.avatar));
    case 'leave': return ok(seq() && str(o.id, 64));
    case 'move': return ok(seq() && str(o.id, 64) && DIRS.has(o.dir as string) && motionOk(o.m) && (o.h === undefined || (Array.isArray(o.h) && o.h.length >= 1 && o.h.length <= MAX_BATCH - 1 && o.h.every(motionOk))));
    case 'move.reject': return ok(motionOk(o.m) && DIRS.has(o.dir as string) && typeof o.cut === 'boolean');
    case 'seat': return ok(seq() && str(o.id, 64) && (o.seat === null || seatOk(o.seat)) && fin(o.t0, 0, 1e14) && DIRS.has(o.dir as string) && (o.m === undefined || motionOk(o.m)));
    case 'look': return ok(seq() && str(o.id, 64) && isObj(o.look) && JSON.stringify(o.look).length <= MAX_LOOK_JSON);
    case 'ack': return ok(int(o.q, 0, 2 ** 31));
    case 'error': return ok(str(o.code, 40) && (o.q === undefined || int(o.q, 0, 2 ** 31)) && (o.wait === undefined || int(o.wait, 0, 864e5)));
    case 'notice': return ok(str(o.code, 40) && (o.until === undefined || fin(o.until, 0, 1e14)));
    case 'chat': return ok(str(o.id, 40) && str(o.from, 64) && str(o.name, 40) && typeof o.text === 'string' && o.text.length <= CHAT_WIRE_MAX && fin(o.ts, 0, 1e14) && (o.q === undefined || int(o.q, 1, 2 ** 31)));
    default: return { ok: false, error: 'unknown_type' };
  }
}

export const encode = (m: ClientMsg | ServerMsg): string => JSON.stringify(m);

/** Hash curto (FNV-1a 32 bits) para versionar catálogos e salas no hello. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
