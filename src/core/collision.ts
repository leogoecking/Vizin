import type { TileMap } from './map';
import type { Vec2 } from './iso';

const EPS = 1e-6;

/** A caixa (centro ± r, em unidades de tile) sobrepõe algum tile bloqueado? */
export function collides(map: TileMap, x: number, y: number, r: number): boolean {
  const x0 = Math.floor(x - r);
  const x1 = Math.floor(x + r - EPS);
  const y0 = Math.floor(y - r);
  const y1 = Math.floor(y + r - EPS);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (!map.isWalkable(tx, ty)) return true;
    }
  }
  return false;
}

/**
 * Move a caixa por `delta`, resolvendo cada eixo separadamente
 * (permite deslizar ao longo de paredes). Subdivide passos longos
 * para não atravessar tiles finos com dt alto.
 */
export function moveWithCollision(map: TileMap, pos: Vec2, delta: Vec2, r: number): Vec2 {
  const len = Math.hypot(delta.x, delta.y);
  const steps = Math.max(1, Math.ceil(len / (r * 0.9)));
  const sx = delta.x / steps;
  const sy = delta.y / steps;
  let x = pos.x;
  let y = pos.y;
  for (let i = 0; i < steps; i++) {
    if (sx !== 0) {
      const nx = x + sx;
      if (!collides(map, nx, y, r)) x = nx;
      else x = snapToEdge(x, nx, r, sx > 0);
    }
    if (sy !== 0) {
      const ny = y + sy;
      if (!collides(map, x, ny, r)) y = ny;
      else y = snapToEdge(y, ny, r, sy > 0);
    }
  }
  return { x, y };
}

/** Encosta a caixa na borda do tile recém-invadido (passo < 1 tile). */
function snapToEdge(cur: number, next: number, r: number, positive: boolean): number {
  if (positive) {
    const t = Math.floor(next + r - EPS);
    return Math.max(cur, t - r);
  }
  const t = Math.floor(next - r);
  return Math.min(cur, t + 1 + r);
}
