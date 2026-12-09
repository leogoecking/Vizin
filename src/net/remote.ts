// Avatares remotos (P1.0): desenhados no relógio do servidor com atraso fixo, avaliando a
// mesma função de movimento do servidor. Uma mudança de movimento que chega "atrasada" (o
// novo t0 já passou do instante desenhado) vira correção suavizada (≥ BLEND_MS, a no máximo
// BLEND_SPEED tiles/s além da caminhada), nunca salto.
import type { Vec2 } from '../core/iso';
import type { TileMap } from '../core/map';
import { evaluate, type Motion } from '../core/motion';
import type { Direction } from '../core/direction';
import { AVATAR_SPEED } from '../core/world';
import { BLEND_MS, blendMs } from './predict';
import { MAX_REPLAY_MS } from './protocol';

/** Atraso de interpolação (ms do servidor). */
export const INTERP_DELAY_MS = 100;
/** Correção acima disto é teletransporte (reconexão, recusa grande): aplica sem arrastar. */
const SNAP_TILES = 2;
/**
 * Movimento que começou antes do envio (entrada agrupada, `a` > 0, v2) e chega depois do instante
 * desenhado: a correção é limitada pela janela de reaplicação — numa inversão de direção, até
 * 2·v·MAX_REPLAY_MS (3,84 tiles). Não é teletransporte: é suavizada como as outras (medido: com o
 * limite de 2 tiles, a 1ª inversão rápida de cada jogador virava salto para quem observa).
 */
const RETRO_SNAP_TILES = 2 * AVATAR_SPEED * (MAX_REPLAY_MS / 1000) + 0.5;
/**
 * Atraso extra POR AVATAR para quem envia entradas agrupadas. Um trecho agrupado que já começou no
 * instante desenhado vira correção; desenhando esse avatar um pouco mais atrás, os próximos
 * chegam antes de começar e são reproduzidos exatamente. Sobe a EXTRA_UP (o remoto anda a 80%
 * por um instante) até cobrir o atraso visto; desce a EXTRA_DOWN depois de EXTRA_HOLD sem atraso.
 * Movimentos comuns (`a` = 0) não mexem nele: o jogo normal fica como antes.
 */
const EXTRA_UP = 0.2;
const EXTRA_DOWN = 0.02;
const EXTRA_HOLD = 8000;
const EXTRA_MARGIN = 30;

export class RemoteAvatar {
  private offset: Vec2 = { x: 0, y: 0 };
  private offsetAt = -Infinity;
  private offsetMs = BLEND_MS;
  readonly stats = { corrections: 0, sumCorrection: 0, maxCorrection: 0, snaps: 0, maxExtra: 0 };
  private extra = 0;
  private extraTarget = 0;
  private slewAt = -Infinity;
  private lateAt = -Infinity;

  constructor(private readonly map: TileMap, public m: Motion, public dir: Direction) {}

  /** Movimentos que começam no futuro do instante desenhado (eventos que chegam adiantados). */
  private readonly queue: Array<{ m: Motion; dir: Direction }> = [];

  /**
   * Nova motion (tempos no relógio do servidor); `renderT` = instante desenhado agora. `retro`: o
   * movimento começou antes do envio (entrada agrupada).
   */
  set(m: Motion, dir: Direction, renderT: number, retro = false): void {
    this.setBatch([{ m, dir }], renderT, retro);
  }

  /**
   * Trechos de uma mensagem agrupada, em ordem (o último é o estado final). Dos que já começaram no
   * instante desenhado deste avatar, só o último vale (UMA correção); os seguintes entram na fila e
   * são reproduzidos exatamente.
   */
  setBatch(segs: Array<{ m: Motion; dir: Direction }>, renderT: number, retro = false): void {
    // trechos intermediários implicam início retroativo mesmo com `a` = 0 no final (ex.: soltar a
    // tecla depois de mudanças que esperavam ficha: o parar sai na hora e leva as anteriores)
    retro ||= segs.length > 1;
    const rt = this.slew(renderT);
    const late = rt - segs[0].m.t0;
    if (retro && late > 1) {
      this.extraTarget = Math.min(MAX_REPLAY_MS, Math.max(this.extraTarget, this.extra + late + EXTRA_MARGIN));
      this.lateAt = renderT;
      this.stats.maxExtra = Math.max(this.stats.maxExtra, this.extraTarget);
    }
    let k = 0;
    for (let i = 0; i < segs.length; i++) if (segs[i].m.t0 <= rt) k = i;
    for (let i = k; i < segs.length; i++) {
      const { m, dir } = segs[i];
      if (m.t0 > rt) {
        // ordem de chegada = ordem do servidor; t0 não decresce
        this.queue.push({ m, dir });
        continue;
      }
      this.queue.length = 0; // um estado já vigente substitui o que estava na fila
      this.activate(m, dir, rt, retro ? RETRO_SNAP_TILES : SNAP_TILES);
    }
  }

