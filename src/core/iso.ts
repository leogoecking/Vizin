// Coordenadas isométricas 2:1. Sem dependência de renderizador.
// Grade: x cresce para baixo-direita na tela, y para baixo-esquerda.
// O canto superior do tile (0,0) fica na origem da tela do mundo.

export const TILE_W = 64;
export const TILE_H = 32;
const HALF_W = TILE_W / 2;
const HALF_H = TILE_H / 2;

export interface Vec2 {
  x: number;
  y: number;
}

/** Grade (contínua) -> pixels de mundo (antes de zoom/câmera). */
export function gridToScreen(gx: number, gy: number): Vec2 {
  return { x: (gx - gy) * HALF_W, y: (gx + gy) * HALF_H };
}

/** Pixels de mundo -> grade (contínua). Inversa exata de gridToScreen. */
export function screenToGrid(sx: number, sy: number): Vec2 {
  const a = sx / HALF_W;
  const b = sy / HALF_H;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/** Pixels de mundo -> tile inteiro. */
export function screenToTile(sx: number, sy: number): Vec2 {
  const g = screenToGrid(sx, sy);
  return { x: Math.floor(g.x), y: Math.floor(g.y) };
}

/** Centro do tile, em grade contínua. */
export function tileCenter(tx: number, ty: number): Vec2 {
  return { x: tx + 0.5, y: ty + 0.5 };
}
