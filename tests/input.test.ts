// D13 (P1.1): camada de entrada (DOM) com teste automatizado. Eventos sintéticos sobre
// EventTarget do Node: o InputController é exercitado de verdade, sem navegador.
import { describe, expect, it } from 'vitest';
import { InputController } from '../src/input/input';
import { screenKeysToGrid } from '../src/core/direction';
import type { Vec2 } from '../src/core/iso';
import { PendingInteraction } from '../src/world/pending';
import type { Action } from '../src/world/interact';

function setup(opts: { enabled?: () => boolean; onClick?: (x: number, y: number) => boolean } = {}) {
  const win = new EventTarget();
  const canvas = new EventTarget() as unknown as HTMLElement;
  const intents: Vec2[] = [];
  const moves: Vec2[] = [];
  const zooms: number[] = [];
  const hovers: Array<Vec2 | null> = [];
  const input = new InputController({
    target: canvas, keyTarget: win,
    pickTile: (x, y) => ({ x: Math.floor(x / 10), y: Math.floor(y / 10) }),
    commands: { setIntent: (v) => intents.push(v), moveTo: (t) => moves.push(t) },
    onZoom: (d) => zooms.push(d), onHover: (t) => hovers.push(t), onClick: opts.onClick, enabled: opts.enabled,
  });
  let prevented = 0;
  const key = (type: 'keydown' | 'keyup', code: string, key = '') => {
    const e = Object.assign(new Event(type, { cancelable: true }), { code, key });
    win.dispatchEvent(e);
    if (e.defaultPrevented) prevented++;
  };
  const pointer = (type: string, extra: object) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), extra));
  return { win, input, intents, moves, zooms, hovers, key, pointer, get prevented() { return prevented; } };
}
const g = (r: number, d: number) => screenKeysToGrid(r, d);

describe('D13: InputController', () => {
  it('WASD e setas viram intenção em grade; diagonais combinam; soltar volta a zero', () => {
    const s = setup();
    s.key('keydown', 'KeyW');
    s.key('keydown', 'KeyD');
    s.key('keyup', 'KeyW');
    s.key('keyup', 'KeyD');
    s.key('keydown', 'ArrowLeft');
    s.key('keyup', 'ArrowLeft');
    expect(s.intents).toEqual([g(0, -1), g(1, -1), g(1, 0), { x: 0, y: 0 }, g(-1, 0), { x: 0, y: 0 }]);
    expect(s.prevented).toBe(3); // setas/WASD não rolam a página
  });

  it('teclas opostas se anulam e repetição do sistema (keydown repetido) não reemite', () => {
    const s = setup();
    s.key('keydown', 'KeyA');
    s.key('keydown', 'KeyA');
    s.key('keydown', 'KeyA');
    s.key('keydown', 'KeyD');
    expect(s.intents).toEqual([g(-1, 0), { x: 0, y: 0 }]);
  });

  it('layout pelo código físico; sem `code` (teclado virtual/automação), cai para `key`', () => {
    const s = setup();
    s.key('keydown', '', 's');
    expect(s.intents).toEqual([g(0, 1)]);
  });

  it('desabilitado (editor aberto): teclado ignorado; release() solta tudo; blur também', () => {
    let on = true;
    const s = setup({ enabled: () => on });
    s.key('keydown', 'KeyW');
    on = false;
    s.key('keydown', 'KeyD');
    expect(s.intents).toEqual([g(0, -1)]);
    s.input.release();
    expect(s.intents.at(-1)).toEqual({ x: 0, y: 0 });
    on = true;
    s.key('keydown', 'KeyS');
    s.win.dispatchEvent(new Event('blur'));
    expect(s.intents.slice(-2)).toEqual([g(0, 1), { x: 0, y: 0 }]);
  });

  it('clique esquerdo anda até o tile; botão direito não; objeto interativo trata antes', () => {
    let claimed = false;
    const s = setup({ onClick: () => claimed });
    s.pointer('pointerdown', { button: 0, clientX: 55, clientY: 81 });
    s.pointer('pointerdown', { button: 2, clientX: 5, clientY: 5 });
    claimed = true;
    s.pointer('pointerdown', { button: 0, clientX: 15, clientY: 15 });
    expect(s.moves).toEqual([{ x: 5, y: 8 }]);
  });

  it('o clique vence o teclado: a tecla ainda segurada volta a valer quando muda', () => {
    const s = setup();
    s.key('keydown', 'KeyW');
    s.pointer('pointerdown', { button: 0, clientX: 30, clientY: 30 });
    s.key('keydown', 'KeyD');
    expect(s.intents).toEqual([g(0, -1), g(1, -1)]);
  });

  it('roda dá zoom (sem rolar a página); hover devolve o tile e null ao sair', () => {
    const s = setup();
    s.pointer('wheel', { deltaY: 3 });
    s.pointer('pointermove', { clientX: 21, clientY: 39 });
    s.pointer('pointerleave', {});
    expect(s.zooms).toEqual([-1]);
    expect(s.hovers).toEqual([{ x: 2, y: 3 }, null]);
  });

  it('destroy() remove todos os ouvintes', () => {
    const s = setup();
    s.input.destroy();
    s.key('keydown', 'KeyW');
    s.pointer('pointerdown', { button: 0, clientX: 1, clientY: 1 });
    expect(s.intents).toEqual([]);
    expect(s.moves).toEqual([]);
  });
});

