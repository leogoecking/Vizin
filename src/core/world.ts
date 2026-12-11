// Estado e regras do mundo. Não conhece teclado, mouse nem PixiJS:
// recebe comandos (intenção de movimento / ir até um tile) e avança no tempo.

import { moveWithCollision, collides } from './collision';
import { directionFromVector, type Direction } from './direction';
import type { Vec2 } from './iso';
import { tileCenter } from './iso';
import type { TileMap } from './map';
import { findPathToNearest } from './pathfinding';
import { sortByDepth, type DepthBox } from './depth';
import type { Look } from '../avatar/types';

/** Estado VISUAL (só do cliente; o protocolo não o transporta). `sit` desde a P1.5b. */
export type AvatarState = 'idle' | 'walk' | 'sit';

/** Aparência do avatar (definida pelo catálogo em src/avatar; a lógica não a interpreta). */
export type AvatarLook = Look;

export interface Avatar {
  id: string;
  pos: Vec2; // grade contínua (posição dos pés)
  dir: Direction;
  state: AvatarState;
  /** Tempo na animação atual, em segundos. */
  animTime: number;
  /** Intenção contínua (teclado), vetor em grade já normalizado. */
  intent: Vec2;
  /** Caminho restante (tiles) para movimento por clique. */
  path: Vec2[];
  look: AvatarLook;
  /**
   * Movido por fora do mundo (multiplayer: predição própria ou avatar remoto). O mundo não o
   * desloca; quem o move escreve pos, dir e `moving`, e o mundo só cuida da animação.
   */
  external?: { moving: boolean };
  /** Avatar de outro jogador (P1.1, N1): criado, movido e removido só pela camada de rede. */
  remote?: boolean;
  /** Nickname exibido acima da cabeça (multiplayer); já passado por `displayName`. Sem nome, sem rótulo. */
  name?: string;
  /**
   * P1.3a: balão de chat acima do nickname. `until` no relógio de `performance.now()` (ms); o
   * renderizador não desenha depois disso. `id` muda a cada mensagem (o texto só é refeito então).
   */
  bubble?: { id: string; text: string; until: number };
  /**
   * P1.5a: sentado (estado `sit` desde a P1.5b). Desenhado pelo quadril sobre o assento (`hip`,
   * `height`), virado para `dir`; na profundidade fica logo depois do próprio móvel e antes da
   * frente dele (`depthOrder`). A posição de movimento não muda (o acesso, no multiplayer).
   */
  seat?: SeatPose;
}

/** Geometria de um assento para o mundo (centros em grade contínua). */
export interface SeatPose {
  id: string;
  /** Centro do tile do assento. */
  at: Vec2;
  /** Centro do tile de acesso (onde o avatar fica ao levantar). */
  access: Vec2;
  dir: Direction;
  /** P1.5b (só desenho): móvel dono do assento (para a ordem móvel → sentados → frente). */
  furniture?: string;
  /** P1.5b (só desenho): ponto do quadril na grade contínua; ausente = `at`. */
  hip?: Vec2;
  /** P1.5b (só desenho): altura da linha de contato do quadril, em px de mundo. */
  height?: number;
  /** P1.5b: colunas da pose (`sit` ou `sitLow`). */
  pose?: 'sit' | 'sitLow';
  /** P1.5b: a frente do móvel cobre este assento (padrão true). */
  occluded?: boolean;
}

/** Sufixo do id da frente de um móvel na ordem de desenho (P1.5b). */
export const FRONT_SUFFIX = '#front';

export const AVATAR_RADIUS = 0.25; // meia largura da caixa de colisão, em tiles
export const AVATAR_SPEED = 3.2; // tiles por segundo
const WAYPOINT_EPS = 0.02;

export class World {
  readonly avatars = new Map<string, Avatar>();

  constructor(readonly map: TileMap) {}

  spawnAvatar(id: string, tile: Vec2, look: AvatarLook, dir: Direction = 'SE'): Avatar {
    const pos = tileCenter(tile.x, tile.y);
    if (collides(this.map, pos.x, pos.y, AVATAR_RADIUS)) throw new Error(`Tile bloqueado para ${id}`);
    const a: Avatar = { id, pos, dir, state: 'idle', animTime: 0, intent: { x: 0, y: 0 }, path: [], look };
    this.avatars.set(id, a);
    return a;
  }

  // ---- avatares remotos (N1) ----
  // A simulação (intenção/caminho com atraso e mescla de correções) vive em src/net/remote.ts;
  // o mundo só guarda o estado desenhável e anima. Comandos locais (setIntent/moveTo) os recusam.

