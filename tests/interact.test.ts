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

  it('actionAt: só no ponto de acesso; prefere a interação ao assento', () => {
    expect(actionAt(s, { x: 0.5, y: 1.5 })?.label).toMatch(/Jogar/);
    expect(actionAt(s, { x: 5.5, y: 2.5 })?.kind).toBe('work'); // mesa-1: trabalhar e sentar no mesmo acesso
    expect(actionAt(s, { x: 1.5, y: 8.5 })).toBeNull(); // chegada: nada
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
