import { describe, expect, it } from 'vitest';
import { TileMap } from '../src/core/map';
import { findPath, findPathToNearest } from '../src/core/pathfinding';
import type { Vec2 } from '../src/core/iso';

function assertValid(map: TileMap, start: Vec2, path: Vec2[]) {
  let prev = start;
  for (const p of path) {
    expect(map.isWalkable(p.x, p.y)).toBe(true);
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    expect(Math.max(Math.abs(dx), Math.abs(dy))).toBe(1);
    if (dx !== 0 && dy !== 0) {
      // sem cortar quinas
      expect(map.isWalkable(prev.x + dx, prev.y)).toBe(true);
      expect(map.isWalkable(prev.x, prev.y + dy)).toBe(true);
    }
    prev = p;
  }
}

describe('pathfinding A*', () => {
  it('linha reta em mapa vazio', () => {
    const m = new TileMap(8, 8);
    const p = findPath(m, { x: 0, y: 0 }, { x: 5, y: 0 })!;
    expect(p).toHaveLength(5);
    expect(p.at(-1)).toEqual({ x: 5, y: 0 });
  });

  it('diagonal custa menos que escada', () => {
    const m = new TileMap(8, 8);
    expect(findPath(m, { x: 0, y: 0 }, { x: 4, y: 4 })).toHaveLength(4);
  });

  it('contorna parede e não corta quina', () => {
    const m = new TileMap(7, 7, [{ id: 'wall', kind: 'w', x: 3, y: 0, w: 1, h: 6, blocking: true }]);
    const start = { x: 0, y: 0 };
    const p = findPath(m, start, { x: 6, y: 0 })!;
    expect(p).not.toBeNull();
    assertValid(m, start, p);
    expect(p.some((t) => t.y === 6)).toBe(true); // passou pela abertura
  });

  it('retorna null se não há caminho, e [] se já está no destino', () => {
    const m = new TileMap(5, 5, [{ id: 'wall', kind: 'w', x: 2, y: 0, w: 1, h: 5, blocking: true }]);
    expect(findPath(m, { x: 0, y: 0 }, { x: 4, y: 4 })).toBeNull();
    expect(findPath(m, { x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
  });

  it('clique num objeto leva ao tile livre mais próximo', () => {
    const m = new TileMap(8, 8, [{ id: 'sofa', kind: 's', x: 3, y: 4, w: 3, h: 1, blocking: true }]);
    const start = { x: 4, y: 0 };
    const p = findPathToNearest(m, start, { x: 4, y: 4 })!;
    assertValid(m, start, p);
    expect(p.at(-1)).toEqual({ x: 4, y: 3 });
  });

  it('destino inalcançável vai até o ponto alcançável mais próximo', () => {
    const m = new TileMap(6, 3, [{ id: 'wall', kind: 'w', x: 3, y: 0, w: 1, h: 3, blocking: true }]);
    const p = findPathToNearest(m, { x: 0, y: 1 }, { x: 5, y: 1 })!;
    expect(p.at(-1)).toEqual({ x: 2, y: 1 });
  });
});