  /** Cria (ou devolve) o avatar remoto `id`. Sem checagem de colisão: a posição é do servidor. */
  upsertRemote(id: string, pos: Vec2, dir: Direction, look: AvatarLook): Avatar {
    const cur = this.avatars.get(id);
    if (cur) return cur;
    const a: Avatar = { id, pos: { ...pos }, dir, state: 'idle', animTime: 0, intent: { x: 0, y: 0 }, path: [], look, external: { moving: false }, remote: true };
    this.avatars.set(id, a);
    return a;
  }

  /** Estado desenhado de um remoto neste quadro. */
  setRemoteState(id: string, pos: Vec2, dir: Direction, moving: boolean): void {
    const a = this.get(id);
    a.pos = pos;
    a.dir = dir;
    a.external = { moving };
  }

  /** Aparência de um remoto mudou (já saneada). */
  setLook(id: string, look: AvatarLook): void {
    this.get(id).look = look;
  }

  /** Nickname exibido (local ou remoto); `displayName` aplicado por quem chama. */
  setName(id: string, name: string | undefined): void {
    this.get(id).name = name;
  }

  removeAvatar(id: string): boolean {
    return this.avatars.delete(id);
  }

  // ---- comandos ----

  /** Teclado: "o último comando vence". Intenção não nula cancela o caminho do clique. */
  setIntent(id: string, v: Vec2): void {
    const a = this.get(id);
    if (a.remote) return; // remoto: só a rede o move
    if ((v.x !== 0 || v.y !== 0) && a.seat && !a.external) this.setSeat(id, undefined); // andar levanta
    a.intent = { x: v.x, y: v.y };
    if (v.x !== 0 || v.y !== 0) a.path = [];
  }

  /** Clique: calcula caminho e descarta a intenção do teclado. Retorna o caminho (ou null). */
  moveTo(id: string, tile: Vec2): Vec2[] | null {
    const a = this.get(id);
    if (a.remote) return null; // remoto: só a rede o move
    if (a.seat && !a.external) {
      // sentado: só levanta se houver para onde ir (sem caminho, continua sentado)
      if (!findPathToNearest(this.map, { x: Math.floor(a.seat.access.x), y: Math.floor(a.seat.access.y) }, tile)) return null;
      this.setSeat(id, undefined);
    }
    const start = { x: Math.floor(a.pos.x), y: Math.floor(a.pos.y) };
    const path = findPathToNearest(this.map, start, tile);
    a.intent = { x: 0, y: 0 };
    a.path = path ?? [];
    // Se já estiver no tile final, mas fora do centro, ainda assim centraliza.
    if (path && path.length === 0) a.path = [start];
    return path;
  }

  // ---- assentos (P1.5a) ----

  /**
   * Sentado/em pé como estado de desenho. Avatar local offline: sentar leva ao assento e para;
   * levantar volta ao centro do acesso. Avatares movidos por fora (rede) recebem a pose a cada
   * quadro de quem os move (a posição de movimento continua no acesso).
   */
  setSeat(id: string, pose: SeatPose | undefined): void {
    const a = this.get(id);
    if (!pose) {
      if (a.seat && !a.external) a.pos = { ...a.seat.access };
      a.seat = undefined;
      return;
    }
    a.seat = pose;
    a.pos = { ...pose.at };
    a.dir = pose.dir;
    if (!a.external) { a.path = []; a.intent = { x: 0, y: 0 }; }
  }

  /** Vira o avatar parado para uma direção (ex.: o objeto com que vai interagir). */
  face(id: string, dir: Direction): void {
    this.get(id).dir = dir;
  }

  // ---- simulação ----

  update(dt: number): void {
    for (const a of this.avatars.values()) this.updateAvatar(a, dt);
  }

  private updateAvatar(a: Avatar, dt: number): void {
    if (a.external) {
      this.animate(a, a.seat ? 'sit' : a.external.moving ? 'walk' : 'idle', dt);
      return;
    }
    if (a.seat) { this.animate(a, 'sit', dt); return; }
    let move: Vec2 = { x: 0, y: 0 };
    const step = AVATAR_SPEED * dt;

    if (a.intent.x !== 0 || a.intent.y !== 0) {
      move = { x: a.intent.x * step, y: a.intent.y * step };
    } else if (a.path.length > 0) {
      move = this.followPath(a, step);
    }

    const moving = move.x !== 0 || move.y !== 0;
    let moved = false;
    if (moving) {
      const next = moveWithCollision(this.map, a.pos, move, AVATAR_RADIUS);
      moved = Math.abs(next.x - a.pos.x) + Math.abs(next.y - a.pos.y) > 1e-9;
      // Direção pela intenção, não pelo deslocamento final: ao deslizar
      // numa parede o avatar continua olhando para onde o jogador mandou.
      a.dir = directionFromVector(move.x, move.y, a.dir);
      a.pos = next;
      if (!moved && a.path.length > 0) a.path = []; // preso: desiste do caminho
    }

    this.animate(a, moved ? 'walk' : 'idle', dt);
  }

