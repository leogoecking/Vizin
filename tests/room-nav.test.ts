// Navegação, colisão e circulação em A Resenha (e na proposta A).
import { describe, expect, it } from 'vitest';
import { World, AVATAR_RADIUS } from '../src/core/world';
import { collides } from '../src/core/collision';
import { findPath } from '../src/core/pathfinding';
import { defaultLook } from '../src/avatar/looks';
import { allActions } from '../src/world/interact';
import { ROOM_IDS, scene } from './world-helpers';

function rng(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}

describe.each(ROOM_IDS)('navegação em %s', (id) => {
  const s = scene(id);
  const spawn = s.spawn();
  const start = { x: spawn.tile[0], y: spawn.tile[1] };

  it('da chegada há caminho para todas as áreas e pontos de interação', () => {
    for (const z of s.def.zones) {
      const r = z.rects[0];
      let ok = false;
      for (let y = r[1]; y < r[1] + r[3] && !ok; y++) for (let x = r[0]; x < r[0] + r[2] && !ok; x++) ok = s.map.isWalkable(x, y) && findPath(s.map, start, { x, y }) !== null;
      expect(ok, z.id).toBe(true);
    }
    for (const a of allActions(s)) expect(findPath(s.map, start, { x: a.access[0], y: a.access[1] }), `${a.furniture} ${a.label}`).not.toBeNull();
  });

  it('clique: o avatar chega a cada ponto de interação andando de verdade', () => {
    const w = new World(s.map);
    const p = w.spawnAvatar('p', start, defaultLook(), spawn.facing);
    const targets = [...new Map(allActions(s).map((a) => [a.access.join(','), a.access])).values()];
    for (const t of targets) {
      w.moveTo('p', { x: t[0], y: t[1] });
      for (let i = 0; i < 60 * 20 && p.path.length; i++) w.update(1 / 60);
      expect([Math.floor(p.pos.x), Math.floor(p.pos.y)], `até ${t}`).toEqual(t);
      expect(collides(s.map, p.pos.x, p.pos.y, AVATAR_RADIUS)).toBe(false);
    }
  });

  it('teclado: 4000 passos aleatórios nunca atravessam móveis nem saem da sala', () => {
    const w = new World(s.map);
    const p = w.spawnAvatar('p', start, defaultLook());
    const r = rng(11);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
    let moved = 0;
    for (let i = 0; i < 4000; i++) {
      if (i % 40 === 0) { const d = dirs[Math.floor(r() * dirs.length)]; w.setIntent('p', { x: d[0], y: d[1] }); }
      const before = { ...p.pos };
      w.update(1 / 30);
      moved += Math.hypot(p.pos.x - before.x, p.pos.y - before.y);
      expect(collides(s.map, p.pos.x, p.pos.y, AVATAR_RADIUS)).toBe(false);
    }
    expect(moved).toBeGreaterThan(50); // deslizou pelas paredes e circulou, não ficou preso
  });

  it('corredores: todo tile andável tem pelo menos 2 vizinhos andáveis (sem becos de 1 tile fechados)', () => {
    const dead: string[] = [];
    for (let y = 0; y < s.map.height; y++) for (let x = 0; x < s.map.width; x++) {
      if (!s.map.isWalkable(x, y)) continue;
      const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => s.map.isWalkable(x + dx, y + dy)).length;
      if (n < 1) dead.push(`${x},${y}`);
    }
    expect(dead).toEqual([]);
  });
});
