// Profundidade em A Resenha: avatar atrás/à frente de cada móvel bloqueante.
import { describe, expect, it } from 'vitest';
import { World } from '../src/core/world';
import { defaultLook } from '../src/avatar/looks';
import { scene } from './world-helpers';

const s = scene();
const before = (order: string[], a: string, b: string) => order.indexOf(a) < order.indexOf(b);

describe('profundidade com o mobiliário de A Resenha', () => {
  it('avatar atrás do balcão (corredor do barista) é coberto; na frente, cobre', () => {
    const w = new World(s.map);
    w.spawnAvatar('atras', { x: 0, y: 5 }, defaultLook());
    w.spawnAvatar('frente', { x: 2, y: 5 }, defaultLook());
    const o = w.depthOrder();
    expect(before(o, 'atras', 'balcao')).toBe(true);
    expect(before(o, 'balcao', 'frente')).toBe(true);
  });

  it('em todo tile andável vizinho de um móvel, a ordem segue o lado do footprint', () => {
    let checked = 0;
    for (const f of s.furniture.filter((x) => !x.wall && x.def.layer === 'object')) {
      for (let y = f.y - 1; y <= f.y + f.h; y++) for (let x = f.x - 1; x <= f.x + f.w; x++) {
        const inside = x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h;
        if (inside || !s.map.isWalkable(x, y)) continue;
        const front = x >= f.x + f.w || y >= f.y + f.h; // lado +x ou +y: mais perto do observador
        const back = x < f.x || y < f.y;
        if (front === back) continue; // diagonal ambígua (não se sobrepõe na tela)
        const w = new World(s.map);
        w.spawnAvatar('a', { x, y }, defaultLook());
        const o = w.depthOrder();
        expect(before(o, f.id, 'a'), `${f.id} vs avatar em ${x},${y}`).toBe(front);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(80);
  });

  it('tapetes e capacho não entram na ordenação (ficam no piso)', () => {
    const o = new World(s.map).depthOrder();
    expect(o).not.toContain('tapete');
    expect(o).not.toContain('capacho');
  });
});
