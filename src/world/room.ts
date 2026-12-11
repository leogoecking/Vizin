// Validação e resolução das salas declarativas (P0.4). Lógica pura: gera o TileMap
// usado por colisão/pathfinding/profundidade e a descrição visual que o renderizador
// desenha. Nada aqui conhece PixiJS ou o DOM.
import { TileMap, type WorldObject } from '../core/map';
import type { SeatPoseKind,
  Facing, FurnitureCatalog, FurnitureDef, InteractionKind, LightDef, Placement, Rect, RoomDef, RotationDef,
  Tile, WallSide, ZoneDef,
} from './types';

export const ROOM_SCHEMA = 'vizin.room/0.1';
export const FURNITURE_SCHEMA = 'vizin.furniture/0.1';
const ID_RE = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/;
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const MAX_SIZE = 64;

/** Espelhar na horizontal troca os eixos da grade: SE ↔ SW, NE ↔ NW. */
export const MIRROR: Record<Facing, Facing> = { SE: 'SW', SW: 'SE', NE: 'NW', NW: 'NE' };
/** Parede em que um item de parede fica, pela orientação (a frente aponta para dentro da sala). */
export const WALL_OF: Partial<Record<Facing, WallSide>> = { SW: 'N', SE: 'W' };

const swap = ([a, b]: [number, number]): [number, number] => [b, a];

/**
 * Orientação resolvida: segue `mirrorOf` e troca os eixos de footprint, assentos,
 * acessos e luzes. O sprite é o da orientação de origem, espelhado.
 */
export interface ResolvedRotation extends RotationDef {
  sprite: string;
  mirror: boolean;
}

export function resolveRotation(def: FurnitureDef, facing: Facing): ResolvedRotation | null {
  const r = def.rotations[facing];
  if (!r) return null;
  if (!r.mirrorOf) return r.sprite ? { ...r, sprite: r.sprite, mirror: false } : null;
  const src = def.rotations[r.mirrorOf];
  if (!src?.sprite || src.mirrorOf) return null;
  return {
    sprite: src.sprite,
    mirror: true,
    footprint: swap(src.footprint),
    anchor: src.anchor, // em pixels da imagem original; o renderizador espelha (mirrorAnchor)
    seats: src.seats?.map((s) => ({ ...s, at: swap(s.at), facing: MIRROR[s.facing], access: swap(s.access), ...(s.hip ? { hip: swap(s.hip) } : {}) })),
    ...(src.front ? { front: true } : {}),
    interactions: src.interactions?.map((i) => ({ ...i, access: swap(i.access) })),
    lights: src.lights?.map((l) => ({ ...l, at: swap(l.at) })),
  };
}

/** Âncora numa imagem espelhada de largura `width` (âncora em coordenada de borda de pixel). */
export const mirrorAnchor = (anchor: [number, number], width: number): [number, number] => [width - anchor[0], anchor[1]];

// ---------------------------------------------------------------- catálogo

