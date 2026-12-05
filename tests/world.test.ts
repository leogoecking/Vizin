import { describe, expect, it } from 'vitest';
import { TileMap } from '../src/core/map';
import { World, AVATAR_SPEED, type AvatarLook } from '../src/core/world';
import { createTestRoom } from '../src/core/room';

const look: AvatarLook = { body: 'base', skin: 0, hair: 'short', hairColor: 0, outfit: 'hoodie', outfitColor: 0 };

function run(w: World, seconds: number, dt = 1 / 60) {
  for (let t = 0; t < seconds; t += dt) w.update(dt);
}

describe('movimentação', () => {
  it('teclado move na velocidade definida e anima caminhada', () => {
    const w = new World(new TileMap(10, 10));
    const a = w.spawnAvatar('p', { x: 2, y: 2 }, look);
    w.setIntent('p', { x: 1, y: 0 });
    w.update(0.5);
    expect(a.pos.x).toBeCloseTo(2.5 + AVATAR_SPEED * 0.5);
    expect(a.state).toBe('walk');
    expect(a.dir).toBe('SE');
    w.setIntent('p', { x: 0, y: 0 });
    w.update(0.016);
    expect(a.state).toBe('idle');
    expect(a.animTime).toBe(0);
  });

  it('empurrar contra a parede: fica parado (idle) mas olha para a direção comandada', () => {
    const w = new World(new TileMap(4, 4));
    const a = w.spawnAvatar('p', { x: 0, y: 0 }, look, 'SE');
    w.setIntent('p', { x: -1, y: 0 });
    run(w, 1);
    expect(a.pos.x).toBeCloseTo(0.25);
    expect(a.state).toBe('idle');
    expect(a.dir).toBe('NW');
  });

  it('clique: segue o caminho até o centro do tile', () => {
    const w = new World(createTestRoom());
    const a = w.spawnAvatar('p', { x: 1, y: 1 }, look);
    const path = w.moveTo('p', { x: 8, y: 8 });
    expect(path).not.toBeNull();
    run(w, 10);
    expect(a.pos.x).toBeCloseTo(8.5);
    expect(a.pos.y).toBeCloseTo(8.5);
    expect(a.path).toHaveLength(0);
    expect(a.state).toBe('idle');
  });

  it('clique no sofá leva para ao lado do sofá', () => {
    const w = new World(createTestRoom());
    const a = w.spawnAvatar('p', { x: 1, y: 1 }, look);
    w.moveTo('p', { x: 4, y: 7 }); // tile do sofá
    run(w, 10);
    expect(w.map.isWalkable(Math.floor(a.pos.x), Math.floor(a.pos.y))).toBe(true);
    expect(Math.abs(Math.floor(a.pos.x) - 4) + Math.abs(Math.floor(a.pos.y) - 7)).toBeLessThanOrEqual(2);
  });

  it('transição clique -> teclado: tecla cancela o caminho imediatamente', () => {
    const w = new World(new TileMap(10, 10));
    const a = w.spawnAvatar('p', { x: 1, y: 1 }, look);
    w.moveTo('p', { x: 8, y: 1 });
    w.update(0.1);
    w.setIntent('p', { x: 0, y: 1 });
    expect(a.path).toHaveLength(0);
    const x = a.pos.x;
    w.update(0.1);
    expect(a.pos.x).toBe(x);
    expect(a.dir).toBe('SW');
  });

  it('transição teclado -> clique: clique descarta a intenção do teclado', () => {
    const w = new World(new TileMap(10, 10));
    const a = w.spawnAvatar('p', { x: 1, y: 1 }, look);
    w.setIntent('p', { x: 0, y: 1 });
    w.update(0.1);
    w.moveTo('p', { x: 6, y: 1 });
    expect(a.intent).toEqual({ x: 0, y: 0 });
    run(w, 5);
    expect(a.pos.x).toBeCloseTo(6.5);
    expect(a.pos.y).toBeCloseTo(1.5);
  });

  it('dt alto (aba em segundo plano) não atravessa objetos', () => {
    const w = new World(createTestRoom());
    const a = w.spawnAvatar('p', { x: 9, y: 5 }, look);
    w.setIntent('p', { x: 1, y: 0 }); // balcão em x=10
    w.update(2);
    expect(a.pos.x).toBeLessThanOrEqual(9.75 + 1e-9);
  });

  it('não permite spawn em tile bloqueado', () => {
    const w = new World(createTestRoom());
    expect(() => w.spawnAvatar('p', { x: 4, y: 7 }, look)).toThrow();
  });
});