const ACT: Action = { furniture: 'sofa', kind: 'sit', label: 'Sentar', access: [4, 6], target: { x: 4.5, y: 5 } };
const OTHER: Action = { ...ACT, furniture: 'mesa', label: 'Trabalhar', access: [7, 3] };
const at = (x: number, y: number, idle = true, idleFor = 0) => ({ pos: { x, y }, idle, idleFor });

describe('R1/R2: interação pendente', () => {
  it('dispara ao chegar ao ponto de acesso, uma vez', () => {
    const p = new PendingInteraction();
    p.start(ACT);
    expect(p.step(at(2.5, 6.5, false), false)).toBeNull(); // andando
    expect(p.step(at(4.5, 6.5), false)).toBe(ACT);
    expect(p.step(at(4.5, 6.5), false)).toBeNull();
  });

  it('R1: mudar de destino (chão, teclado, outro móvel) cancela; a antiga nunca dispara', () => {
    const p = new PendingInteraction();
    p.start(ACT);
    p.cancel('destination');
    expect(p.step(at(4.5, 6.5), false)).toBeNull();
    p.start(ACT);
    p.cancel('keyboard');
    expect(p.step(at(4.5, 6.5), false)).toBeNull();
    p.start(ACT);
    p.start(OTHER); // outro móvel substitui
    expect(p.step(at(4.5, 6.5), false)).toBeNull(); // parou no ponto do primeiro: nada
    expect(p.current).toBe(OTHER);
    expect(p.cancels).toMatchObject({ destination: 1, keyboard: 1 });
  });

  it('R2: com a interface pausada (editor), chegar não executa — cancela; e não volta ao fechar', () => {
    const p = new PendingInteraction();
    p.start(ACT);
    expect(p.step(at(4.5, 6.5), true)).toBeNull();
    expect(p.step(at(4.5, 6.5), false)).toBeNull();
    expect(p.cancels.paused).toBe(1);
  });

  it('parou longe (caminho bloqueado): desiste depois da folga de início (multiplayer)', () => {
    const p = new PendingInteraction(0.25);
    p.start(ACT);
    expect(p.step(at(1.5, 1.5, true, 0.1), false)).toBeNull(); // o andar ainda vai começar
    expect(p.current).toBe(ACT);
    expect(p.step(at(1.5, 1.5, true, 0.3), false)).toBeNull();
    expect(p.current).toBeNull();
    expect(p.cancels.stuck).toBe(1);
  });
});