export function validateCatalog(c: FurnitureCatalog): string[] {
  const errs: string[] = [];
  if (c.schema !== FURNITURE_SCHEMA) errs.push(`catálogo: esquema ${c.schema} (esperado ${FURNITURE_SCHEMA})`);
  const ids = new Set<string>();
  const unique = (kind: string, id: string) => {
    if (!ID_RE.test(id)) errs.push(`${kind} ${id}: id fora do padrão (minúsculas, números, '-' e '.')`);
    if (ids.has(`${kind}:${id}`)) errs.push(`${kind} ${id}: id duplicado`);
    ids.add(`${kind}:${id}`);
  };
  for (const m of c.floors) {
    unique('piso', m.id);
    if (!(m.variants >= 1)) errs.push(`piso ${m.id}: variants deve ser ≥ 1`);
  }
  for (const p of c.walls) unique('parede', p.id);
  for (const f of c.furniture) {
    unique('móvel', f.id);
    const facings = Object.keys(f.rotations) as Facing[];
    if (!facings.length) errs.push(`móvel ${f.id}: sem orientações`);
    for (const facing of facings) {
      const raw = f.rotations[facing]!;
      const r = resolveRotation(f, facing);
      if (!r) { errs.push(`móvel ${f.id} ${facing}: sprite ausente ou espelho de orientação inexistente/espelhada`); continue; }
      if (raw.mirrorOf && raw.mirrorOf !== MIRROR[facing]) errs.push(`móvel ${f.id} ${facing}: espelho deve vir de ${MIRROR[facing]}`);
      if (!raw.mirrorOf && !raw.anchor) errs.push(`móvel ${f.id} ${facing}: âncora ausente`);
      const [w, h] = r.footprint;
      if (raw.mirrorOf) {
        const src = f.rotations[raw.mirrorOf]!;
        if (raw.footprint[0] !== src.footprint[1] || raw.footprint[1] !== src.footprint[0]) errs.push(`móvel ${f.id} ${facing}: footprint espelhado deve trocar w/h de ${raw.mirrorOf}`);
      }
      if (f.layer === 'wall') {
        const side = WALL_OF[facing];
        if (!side) errs.push(`móvel ${f.id} ${facing}: item de parede só olha para SW (parede N) ou SE (parede W)`);
        else if ((side === 'N' ? h : w) !== 0) errs.push(`móvel ${f.id} ${facing}: item de parede tem profundidade 0 no eixo da parede`);
        if (f.blocking) errs.push(`móvel ${f.id}: item de parede não bloqueia`);
      } else if (!(Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1)) {
        errs.push(`móvel ${f.id} ${facing}: footprint ${w}×${h} inválido`);
      }
      const inside = (t: Tile) => t[0] >= 0 && t[1] >= 0 && t[0] < w && t[1] < h;
      const adjacent = (t: Tile) => !inside(t) && t[0] >= -1 && t[1] >= -1 && t[0] <= w && t[1] <= h;
      for (const s of r.seats ?? []) {
        if (!inside(s.at)) errs.push(`móvel ${f.id} ${facing}: assento ${s.at} fora do footprint`);
        if (!adjacent(s.access)) errs.push(`móvel ${f.id} ${facing}: acesso do assento ${s.access} deve ser vizinho ao footprint`);
        // P1.5b: geometria visual declarativa (o quadril dentro do tile; a altura dentro do móvel)
        if (!(Number.isInteger(s.height) && s.height! >= 4 && s.height! <= f.height)) errs.push(`móvel ${f.id} ${facing}: assento ${s.at} sem altura visual inteira entre 4 e ${f.height} px`);
        if (s.hip && !s.hip.every((v) => v > 0 && v < 1)) errs.push(`móvel ${f.id} ${facing}: quadril do assento ${s.at} fora do tile`);
        if (s.pose !== undefined && s.pose !== 'sit' && s.pose !== 'sitLow') errs.push(`móvel ${f.id} ${facing}: pose ${String(s.pose)} desconhecida`);
        if (s.occluded !== undefined && typeof s.occluded !== 'boolean') errs.push(`móvel ${f.id} ${facing}: occluded do assento ${s.at} não é booleano`);
      }
      for (const i of r.interactions ?? []) {
        if (!f.layer.startsWith('wall') && !adjacent(i.access)) errs.push(`móvel ${f.id} ${facing}: acesso de ${i.id} ${i.access} deve ser vizinho ao footprint`);
      }
      for (const l of r.lights ?? []) errs.push(...lightErrors(`móvel ${f.id} ${facing}`, l));
    }
  }
  return errs;
}

function lightErrors(where: string, l: LightDef): string[] {
  const e: string[] = [];
  if (!['small', 'mid', 'big'].includes(l.radius)) e.push(`${where}: raio de luz ${l.radius} inválido`);
  if (!HEX_RE.test(l.color)) e.push(`${where}: cor de luz ${l.color} inválida`);
  if (!(l.intensity > 0 && l.intensity <= 1.5)) e.push(`${where}: intensidade ${l.intensity} fora de (0, 1.5]`);
  if (l.cycle && (!l.cycle.colors.length || l.cycle.colors.some((c) => !HEX_RE.test(c)) || !(l.cycle.period > 0))) e.push(`${where}: ciclo de cor inválido`);
  return e;
}

