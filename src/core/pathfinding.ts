import type { TileMap } from './map';
import type { Vec2 } from './iso';

const SQRT2 = Math.SQRT2;
const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy);
}

/** Heap binário mínimo de índices de tile, ordenado por f. */
class MinHeap {
  private items: number[] = [];
  constructor(private readonly f: Float64Array) {}
  get size(): number {
    return this.items.length;
  }
  push(i: number): void {
    const a = this.items;
    a.push(i);
    let c = a.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (this.f[a[p]] <= this.f[a[c]]) break;
      [a[p], a[c]] = [a[c], a[p]];
      c = p;
    }
  }
  pop(): number {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let p = 0;
      for (;;) {
        const l = p * 2 + 1;
        const r = l + 1;
        let m = p;
        if (l < a.length && this.f[a[l]] < this.f[a[m]]) m = l;
        if (r < a.length && this.f[a[r]] < this.f[a[m]]) m = r;
        if (m === p) break;
        [a[p], a[m]] = [a[m], a[p]];
        p = m;
      }
    }
    return top;
  }
}

/** Movimento diagonal só se os dois vizinhos ortogonais estiverem livres (sem cortar quinas). */
function canStep(map: TileMap, x: number, y: number, dx: number, dy: number): boolean {
  if (!map.isWalkable(x + dx, y + dy)) return false;
  if (dx !== 0 && dy !== 0) return map.isWalkable(x + dx, y) && map.isWalkable(x, y + dy);
  return true;
}

/**
 * A* em 8 direções sem cortar quinas. Retorna a lista de tiles do
 * início (exclusive) ao destino (inclusive), [] se já está no destino,
 * ou null se não houver caminho.
 */
export function findPath(map: TileMap, start: Vec2, goal: Vec2): Vec2[] | null {
  if (!map.isWalkable(goal.x, goal.y) || !map.inBounds(start.x, start.y)) return null;
  if (start.x === goal.x && start.y === goal.y) return [];
  const W = map.width;
  const N = W * map.height;
  const g = new Float64Array(N).fill(Infinity);
  const f = new Float64Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const open = new MinHeap(f);
  const s = start.y * W + start.x;
  const t = goal.y * W + goal.x;
  g[s] = 0;
  f[s] = octile(start.x, start.y, goal.x, goal.y);
  open.push(s);
  while (open.size > 0) {
    const cur = open.pop();
    if (cur === t) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (const [dx, dy, cost] of DIRS) {
      if (!canStep(map, cx, cy, dx, dy)) continue;
      const n = (cy + dy) * W + (cx + dx);
      if (closed[n]) continue;
      const ng = g[cur] + cost;
      if (ng < g[n]) {
        g[n] = ng;
        from[n] = cur;
        f[n] = ng + octile(cx + dx, cy + dy, goal.x, goal.y);
        open.push(n); // entradas duplicadas são descartadas via `closed`
      }
    }
  }
  if (from[t] === -1) return null;
  const path: Vec2[] = [];
  for (let c = t; c !== s; c = from[c]) path.push({ x: c % W, y: Math.floor(c / W) });
  return path.reverse();
}

/** Tiles alcançáveis a partir de `start` (flood fill com as mesmas regras do A*). */
function reachable(map: TileMap, start: Vec2): Uint8Array {
  const W = map.width;
  const seen = new Uint8Array(W * map.height);
  if (!map.isWalkable(start.x, start.y)) return seen;
  const queue = [start.y * W + start.x];
  seen[queue[0]] = 1;
  for (let i = 0; i < queue.length; i++) {
    const cx = queue[i] % W;
    const cy = (queue[i] - cx) / W;
    for (const [dx, dy] of DIRS) {
      if (!canStep(map, cx, cy, dx, dy)) continue;
      const n = (cy + dy) * W + (cx + dx);
      if (!seen[n]) {
        seen[n] = 1;
        queue.push(n);
      }
    }
  }
  return seen;
}

/**
 * Caminho para o destino clicado. Se ele for bloqueado (ex.: um sofá)
 * ou inalcançável, vai para o tile alcançável mais próximo dele.
 */
export function findPathToNearest(map: TileMap, start: Vec2, goal: Vec2): Vec2[] | null {
  const direct = findPath(map, start, goal);
  if (direct) return direct;
  const seen = reachable(map, start);
  let best = -1;
  let bestD = Infinity;
  const W = map.width;
  for (let i = 0; i < seen.length; i++) {
    if (!seen[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    const d = (x - goal.x) ** 2 + (y - goal.y) ** 2;
    const dStart = (x - start.x) ** 2 + (y - start.y) ** 2;
    // desempate: o mais perto de onde o avatar já está
    if (d < bestD || (d === bestD && dStart < (best % W - start.x) ** 2 + (Math.floor(best / W) - start.y) ** 2)) {
      bestD = d;
      best = i;
    }
  }
  if (best === -1) return null;
  return findPath(map, start, { x: best % W, y: Math.floor(best / W) });
}