  private animate(a: Avatar, state: AvatarState, dt: number): void {
    if (state !== a.state) {
      a.state = state;
      a.animTime = 0;
    } else {
      a.animTime += dt;
    }
  }

  /** Desloca em direção aos waypoints, consumindo vários num mesmo frame se preciso. */
  private followPath(a: Avatar, step: number): Vec2 {
    let px = a.pos.x;
    let py = a.pos.y;
    let budget = step;
    while (budget > 0 && a.path.length > 0) {
      const t = tileCenter(a.path[0].x, a.path[0].y);
      const dx = t.x - px;
      const dy = t.y - py;
      const d = Math.hypot(dx, dy);
      if (d <= Math.max(budget, WAYPOINT_EPS)) {
        px = t.x;
        py = t.y;
        budget -= d;
        a.path.shift();
      } else {
        px += (dx / d) * budget;
        py += (dy / d) * budget;
        budget = 0;
      }
    }
    return { x: px - a.pos.x, y: py - a.pos.y };
  }

  // ---- consultas para o renderizador ----

  /**
   * Ids (avatares e objetos não-chão) do fundo para a frente. P1.5b: quem está sentado num móvel
   * do mapa sai da ordenação por caixas e entra logo depois do próprio móvel, do fundo para a
   * frente pelo quadril, seguido de `<móvel>#front` (a frente do móvel, que o cobre). Quem anda
   * atrás ou na frente do móvel fica atrás ou na frente do grupo inteiro.
   */
  depthOrder(): string[] {
    const boxes: DepthBox[] = [];
    const ids = new Set<string>();
    for (const o of this.map.objects) {
      if (o.floor) continue;
      boxes.push({ id: o.id, minX: o.x, minY: o.y, maxX: o.x + o.w, maxY: o.y + o.h });
      ids.add(o.id);
    }
    const groups = new Map<string, Avatar[]>();
    for (const a of this.avatars.values()) {
      const f = a.seat?.furniture;
      if (f && ids.has(f)) {
        let g = groups.get(f);
        if (!g) groups.set(f, (g = []));
        g.push(a);
        continue;
      }
      if (a.seat) {
        // assento sem móvel conhecido (geometria antiga): a aproximação da P1.5a pelo lado do acesso
        const k = 0.76;
        const c = { x: a.seat.at.x + (a.seat.access.x - a.seat.at.x) * k, y: a.seat.at.y + (a.seat.access.y - a.seat.at.y) * k };
        boxes.push({ id: a.id, minX: c.x - AVATAR_RADIUS, minY: c.y - AVATAR_RADIUS, maxX: c.x + AVATAR_RADIUS, maxY: c.y + AVATAR_RADIUS });
        continue;
      }
      boxes.push({
        id: a.id,
        minX: a.pos.x - AVATAR_RADIUS,
        minY: a.pos.y - AVATAR_RADIUS,
        maxX: a.pos.x + AVATAR_RADIUS,
        maxY: a.pos.y + AVATAR_RADIUS,
      });
    }
    const order = sortByDepth(boxes);
    if (!groups.size) return order;
    const out: string[] = [];
    const depth = (a: Avatar) => { const h = a.seat!.hip ?? a.seat!.at; return h.x + h.y; };
    for (const id of order) {
      out.push(id);
      const g = groups.get(id);
      if (!g) continue;
      g.sort((p, q) => depth(p) - depth(q) || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
      // cobertos pela frente, a frente e, por cima dela, quem senta com as pernas do lado da câmera
      const under = g.filter((a) => a.seat!.occluded !== false);
      for (const a of under) out.push(a.id);
      if (under.length) out.push(id + FRONT_SUFFIX);
      for (const a of g) if (a.seat!.occluded === false) out.push(a.id);
    }
    return out;
  }

  get(id: string): Avatar {
    const a = this.avatars.get(id);
    if (!a) throw new Error(`Avatar ${id} inexistente`);
    return a;
  }
}