// ---------------------------------------------------------------- sala resolvida

export interface PlacedFurniture {
  id: string;
  def: FurnitureDef;
  facing: Facing;
  rot: ResolvedRotation;
  /** Footprint absoluto na grade (itens de parede: w ou h = 0). */
  x: number;
  y: number;
  w: number;
  h: number;
  wall?: WallSide;
}

export interface ResolvedSeat {
  id: string;
  furniture: string;
  tile: Tile;
  facing: Facing;
  access: Tile;
  /** P1.5b (só desenho): altura da linha de contato do quadril, em px de mundo. */
  height: number;
  /** P1.5b (só desenho): ponto do quadril na grade contínua (dentro do tile do assento). */
  hip: [number, number];
  pose: SeatPoseKind;
  /** P1.5b: a frente do móvel cobre quem senta aqui. */
  occluded: boolean;
}

export interface ResolvedInteraction {
  id: string;
  furniture: string;
  kind: InteractionKind;
  label: string;
  access: Tile;
}

export interface ResolvedLight {
  id: string;
  /** Posição na grade contínua e altura (px de mundo). */
  x: number;
  y: number;
  z: number;
  radius: LightDef['radius'];
  color: number;
  intensity: number;
  flicker: number;
  cycle?: { colors: number[]; period: number };
}

export interface WallPanelPlacement {
  side: WallSide;
  /** Índice do tile ao longo da parede (x para N, y para W). */
  index: number;
  panel: string;
}

export interface RoomScene {
  def: RoomDef;
  catalog: FurnitureCatalog;
  map: TileMap;
  /** Material de piso por tile (y * w + x). */
  floor: string[];
  wallPanels: WallPanelPlacement[];
  furniture: PlacedFurniture[];
  seats: ResolvedSeat[];
  interactions: ResolvedInteraction[];
  lights: ResolvedLight[];
  zoneAt(x: number, y: number): ZoneDef | null;
  spawn(id?: string): { tile: Tile; facing: Facing };
}

const hexNum = (h: string) => parseInt(h.slice(1), 16);
const inRect = (x: number, y: number, [rx, ry, rw, rh]: Rect) => x >= rx && y >= ry && x < rx + rw && y < ry + rh;

/** Coloca um item: footprint absoluto e orientação resolvida (sem checar colisões). */
function place(p: Placement, c: FurnitureCatalog): PlacedFurniture | string {
  const def = c.furniture.find((f) => f.id === p.item);
  if (!def) return `móvel ${p.id}: item ${p.item} não existe no catálogo`;
  const rot = resolveRotation(def, p.facing);
  if (!rot) return `móvel ${p.id}: ${p.item} não tem orientação ${p.facing}`;
  const [w, h] = rot.footprint;
  if (def.layer === 'wall') {
    const side = WALL_OF[p.facing];
    if (!side || (p.wall && p.wall !== side)) return `móvel ${p.id}: ${p.item} olhando para ${p.facing} não cabe na parede ${p.wall ?? '?'}`;
    return { id: p.id, def, facing: p.facing, rot, x: side === 'N' ? p.at[0] : 0, y: side === 'N' ? 0 : p.at[1], w, h, wall: side };
  }
  return { id: p.id, def, facing: p.facing, rot, x: p.at[0], y: p.at[1], w, h };
}

