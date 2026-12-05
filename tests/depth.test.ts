import { describe, expect, it } from 'vitest';
import { compareBoxes, sortByDepth, type DepthBox } from '../src/core/depth';
import { TileMap } from '../src/core/map';
import { World, type AvatarLook } from '../src/core/world';

const box = (id: string, x: number, y: number, w: number, h: number): DepthBox => ({
  id, minX: x, minY: y, maxX: x + w, maxY: y + h,
});
const av = (id: string, x: number, y: number, r = 0.25): DepthBox => box(id, x - r, y - r, 2 * r, 2 * r);
const before = (order: string[], a: string, b: string) => order.indexOf(a) < order.indexOf(b);

describe('ordenação de profundidade', () => {
  // sofá 3×1 ocupando x 3..6, y 7..8
  const sofa = box('sofa', 3, 7, 3, 1);

  it('avatar atrás do sofá (y menor) é desenhado antes', () => {
    expect(before(sortByDepth([sofa, av('a', 4.5, 6.5)]), 'a', 'sofa')).toBe(true);
  });

  it('avatar à frente do sofá (y maior) é desenhado depois', () => {
    expect(before(sortByDepth([sofa, av('a', 4.5, 8.5)]), 'sofa', 'a')).toBe(true);
  });

  it('caso que quebra a ordenação ingênua por x+y: ponta direita de objeto longo', () => {
    // Avatar em (5.7, 6.7): x+y = 12.4 > centro do sofá (4.5+7.5=12),
    // então ordenar por centro o desenharia na frente. Mas ele está atrás
    // do sofá (y < 7) — o sofá deve cobri-lo.
    const a = av('a', 5.7, 6.7);
    expect(a.minX + a.maxX + a.minY + a.maxY).toBeGreaterThan(sofa.minX + sofa.maxX + sofa.minY + sofa.maxY);
    expect(compareBoxes(a, sofa)).toBe(-1);
    expect(before(sortByDepth([sofa, a]), 'a', 'sofa')).toBe(true);
  });

  it('objeto longo no eixo y (balcão 1×4)', () => {
    const counter = box('counter', 10, 4, 1, 4);
    expect(before(sortByDepth([counter, av('a', 9.5, 7.5)]), 'a', 'counter')).toBe(true); // lado -x: atrás
    expect(before(sortByDepth([counter, av('a', 11.5, 4.5)]), 'counter', 'a')).toBe(true); // lado +x: frente
  });

  it('cadeia de três: ordem total consistente (atrás < avatar < frente)', () => {
    const back = box('back', 2, 2, 3, 1);
    const front = box('front', 2, 4, 3, 1);
    const order = sortByDepth([front, av('a', 3.5, 3.5), back]);
    expect(order).toEqual(['back', 'a', 'front']);
  });

  it('World.depthOrder ignora objetos de chão e inclui avatares', () => {
    const map = new TileMap(10, 10, [
      { id: 'rug', kind: 'rug', x: 0, y: 0, w: 3, h: 3, blocking: false, floor: true },
      { id: 'sofa', kind: 'sofa', x: 3, y: 7, w: 3, h: 1, blocking: true },
    ]);
    const look: AvatarLook = { body: 'a', skin: '#A86B4A', hairColor: '#1E1612', expression: 'neutral', items: {} };
    const w = new World(map);
    w.spawnAvatar('p', { x: 4, y: 8 }, look);
    expect(w.depthOrder()).toEqual(['sofa', 'p']);
  });
});

describe('arquitetura', () => {
  it('src/core, src/avatar e src/world não importam renderizador nem DOM', async () => {
    const files = import.meta.glob(['../src/core/*.ts', '../src/avatar/*.ts', '../src/world/*.ts'], { query: '?raw', import: 'default', eager: true });
    for (const [file, src] of Object.entries(files)) {
      expect(src as string, file).not.toMatch(/from ['"]pixi|\/render\/|\/input\/|document\.|window\./);
    }
  });
});
