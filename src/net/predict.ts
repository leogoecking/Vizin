// Predição do próprio avatar (P1.0). Puro: mesmo código no navegador, nos bots e na simulação.
//
// Linha do tempo: o cliente vive "adiantado" pela própria latência de ida. Ele aplica a ação
// no instante local ts do envio; o servidor aplica a mesma ação ao recebê-la, partindo da sua
// posição avaliada — que, com latência constante, é a mesma do cliente em ts. Por isso, ao
// receber o eco autoritativo do próprio movimento, o cliente adota a GEOMETRIA do servidor
// (ponto inicial, caminho, direção) mas mantém o SEU relógio (t0 = ts). Só o jitter aparece
// como correção, e ela é suavizada visualmente.
//
// Toda mensagem de movimento produz exatamente uma resposta em ordem (TCP): o `move` difundido
// do próprio avatar (aceito, cortado ou recusado) ou um `error`. A fila `pending` casa as duas.

import type { Vec2 } from '../core/iso';
import type { TileMap } from '../core/map';
import {
  ANCHOR_INTERVAL, evaluate, KEY_NONE, planPath, qvFree, type Evaluated, type Motion,
} from '../core/motion';
import type { ClientMsg, MotionWire } from './protocol';
import { motionFromWire } from './protocol';

/** Duração mínima da suavização de uma correção (ms). */
export const BLEND_MS = 120;
/**
 * Velocidade extra máxima da suavização (tiles/s). Correções maiores (pico de latência, corte)
 * levam mais que BLEND_MS para que caminhada + correção fique < 2× 3,2 tiles/s: nenhum quadro
 * vira "salto". 0,288 tile ainda cabe em 120 ms; 0,64 tile (pico de +200 ms) leva ~267 ms.
 */
export const BLEND_SPEED = 2.4;
/** Duração da suavização para uma correção de `c` tiles (ms). */
export const blendMs = (c: number): number => Math.max(BLEND_MS, (c / BLEND_SPEED) * 1000);

export class SelfPredictor {
  m: Motion;
  private readonly pending: number[] = [];
  private lastKeySend = -Infinity;
  /** Correção visual restante: desenha em pos + offset, decaindo até zero em blendMs(c). */
  private offset: Vec2 = { x: 0, y: 0 };
  private offsetAt = 0;
  private offsetMs = BLEND_MS;
  readonly stats = { corrections: 0, maxCorrection: 0, snaps: 0 };

  constructor(private readonly map: TileMap, p: Vec2, now: number) {
    this.m = { kind: 'idle', p, t0: now };
  }

  get d(): number { return this.m.kind === 'key' ? this.m.d : KEY_NONE; }
  get pendingCount(): number { return this.pending.length; }

  eval(now: number): Evaluated { return evaluate(this.map, this.m, now); }

  /** Mudança de teclado (inclusive soltar: d = KEY_NONE). */
  key(d: number, now: number): ClientMsg {
    const p = qvFree(this.map, this.eval(now).p);
    this.m = d === KEY_NONE ? { kind: 'idle', p, t0: now } : { kind: 'key', p, t0: now, d };
    this.pending.push(now);
    this.lastKeySend = now;
    return { t: 'move.key', d, p: [p.x, p.y] };
  }

  /** Uma reancoragem já é devida? (sem efeito colateral) */
  anchorReady(now: number): boolean {
    return this.m.kind === 'key' && now - this.lastKeySend >= ANCHOR_INTERVAL * 1000;
  }

  /** Reancoragem periódica enquanto o teclado está ativo (inclusive parado numa parede). */
  anchorDue(now: number): ClientMsg | null {
    if (this.m.kind !== 'key') return null;
    if (now - this.lastKeySend < ANCHOR_INTERVAL * 1000) return null;
    return this.key(this.m.d, now);
  }

  /** Clique: prediz o mesmo caminho que o servidor calculará; null se não houver caminho. */
  click(tile: Vec2, now: number): ClientMsg | null {
    const from = qvFree(this.map, this.eval(now).p);
    const path = planPath(this.map, from, tile);
    if (!path) return null;
    this.m = { kind: 'path', p: from, t0: now, path };
    this.pending.push(now);
    return { t: 'move.to', to: [tile.x, tile.y], p: [from.x, from.y] };
  }

  /** Eco autoritativo do próprio movimento. Devolve o tamanho da correção aplicada (tiles). */
  onSelfMove(w: MotionWire, now: number): number {
    const ts = this.pending.shift();
    if (ts === undefined) return this.adopt(motionFromWire(w), now); // movimento imposto (ex.: entrada)
    if (this.pending.length > 0) return 0; // já há ação local mais nova; o servidor a julgará
    const auth = motionFromWire(w);
    return this.adopt({ ...auth, t0: auth.kind === 'idle' ? now : ts }, now);
  }

  /** Mensagem de movimento recusada por erro (limite de taxa, sem caminho): só desenfileira. */
  onMoveError(): void { this.pending.shift(); }

  /** Estado imposto (welcome, snapshot, reconexão): adota sem relógio próprio. */
  reset(w: MotionWire, shift: number, now: number): void {
    this.pending.length = 0;
    const m = motionFromWire(w, shift);
    this.adopt(m.kind === 'idle' ? { ...m, t0: now } : m, now);
  }

  private adopt(next: Motion, now: number): number {
    const before = this.drawPos(now);
    this.m = next;
    const after = this.eval(now).p;
    const c = Math.hypot(before.x - after.x, before.y - after.y);
    if (c > 1e-4) {
      this.stats.corrections++;
      this.stats.maxCorrection = Math.max(this.stats.maxCorrection, c);
      if (c > 2) { this.offset = { x: 0, y: 0 }; this.stats.snaps++; } // salto grande: sem arrastar pela parede
      else { this.offset = { x: before.x - after.x, y: before.y - after.y }; this.offsetAt = now; this.offsetMs = blendMs(c); }
    }
    return c;
  }

  private currentOffset(now: number): Vec2 {
    const k = 1 - Math.min(1, (now - this.offsetAt) / this.offsetMs);
    return { x: this.offset.x * k, y: this.offset.y * k };
  }

  /** Posição para desenhar (com a correção suavizada). */
  drawPos(now: number): Vec2 {
    const p = this.eval(now).p;
    const o = this.currentOffset(now);
    return { x: p.x + o.x, y: p.y + o.y };
  }
}
