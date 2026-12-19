import { describe, expect, it } from 'vitest';
import { MemoryRoom } from '../server/src/room/memory';
import { CONTENT_HASH } from '../src/net/content';
import { CLOSE, PROTO } from '../src/net/protocol';

function enter(room: MemoryRoom, id: string, name: string, net?: string) {
  const connection = room.connect(id, () => {}, () => {}, name, net);
  room.message(connection, JSON.stringify({ t: 'hello', proto: PROTO, build: 'test', catalog: CONTENT_HASH, cs: `cs-${id}-0001` }));
  return connection;
}

describe('nickname de visitante na sala', () => {
  it('decide a disputa de conexões abertas antes do hello na própria sala', () => {
    const room = new MemoryRoom(() => 1_000_000);
    const a = room.connect('a', () => {}, () => {}, 'visitante');
    const b = room.connect('b', () => {}, () => {}, 'VISITANTE');
    const hello = (id: string) => JSON.stringify({ t: 'hello', proto: PROTO, build: 'test', catalog: CONTENT_HASH, cs: `cs-${id}-0001` });
    room.message(b, hello('b'));
    room.message(a, hello('a'));
    expect(b.closed).toBeNull();
    expect(a.closed?.code).toBe(CLOSE.nickname_taken);
  });
  it('permite reconectar o ocupante mesmo após colisões na mesma rede', () => {
    let now = 1_000_000;
    const room = new MemoryRoom(() => now);
    const owner = enter(room, 'owner', 'visitante', 'rede-compartilhada');
    for (let i = 0; i < 5; i++) {
      expect(enter(room, `other${i}`, 'visitante', 'rede-compartilhada').closed?.code).toBe(CLOSE.nickname_taken);
    }
    room.clientClose(owner);
    now += 30_000;
    expect(enter(room, 'owner', 'visitante', 'rede-compartilhada').closed).toBeNull();
  });
  it('limita colisões repetidas por rede sem bloquear outras redes', () => {
    const room = new MemoryRoom(() => 1_000_000);
    expect(enter(room, 'owner', 'visitante', 'rede-a').closed).toBeNull();
    for (let i = 0; i < 5; i++) expect(enter(room, `other${i}`, 'visitante', 'rede-b').closed?.code).toBe(CLOSE.nickname_taken);
    expect(enter(room, 'blocked', 'outronome', 'rede-b').closed?.code).toBe(CLOSE.rate_limited);
    expect(enter(room, 'allowed', 'outronome', 'rede-c').closed).toBeNull();
  });
  it('mantém a janela após uma sessão longa e entrada de outro visitante', () => {
    let now = 1_000_000;
    const room = new MemoryRoom(() => now);
    const first = enter(room, 'a', 'visitante');
    now += 61_000;
    expect(enter(room, 'b', 'outra').closed).toBeNull();
    room.clientClose(first);
    now += 59_000;
    expect(enter(room, 'c', 'visitante').closed?.code).toBe(CLOSE.nickname_taken);
    now += 2_000;
    expect(enter(room, 'c', 'visitante').closed).toBeNull();
  });
  it('reserva o nome canônico durante a conexão e a retomada por 60 segundos', () => {
    let now = 1_000_000;
    const room = new MemoryRoom(() => now);
    const first = enter(room, 'a', 'Léo_Silva');
    expect(first.closed).toBeNull();
    expect(enter(room, 'b', 'LEO-SILVA').closed?.code).toBe(CLOSE.nickname_taken);
    room.clientClose(first);
    room.hibernate();
    now += 59_000;
    expect(enter(room, 'b', 'leo.silva').closed?.code).toBe(CLOSE.nickname_taken);
    const resumed = enter(room, 'a', 'Léo_Silva');
    expect(resumed.closed).toBeNull();
    room.clientClose(resumed);
    now += 60_001;
    expect(enter(room, 'b', 'leo.silva').closed).toBeNull();
  });
});
