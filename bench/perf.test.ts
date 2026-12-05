// Medições da lógica (Node, sem renderização). `npm run bench`.
// Fica fora de `npm test`: imprime tempos, não falha por desempenho.
import { test } from 'vitest';
import { TileMap, type WorldObject } from '../src/core/map';
import { findPath, findPathToNearest } from '../src/core/pathfinding';
import { sortByDepth, type DepthBox } from '../src/core/depth';
import { createTestRoom } from '../src/core/room';

function measure(fn: () => void, minMs = 300): number {
  for (let i = 0; i < 20; i++) fn(); // aquecimento
  let n = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < minMs) { fn(); n++; }
  return (performance.now() - t0) / n;
}

function maze(n: number): TileMap {
  const objs: WorldObject[] = [];
  for (let x = 2; x < n - 1; x += 3) {
    const top = (x / 3) % 2 === 0;
    objs.push({ id: `w${x}`, kind: 'w', x, y: top ? 0 : 1, w: 1, h: n - 1, blocking: true });
  }
  return new TileMap(n, n, objs);
}

function boxes(n: number): DepthBox[] {
  let s = 1;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const x = r() * 12, y = r() * 10;
    return { id: `a${i}`, minX: x - 0.25, minY: y - 0.25, maxX: x + 0.25, maxY: y + 0.25 };
  });
}

test('medições', () => {
  const room = createTestRoom();
  const m64 = maze(64);
  const m128 = maze(128);
  const rows: Record<string, string> = {
    'A* sala 12×10 canto a canto': measure(() => findPath(room, { x: 1, y: 1 }, { x: 11, y: 9 })).toFixed(4),
    'A* labirinto 64×64 (caminho longo)': measure(() => findPath(m64, { x: 0, y: 0 }, { x: 63, y: 63 })).toFixed(3),
    'A* labirinto 128×128 (caminho longo)': measure(() => findPath(m128, { x: 0, y: 0 }, { x: 127, y: 127 })).toFixed(3),
    'destino bloqueado 128×128 (A* falha + flood fill + A*)': measure(() => findPathToNearest(m128, { x: 0, y: 0 }, { x: 2, y: 60 })).toFixed(3),
  };
  for (const n of [15, 50, 200, 500, 1000]) {
    const b = boxes(n);
    rows[`ordenação de profundidade, ${n} itens`] = measure(() => sortByDepth(b)).toFixed(3);
  }
  console.table(Object.entries(rows).map(([caso, ms]) => ({ caso, 'ms/op': ms })));
}, 60_000);
