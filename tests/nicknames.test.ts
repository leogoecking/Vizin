// Hotfix P1.2a — nicknames acima dos avatares: o nome que o servidor transmite (AvatarWire.name)
// chega ao avatar do mundo (remotos e o próprio), segue reconexão e some na saída. O desenho fica
// no PixiRenderer (camada de rótulos) e é verificado no E2E de dois navegadores.
import { describe, expect, it } from 'vitest';
import { Sim, SimClient } from '../tools/net/sim';
import { World } from '../src/core/world';
import { defaultLook } from '../src/avatar/looks';
import { scene } from '../server/src/room/factory';
import { NAME_MAX, WorldSync, displayName } from '../src/net/world-sync';

describe('displayName: nome da rede → texto exibível', () => {
  it('mantém nicknames válidos; tira controles e marcas bidi; normaliza espaços; limita o tamanho', () => {
    expect(displayName('Ana_Silva')).toBe('Ana_Silva');
    expect(displayName('José.123')).toBe('José.123');
    expect(displayName('José')).toBe('José'); // NFC
    expect(displayName('ev‮il​\u0000')).toBe('evil');
    expect(displayName('  a \n\t b  ')).toBe('a b');
    expect(displayName('<b>x</b>')).toBe('<b>x</b>'); // texto puro: o canvas não interpreta HTML
    expect([...displayName('x'.repeat(100))!]).toHaveLength(NAME_MAX);
    for (const v of ['', '   ', '​', null, undefined, 42, {}]) expect(displayName(v)).toBeUndefined();
  });
});

/** alice e bob numa sala simulada; o World de bob (com o próprio avatar) é desenhado pela WorldSync. */
function pair() {
  const sim = new Sim(4);
  const link = { base: 30, jitter: 5 };
  const a = new SimClient(sim, 'alice', link, 11);
  const b = new SimClient(sim, 'bob', link, 12);
  const world = new World(scene.map);
  world.spawnAvatar('player', { x: 3, y: 3 }, defaultLook());
  const sync = new WorldSync(world, b.session, 'player');
  let frames = 0;
  const run = (from: number, to: number) => {
    for (let t = from; t < to; t += 1000 / 60) sim.at(t, () => { a.frame(); b.frame(); sync.update(); frames++; });
    sim.run(to);
  };
  return { sim, a, b, world, sync, run, frames: () => frames };
}

describe('WorldSync: nickname no avatar do mundo', () => {
  it('entrada: o remoto e o próprio recebem o nome; o saneamento roda só quando o nome muda', () => {
    const p = pair();
    p.sim.at(0, () => p.a.connect());
    p.sim.at(0, () => p.b.connect());
    let calls = 0;
    const orig = p.world.setName.bind(p.world);
    p.world.setName = (id, n) => { calls++; orig(id, n); };
    p.run(0, 2000);
    expect(p.world.get('net:alice').name).toBe('alice');
    expect(p.world.get('player').name).toBe('bob');
    expect(calls).toBe(2); // ~120 quadros, 2 nomes: nada é refeito por quadro
  });

  it('movimentação não mexe no nome; saída remove o avatar (e o rótulo junto); reconexão traz o nome de volta', () => {
    const p = pair();
    p.sim.at(0, () => p.a.connect());
    p.sim.at(0, () => p.b.connect());
    p.run(0, 1500);
    p.sim.at(1500, () => p.a.session.click({ x: 6, y: 6 }));
    p.run(1500, 4000);
    const al = p.world.get('net:alice');
    expect(al.pos.x).not.toBe(3);
    expect(al.name).toBe('alice');
    p.sim.at(4000, () => p.a.disconnect());
    p.run(4000, 6000);
    expect(p.world.avatars.has('net:alice')).toBe(false);
    p.sim.at(6000, () => p.a.connect());
    p.run(6000, 8000);
    expect(p.world.get('net:alice').name).toBe('alice');
    // reconexão do próprio: o nome continua no avatar local
    p.sim.at(8000, () => p.b.disconnect());
    p.sim.at(8100, () => p.b.connect());
    p.run(8000, 10_000);
    expect(p.world.get('player').name).toBe('bob');
    expect(p.world.get('net:alice').name).toBe('alice');
  });
});
