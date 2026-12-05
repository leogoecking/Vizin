import { describe, expect, it } from 'vitest';
import { TileMap } from '../src/core/map';
import { collides, moveWithCollision } from '../src/core/collision';

const R = 0.25;
const map = () =>
  new TileMap(6, 6, [{ id: 'box', kind: 'box', x: 3, y: 2, w: 1, h: 2, blocking: true },
    { id: 'rug', kind: 'rug', x: 0, y: 4, w: 2, h: 2, blocking: false, floor: true }]);

describe('colisão', () => {
  it('limites do mapa bloqueiam', () => {
    const m = map();
    expect(collides(m, 0.2, 1, R)).toBe(true);
    expect(collides(m, 0.25, 1, R)).toBe(false);
    const p = moveWithCollision(m, { x: 0.5, y: 0.5 }, { x: -2, y: -2 }, R);
    expect(p).toEqual({ x: 0.25, y: 0.25 });
    const q = moveWithCollision(m, { x: 5.5, y: 5.5 }, { x: 3, y: 3 }, R);
    expect(q).toEqual({ x: 5.75, y: 5.75 });
  });

  it('para encostado num objeto de vários tiles', () => {
    const p = moveWithCollision(map(), { x: 1.5, y: 3 }, { x: 3, y: 0 }, R);
    expect(p.x).toBeCloseTo(2.75, 10);
    expect(p.y).toBe(3);
  });

  it('desliza ao longo do objeto quando o movimento é diagonal', () => {
    const p = moveWithCollision(map(), { x: 2.5, y: 2.5 }, { x: 0.5, y: 0.5 }, R);
    expect(p.x).toBeCloseTo(2.75, 10); // barrado no x
    expect(p.y).toBeCloseTo(3.0, 10); // livre no y
  });

  it('objetos não bloqueantes (tapete) são atravessáveis', () => {
    expect(collides(map(), 1, 5, R)).toBe(false);
  });

  it('passo longo não atravessa o objeto (sem tunneling)', () => {
    const p = moveWithCollision(map(), { x: 1.5, y: 2.5 }, { x: 10, y: 0 }, R);
    expect(p.x).toBeCloseTo(2.75, 10);
  });
});
