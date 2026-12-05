import { describe, expect, it } from 'vitest';
import { gridToScreen, screenToGrid, screenToTile, TILE_W, TILE_H } from '../src/core/iso';

describe('coordenadas isométricas 64×32', () => {
  it('posiciona os cantos do tile (0,0)', () => {
    expect(gridToScreen(0, 0)).toEqual({ x: 0, y: 0 });
    expect(gridToScreen(1, 0)).toEqual({ x: TILE_W / 2, y: TILE_H / 2 }); // canto direito
    expect(gridToScreen(0, 1)).toEqual({ x: -TILE_W / 2, y: TILE_H / 2 }); // canto esquerdo
    expect(gridToScreen(1, 1)).toEqual({ x: 0, y: TILE_H }); // canto inferior
  });

  it('screenToGrid é a inversa de gridToScreen', () => {
    for (const [x, y] of [[0, 0], [3.25, 7.5], [-2, 4], [11.9, 0.1]]) {
      const s = gridToScreen(x, y);
      const g = screenToGrid(s.x, s.y);
      expect(g.x).toBeCloseTo(x, 10);
      expect(g.y).toBeCloseTo(y, 10);
    }
  });

  it('acerta o tile clicado perto das bordas do losango', () => {
    // centro do tile (2,3)
    const c = gridToScreen(2.5, 3.5);
    expect(screenToTile(c.x, c.y)).toEqual({ x: 2, y: 3 });
    // 1px dentro do canto superior do tile (2,3) ainda é (2,3)
    const top = gridToScreen(2, 3);
    expect(screenToTile(top.x, top.y + 1)).toEqual({ x: 2, y: 3 });
    // 1px acima do canto superior já é o tile (1,2)
    expect(screenToTile(top.x, top.y - 1)).toEqual({ x: 1, y: 2 });
  });
});
