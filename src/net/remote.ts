// Avatares remotos (P1.0): desenhados no relógio do servidor com atraso fixo, avaliando a
// mesma função de movimento do servidor. Uma mudança de movimento que chega "atrasada" (o
// novo t0 já passou do instante desenhado) vira correção suavizada (≥ BLEND_MS, a no máximo
// BLEND_SPEED tiles/s além da caminhada), nunca salto.
import type { Vec2 } from '../core/iso';
import type { TileMap } from '../core/map';
import { evaluate, type Motion } from '../core/motion';
import type { Direction } from '../core/direction';
import { BLEND_MS, blendMs } from './predict';

/** Atraso de interpolação (ms do servidor). */
export const INTERP_DELAY_MS = 100;
/** Correção acima disto é teletransporte (reconexão, recusa grande): aplica sem arrastar. */
const SNAP_TILES = 2;

export class RemoteAvatar {
  private offset: Vec2 = { x: 0, y: 0 };
  private offsetAt = -Infinity;
  private offsetMs = BLEND_MS;
  readonly stats = { corrections: 0, sumCorrection: 0, maxCorrection: 0, snaps: 0 };

  constructor(private readonly map: TileMap, public m: Motion, public dir: Direction) {}

  /** Movimentos que começam no futuro do instante desenhado (eventos que chegam adiantados). */
  private readonly queue: Array<{ m: Motion; dir: Direction }> = [];

  /** Nova motion (tempos no relógio do servidor); `renderT` = instante desenhado agora. */
  set(m: Motion, dir: Direction, renderT: number): void {
    if (m.t0 > renderT) {
      // ordem de chegada = ordem do servidor; t0 não decresce
      this.queue.push({ m, dir });
      return;
    }
    this.queue.length = 0; // um estado já vigente substitui o que estava na fila
    this.activate(m, dir, renderT);
  }

  /** Estado imposto (snapshot): sem fila. */
  reset(m: Motion, dir: Direction, renderT: number): void {
    this.queue.length = 0;
    this.activate(m, dir, renderT);
  }

  private activate(m: Motion, dir: Direction, at: number): void {
    const before = this.posNoQueue(at);
    this.m = m;
    this.dir = dir;
    const after = evaluate(this.map, m, at).p;
    const c = Math.hypot(before.x - after.x, before.y - after.y);
    if (c > 1e-4) {
      this.stats.corrections++;
      this.stats.sumCorrection += c;
      this.stats.maxCorrection = Math.max(this.stats.maxCorrection, c);
      if (c > SNAP_TILES) { this.offset = { x: 0, y: 0 }; this.stats.snaps++; }
      else { this.offset = { x: before.x - after.x, y: before.y - after.y }; this.offsetAt = at; this.offsetMs = blendMs(c); }
    }
  }

  private drain(renderT: number): void {
    while (this.queue.length && this.queue[0].m.t0 <= renderT) {
      const { m, dir } = this.queue.shift()!;
      this.activate(m, dir, m.t0); // a troca acontece no instante exato do servidor
    }
  }

  private posNoQueue(renderT: number): Vec2 {
    const p = evaluate(this.map, this.m, renderT).p;
    const k = 1 - Math.min(1, Math.max(0, renderT - this.offsetAt) / this.offsetMs);
    return { x: p.x + this.offset.x * k, y: p.y + this.offset.y * k };
  }

  pos(renderT: number): Vec2 {
    this.drain(renderT);
    return this.posNoQueue(renderT);
  }

  moving(renderT: number): boolean { this.drain(renderT); return evaluate(this.map, this.m, renderT).moving; }
}