/** Lista de problemas da sala (vazia = válida). */
export function validateRoom(room: RoomDef, c: FurnitureCatalog): string[] {
  const errs: string[] = [];
  if (room.schema !== ROOM_SCHEMA) errs.push(`sala: esquema ${room.schema} (esperado ${ROOM_SCHEMA})`);
  if (!ID_RE.test(room.id)) errs.push(`sala: id ${room.id} fora do padrão`);
  if (!Number.isInteger(room.version) || room.version < 1) errs.push('sala: version deve ser inteiro ≥ 1');
  const { w: W, h: H } = room.size;
  if (!(Number.isInteger(W) && Number.isInteger(H) && W >= 4 && H >= 4 && W <= MAX_SIZE && H <= MAX_SIZE)) {
    return [...errs, `sala: tamanho ${W}×${H} fora de 4..${MAX_SIZE}`];
  }
  const rectOk = (r: Rect) => r.length === 4 && r.every(Number.isInteger) && r[2] > 0 && r[3] > 0 && r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= W && r[1] + r[3] <= H;
  if (room.ambient && !HEX_RE.test(room.ambient)) errs.push(`sala: ambient ${room.ambient} inválido`);

  // pisos: todo tile coberto por um material existente
  const covered = new Uint8Array(W * H);
  for (const f of room.floors) {
    if (!c.floors.some((m) => m.id === f.material)) errs.push(`piso: material ${f.material} não existe`);
    if (!rectOk(f.rect)) { errs.push(`piso ${f.material}: retângulo ${f.rect} fora da sala`); continue; }
    for (let y = f.rect[1]; y < f.rect[1] + f.rect[3]; y++) for (let x = f.rect[0]; x < f.rect[0] + f.rect[2]; x++) covered[y * W + x] = 1;
  }
  const bare = covered.reduce((n, v) => n + (v ? 0 : 1), 0);
  if (bare) errs.push(`piso: ${bare} tile(s) sem material`);

  // paredes de fundo: cada tile das paredes N (x) e W (y) com exatamente um painel
  for (const side of ['N', 'W'] as WallSide[]) {
    const len = side === 'N' ? W : H;
    const count = new Uint8Array(len);
    for (const run of room.walls.filter((r) => r.side === side)) {
      if (!c.walls.some((p) => p.id === run.panel)) errs.push(`parede ${side}: painel ${run.panel} não existe`);
      if (!(Number.isInteger(run.from) && run.length >= 1 && run.from >= 0 && run.from + run.length <= len)) { errs.push(`parede ${side}: trecho ${run.from}+${run.length} fora da parede`); continue; }
      for (let i = run.from; i < run.from + run.length; i++) count[i]++;
    }
    const missing = [...count].map((n, i) => (n === 0 ? i : -1)).filter((i) => i >= 0);
    const doubled = [...count].map((n, i) => (n > 1 ? i : -1)).filter((i) => i >= 0);
    if (missing.length) errs.push(`parede ${side}: tiles sem painel: ${missing.join(', ')}`);
    if (doubled.length) errs.push(`parede ${side}: tiles com dois painéis: ${doubled.join(', ')}`);
  }
  const panelAt = (side: WallSide, i: number) => {
    const run = room.walls.find((r) => r.side === side && i >= r.from && i < r.from + r.length);
    return run ? c.walls.find((p) => p.id === run.panel) : undefined;
  };

  // móveis
  const ids = new Set<string>();
  const owner = new Array<string | null>(W * H).fill(null);
  const placed: PlacedFurniture[] = [];
  for (const p of room.furniture) {
    if (ids.has(p.id)) errs.push(`móvel ${p.id}: id duplicado`);
    ids.add(p.id);
    const r = place(p, c);
    if (typeof r === 'string') { errs.push(r); continue; }
    placed.push(r);
    if (r.wall) {
      const len = r.wall === 'N' ? W : H;
      const from = r.wall === 'N' ? r.x : r.y;
      const span = r.wall === 'N' ? r.w : r.h;
      if (from < 0 || from + span > len) { errs.push(`móvel ${p.id}: fora da parede ${r.wall}`); continue; }
      for (let i = from; i < from + span; i++) {
        const panel = panelAt(r.wall, i);
        if (panel && (panel.emissive || panel.low)) errs.push(`móvel ${p.id}: sobre o painel ${panel.id} (janela/porta/guarda-corpo) no tile ${i}`);
      }
      continue;
    }
    if (r.x < 0 || r.y < 0 || r.x + r.w > W || r.y + r.h > H) { errs.push(`móvel ${p.id}: fora da sala`); continue; }
    if (!r.def.blocking) continue;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const o = owner[y * W + x];
      if (o) errs.push(`móvel ${p.id}: sobrepõe ${o} no tile ${x},${y}`);
      owner[y * W + x] = p.id;
    }
  }

  // spawns
  const walkable = (t: Tile) => t[0] >= 0 && t[1] >= 0 && t[0] < W && t[1] < H && owner[t[1] * W + t[0]] === null;
  if (!room.spawns.length) errs.push('spawn: nenhum ponto de chegada');
  if (room.spawns.filter((s) => s.default).length !== 1) errs.push('spawn: exatamente um ponto de chegada deve ser default');
  for (const s of room.spawns) if (!walkable(s.tile)) errs.push(`spawn ${s.id}: tile ${s.tile} bloqueado ou fora da sala`);

  // alcance a partir do spawn padrão (BFS em 4 vizinhos, como o A*)
  const start = room.spawns.find((s) => s.default)?.tile;
  const reach = new Uint8Array(W * H);
  if (start && walkable(start)) {
    const q: Tile[] = [start];
    reach[start[1] * W + start[0]] = 1;
    while (q.length) {
      const [x, y] = q.shift()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n: Tile = [x + dx, y + dy];
        if (walkable(n) && !reach[n[1] * W + n[0]]) { reach[n[1] * W + n[0]] = 1; q.push(n); }
      }
    }
    const isolated: string[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (walkable([x, y]) && !reach[y * W + x]) isolated.push(`${x},${y}`);
    if (isolated.length) errs.push(`circulação: tiles andáveis inalcançáveis a partir da chegada: ${isolated.slice(0, 8).join(' ')}${isolated.length > 8 ? '…' : ''}`);
  }
  const reachable = (t: Tile) => walkable(t) && reach[t[1] * W + t[0]] === 1;

  // assentos e interações: acesso andável e alcançável
  for (const f of placed) {
    for (const s of f.rot.seats ?? []) {
      const acc: Tile = [f.x + s.access[0], f.y + s.access[1]];
      if (!reachable(acc)) errs.push(`móvel ${f.id}: acesso do assento ${acc} bloqueado ou inalcançável`);
    }
    for (const i of f.rot.interactions ?? []) {
      const acc: Tile = [f.x + i.access[0], f.y + i.access[1]];
      if (!reachable(acc)) errs.push(`móvel ${f.id}: acesso de "${i.label}" ${acc} bloqueado ou inalcançável`);
    }
  }

  // zonas, luzes e conexões
  const zoneIds = new Set<string>();
  for (const z of room.zones) {
    if (zoneIds.has(z.id)) errs.push(`zona ${z.id}: id duplicado`);
    zoneIds.add(z.id);
    if (!z.rects.length) errs.push(`zona ${z.id}: sem área`);
    for (const r of z.rects) if (!rectOk(r)) errs.push(`zona ${z.id}: retângulo ${r} fora da sala`);
    const anyReach = z.rects.some((r) => { for (let y = r[1]; y < r[1] + r[3]; y++) for (let x = r[0]; x < r[0] + r[2]; x++) if (reachable([x, y])) return true; return false; });
    if (!anyReach) errs.push(`zona ${z.id}: nenhum tile alcançável`);
  }
  const lightIds = new Set<string>();
  for (const l of room.lights) {
    if (lightIds.has(l.id)) errs.push(`luz ${l.id}: id duplicado`);
    lightIds.add(l.id);
    errs.push(...lightErrors(`luz ${l.id}`, l));
    if (l.at[0] < -1 || l.at[1] < -1 || l.at[0] > W + 1 || l.at[1] > H + 1) errs.push(`luz ${l.id}: posição ${l.at} longe da sala`);
  }
  for (const k of room.connections) {
    if (!reachable(k.tile)) errs.push(`conexão ${k.id}: tile ${k.tile} bloqueado ou inalcançável`);
    if (k.to !== null && !ID_RE.test(k.to)) errs.push(`conexão ${k.id}: destino ${k.to} inválido`);
  }
  return errs;
}