  /** Estado imposto (snapshot): sem fila. */
  reset(m: Motion, dir: Direction, renderT: number): void {
    this.queue.length = 0;
    this.activate(m, dir, this.slew(renderT));
  }

  /** Atraso extra deste avatar (ms), além do atraso de interpolação da sessão. */
  get extraDelay(): number { return this.extra; }

  /** Avança o atraso extra até `renderT` e devolve o instante desenhado deste avatar. */
  private slew(renderT: number): number {
    const dt = renderT - this.slewAt;
    this.slewAt = renderT;
    if (dt > 0 && dt < 1000) {
      if (renderT - this.lateAt > EXTRA_HOLD) this.extraTarget = Math.max(0, this.extraTarget - EXTRA_DOWN * dt);
      const diff = this.extraTarget - this.extra;
      const step = (diff > 0 ? EXTRA_UP : EXTRA_DOWN) * dt;
      this.extra += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
    }
    return renderT - this.extra;
  }

  private activate(m: Motion, dir: Direction, at: number, snap = SNAP_TILES): void {
    const before = this.posNoQueue(at);
    this.m = m;
    this.dir = dir;
    const after = evaluate(this.map, m, at).p;
    const c = Math.hypot(before.x - after.x, before.y - after.y);
    if (c > 1e-4) {
      this.stats.corrections++;
      this.stats.sumCorrection += c;
      this.stats.maxCorrection = Math.max(this.stats.maxCorrection, c);
      if (c > snap) { this.offset = { x: 0, y: 0 }; this.stats.snaps++; }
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
    const rt = this.slew(renderT);
    this.drain(rt);
    return this.posNoQueue(rt);
  }

  // ---------- assento (P1.5a) ----------

  /**
   * Linha do tempo do assento, no relógio do servidor: cada trecho [from, until) desenha o avatar
   * sentado. O evento `seat` abre um trecho em `t0` (que pode estar no futuro do instante desenhado:
   * reserva, ou simplesmente o atraso de interpolação), e levantar/andar o fecha. Aplicar pelo
   * instante desenhado evita o teletransporte prematuro: o observador vê a caminhada terminar e só
   * então o avatar senta. Uma reserva cancelada antes de `from` vira trecho vazio (nunca senta).
   */
  private seats: Array<{ id: string; from: number; until: number; dir: Direction }> = [];

  setSeat(id: string | null, t: number, dir: Direction): void {
    for (const s of this.seats) if (s.until > t) s.until = Math.max(s.from, t);
    if (id !== null) this.seats.push({ id, from: t, until: Infinity, dir });
    this.seats = this.seats.filter((s) => s.until > s.from).slice(-8);
  }

  /** Estado imposto (snapshot, join): sentado desde `t0`, ou em pé. */
  resetSeat(seat: { id: string; t0: number } | null, dir: Direction = this.dir): void {
    this.seats = seat ? [{ id: seat.id, from: seat.t0, until: Infinity, dir }] : [];
  }

  /** Assento desenhado em `renderT` (o mesmo instante usado por `pos`), ou null. */
  seatAt(renderT: number): { id: string; dir: Direction } | null {
    const rt = renderT - this.extra;
    this.seats = this.seats.filter((s) => s.until > rt - 5000);
    const s = this.seats.find((x) => x.from <= rt && rt < x.until);
    return s ? { id: s.id, dir: s.dir } : null;
  }

  moving(renderT: number): boolean { const rt = this.slew(renderT); this.drain(rt); return evaluate(this.map, this.m, rt).moving; }
}
