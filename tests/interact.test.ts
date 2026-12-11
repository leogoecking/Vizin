// Pontos de interação (preparados, sem os sistemas por trás).
import { describe, expect, it } from 'vitest';
import { actionAt, actionsOf, allActions, faceToward, nearestActionOf } from '../src/world/interact';
import { World } from '../src/core/world';
import { defaultLook } from '../src/avatar/looks';
import { scene } from './world-helpers';

const s = scene();

describe('interações', () => {
  it('ações por móvel: interação declarada + assentos', () => {
    expect(actionsOf(s, 'fliper-1')).toEqual([expect.objectContaining({ kind: 'play', access: [0, 1] })]);
    expect(actionsOf(s, 'sofa-lounge').map((a) => a.kind)).toEqual(['sit', 'sit']);
    expect(actionsOf(s, 'mesa-1').map((a) => a.kind)).toEqual(['work', 'sit']);
    expect(actionsOf(s, 'telao')[0]).toMatchObject({ kind: 'watch', access: [2, 2] });
    expect(actionsOf(s, 'costela-lounge')).toEqual([]);
    expect(actionsOf(s, 'nao-existe')).toEqual([]);
  });

  it('P1.5a: sentar tem sistema (rótulo "Sentar" e id do assento); as demais ainda anunciam "em breve" ou são de leitura', () => {
    for (const a of allActions(s)) {
      if (a.kind === 'sit') { expect(a.label).toBe('Sentar'); expect(s.seats.some((x) => x.id === a.seat)).toBe(true); }
      else if (a.kind !== 'read') expect(a.label).toMatch(/em breve/);
    }
  });

  it('actionAt: só no ponto de acesso; a ação funcional (sentar) vence a futura no mesmo acesso', () => {
    expect(actionAt(s, { x: 0.5, y: 1.5 })?.label).toMatch(/Jogar/);
    expect(actionAt(s, { x: 5.5, y: 2.5 })?.kind).toBe('sit'); // mesa-1: trabalhar (em breve) e sentar no mesmo acesso
    expect(actionAt(s, { x: 1.5, y: 8.5 })).toBeNull(); // chegada: nada
  });

  it('P1.5b: nas 4 bancadas e na rede, a tecla E e o clique levam a sentar; as ações futuras continuam declaradas', () => {
    const cases = ['mesa-1', 'mesa-2', 'mesa-3', 'mesa-4', 'rede'];
    for (const id of cases) {
      const seat = s.seats.find((x) => x.furniture === id)!;
      const acc = { x: seat.access[0] + 0.5, y: seat.access[1] + 0.5 };
      // tecla E parado no acesso do assento
      expect(actionAt(s, acc), id).toMatchObject({ kind: 'sit', seat: seat.id });
      // clique no móvel de qualquer canto da sala (inclusive do acesso da ação futura)
      const future = actionsOf(s, id).filter((a) => a.kind !== 'sit');
      expect(future.length, id).toBe(1); // trabalhar / deitar seguem para a P1.5d
      for (const from of [acc, { x: future[0].access[0] + 0.5, y: future[0].access[1] + 0.5 }, { x: 1.5, y: 8.5 }, { x: 13.5, y: 9.5 }]) {
        expect(nearestActionOf(s, id, from), `${id} de ${from.x},${from.y}`).toMatchObject({ kind: 'sit', seat: seat.id });
      }
    }
    // a ação futura da rede (acesso próprio) continua alcançável pela tecla E no acesso dela
    const rest = actionsOf(s, 'rede').find((a) => a.kind === 'rest')!;
    expect(actionAt(s, { x: rest.access[0] + 0.5, y: rest.access[1] + 0.5 })).toMatchObject({ kind: 'rest' });
    // móvel sem ação funcional: o clique segue anunciando a futura
    expect(nearestActionOf(s, 'fliper-1', { x: 3.5, y: 3.5 })?.kind).toBe('play');
  });

  it('clique escolhe o acesso mais perto e o avatar encara o objeto', () => {
    const a = nearestActionOf(s, 'balcao', { x: 3.5, y: 5.5 })!;
    expect(a.access).toEqual([2, 5]);
    expect(faceToward({ x: 2.5, y: 5.5 }, a.target, 'SE')).toBe('NW');
    const w = new World(s.map);
    w.spawnAvatar('p', { x: 2, y: 5 }, defaultLook(), 'SE');
    w.face('p', faceToward(w.get('p').pos, a.target, 'SE'));
    expect(w.get('p').dir).toBe('NW');
  });
});