/** Valida e resolve a sala. Lança um erro com todos os problemas se for inválida. */
export function buildRoom(room: RoomDef, c: FurnitureCatalog): RoomScene {
  const errs = [...validateCatalog(c), ...validateRoom(room, c)];
  if (errs.length) throw new Error(`Sala ${room.id} inválida:\n- ${errs.join('\n- ')}`);
  const { w: W, h: H } = room.size;

  const floor = new Array<string>(W * H);
  for (const f of room.floors) for (let y = f.rect[1]; y < f.rect[1] + f.rect[3]; y++) for (let x = f.rect[0]; x < f.rect[0] + f.rect[2]; x++) floor[y * W + x] = f.material;

  const wallPanels: WallPanelPlacement[] = [];
  for (const run of room.walls) for (let i = run.from; i < run.from + run.length; i++) wallPanels.push({ side: run.side, index: i, panel: run.panel });
  wallPanels.sort((a, b) => (a.side === b.side ? a.index - b.index : a.side < b.side ? -1 : 1));

  const furniture = room.furniture.map((p) => place(p, c) as PlacedFurniture);
  const objects: WorldObject[] = furniture.filter((f) => !f.wall).map((f) => ({
    id: f.id, kind: f.def.id, x: f.x, y: f.y, w: f.w, h: f.h, blocking: f.def.blocking,
    ...(f.def.layer === 'floor' ? { floor: true } : {}),
  }));
  const map = new TileMap(W, H, objects);

  const seats: ResolvedSeat[] = [];
  const interactions: ResolvedInteraction[] = [];
  const lights: ResolvedLight[] = [];
  const light = (id: string, l: LightDef, ox: number, oy: number): ResolvedLight => ({
    id, x: ox + l.at[0], y: oy + l.at[1], z: l.z, radius: l.radius, color: hexNum(l.color), intensity: l.intensity,
    flicker: l.flicker ?? 0, ...(l.cycle ? { cycle: { colors: l.cycle.colors.map(hexNum), period: l.cycle.period } } : {}),
  });
  for (const f of furniture) {
    (f.rot.seats ?? []).forEach((s, i) => seats.push({
      id: `${f.id}#${i}`, furniture: f.id, tile: [f.x + s.at[0], f.y + s.at[1]], facing: s.facing, access: [f.x + s.access[0], f.y + s.access[1]],
      height: s.height ?? 0, hip: [f.x + s.at[0] + (s.hip?.[0] ?? 0.5), f.y + s.at[1] + (s.hip?.[1] ?? 0.5)], pose: s.pose ?? 'sit', occluded: s.occluded !== false,
    }));
    for (const it of f.rot.interactions ?? []) interactions.push({ id: `${f.id}:${it.id}`, furniture: f.id, kind: it.kind, label: it.label, access: [f.x + it.access[0], f.y + it.access[1]] });
    (f.rot.lights ?? []).forEach((l, i) => lights.push(light(`${f.id}~${i}`, l, f.x, f.y)));
  }
  for (const l of room.lights) lights.push(light(l.id, l, 0, 0));

  return {
    def: room, catalog: c, map, floor, wallPanels, furniture, seats, interactions, lights,
    zoneAt: (x, y) => room.zones.find((z) => z.rects.some((r) => inRect(Math.floor(x), Math.floor(y), r))) ?? null,
    spawn: (id) => {
      const s = room.spawns.find((sp) => (id ? sp.id === id : sp.default)) ?? room.spawns.find((sp) => sp.default)!;
      return { tile: s.tile, facing: s.facing };
    },
  };
}

/** Interação cujo móvel ocupa o tile (ou cujo acesso é o tile), para clique/hover. */
export function interactionAt(scene: RoomScene, tile: Tile): { furniture: PlacedFurniture; interactions: ResolvedInteraction[] } | null {
  const [x, y] = tile;
  for (const f of scene.furniture) {
    if (f.wall) continue;
    if (x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h) {
      const list = scene.interactions.filter((i) => i.furniture === f.id);
      if (list.length) return { furniture: f, interactions: list };
    }
  }
  return null;
}
