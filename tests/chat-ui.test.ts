// P1.3a — regras da interface do chat, sem navegador: histórico da sessão (50), eco sem duplicar,
// silenciamento local, teclado (Enter/Esc), limitador de cortesia e trava do movimento ao digitar.
import { describe, expect, it } from 'vitest';
import { ChatLimiter, ChatModel, HISTORY_MAX, chatKey, failureText, isControlTarget, isTypingTarget } from '../src/ui/chat-model';
import { CHAT_LIMITS, CHAT_SLOW } from '../src/net/chat-text';
import { InputController } from '../src/input/input';
import type { Vec2 } from '../src/core/iso';

const msg = (id: string, from: string, text: string, self = false) => ({ id, from, name: from.toUpperCase(), text, ts: 1000, self });

describe('ChatModel', () => {
  it('guarda só as últimas 50 da sessão; ids repetidos não duplicam', () => {
    const m = new ChatModel();
    for (let i = 0; i < 70; i++) m.receive(msg(`e-${i}`, 'bia', `m${i}`));
    expect(m.entries).toHaveLength(HISTORY_MAX);
    expect(m.entries[0].text).toBe('m20');
    expect(m.receive(msg('e-69', 'bia', 'm69'))).toBeNull();
    expect(m.entries).toHaveLength(HISTORY_MAX);
  });

  it('a própria aparece na hora como "enviando" e o eco só a confirma (sem duplicar); falha mostra o motivo', () => {
    const m = new ChatModel();
    m.addOwn(1, 'ana', 'Ana', 'oi', 5);
    expect(m.entries.map((e) => e.state)).toEqual(['sending']);
    m.status(1, 'sent');
    m.receive(msg('ep-1', 'ana', 'oi', true), 1);
    expect(m.entries).toHaveLength(1);
    expect(m.entries[0]).toMatchObject({ id: 'ep-1', state: 'sent', ts: 1000 });
    m.addOwn(2, 'ana', 'Ana', 'flood', 6);
    m.status(2, 'failed', 'rate_limited');
    expect(m.entries[1]).toMatchObject({ state: 'failed', code: 'rate_limited' });
    expect(failureText('rate_limited')).not.toContain('flood'); // o aviso nunca repete o conteúdo
  });

  it('três desfechos distintos: enviada, recusada e indeterminada (nunca "enviada" sem prova)', () => {
    const m = new ChatModel();
    m.addOwn(1, 'ana', 'Ana', 'a', 1);
    m.addOwn(2, 'ana', 'Ana', 'b', 2);
    m.addOwn(3, 'ana', 'Ana', 'c', 3);
    m.status(1, 'sent');
    m.status(2, 'failed', 'chat_stale');
    m.status(3, 'unknown', 'unconfirmed');
    expect(m.entries.map((e) => `${e.state}:${e.code ?? ''}`)).toEqual(['sent:', 'failed:chat_stale', 'unknown:unconfirmed']);
    expect(failureText('chat_stale')).toBe('Não enviada (a sala recusou).');
    expect(failureText('unconfirmed')).toBe('Entrega não confirmada (a conexão caiu).');
  });

  it('silenciar esconde as mensagens da pessoa só para mim; desfazer as mostra de novo; as próprias nunca somem', () => {
    const m = new ChatModel();
    m.receive(msg('1', 'bia', 'oi'));
    m.receive(msg('2', 'caio', 'e aí'));
    m.addOwn(1, 'ana', 'Ana', 'opa', 3);
    m.mute('bia', 'BIA');
    expect(m.visible().map((e) => e.text)).toEqual(['e aí', 'opa']);
    m.receive(msg('3', 'bia', 'tô aqui'));
    expect(m.visible().map((e) => e.text)).toEqual(['e aí', 'opa']);
    expect(m.isMuted('bia')).toBe(true);
    m.unmute('bia');
    expect(m.visible().map((e) => e.text)).toEqual(['oi', 'e aí', 'opa', 'tô aqui']);
  });

  it('texto hostil fica guardado como texto (a vista usa textContent; nada é interpretado)', () => {
    const m = new ChatModel();
    const evil = '<img src=x onerror=alert(1)> <script>alert(1)</script> javascript:alert(1)';
    m.receive(msg('x', 'bia', evil));
    expect(m.entries[0].text).toBe(evil);
  });
});

describe('teclado do chat', () => {
  const k = (key: string, typing: boolean, o: { historyOpen?: boolean; blocked?: boolean; text?: string; composing?: boolean } = {}) =>
    chatKey({ key, typing, historyOpen: o.historyOpen ?? false, blocked: o.blocked ?? false, text: o.text ?? '', composing: o.composing });
  it('Enter abre/foca e envia; Enter vazio tira o foco; Esc tira o foco e, sem foco, fecha o histórico', () => {
    expect(k('Enter', false)).toBe('focus');
    expect(k('Enter', true, { text: 'oi' })).toBe('send');
    expect(k('Enter', true, { text: '   ' })).toBe('blur');
    expect(k('Escape', true)).toBe('blur');
    expect(k('Escape', false, { historyOpen: true })).toBe('close');
    expect(k('Escape', false)).toBe('none');
    expect(k('KeyW', true)).toBe('none');
  });
  it('Enter num botão ou link aciona o controle, não abre o chat', () => {
    expect(chatKey({ key: 'Enter', typing: false, historyOpen: false, blocked: false, text: '', onControl: true })).toBe('none');
    expect(isControlTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(true);
    expect(isControlTarget({ tagName: 'A' } as unknown as EventTarget)).toBe(true);
    expect(isControlTarget({ tagName: 'CANVAS' } as unknown as EventTarget)).toBe(false);
    expect(isControlTarget({ tagName: 'BODY' } as unknown as EventTarget)).toBe(false);
  });
  it('com o editor aberto ou durante composição (IME), o chat não reage', () => {
    expect(k('Enter', false, { blocked: true })).toBe('none');
    expect(k('Enter', true, { text: 'oi', composing: true })).toBe('none');
  });
  it('isTypingTarget: campos de texto sim; botões, caixas e o resto não', () => {
    expect(isTypingTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'input' } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('WASD não move o avatar enquanto o jogador digita', () => {
  it('com typing() verdadeiro, as teclas de movimento são ignoradas (e não impedem a digitação)', () => {
    const win = new EventTarget();
    const canvas = new EventTarget() as unknown as HTMLElement;
    const intents: Vec2[] = [];
    let typing = false;
    const input = new InputController({
      target: canvas, keyTarget: win, pickTile: () => ({ x: 0, y: 0 }),
      commands: { setIntent: (v) => intents.push(v), moveTo: () => {} }, typing: () => typing,
    });
    const key = (type: string, code: string) => { const e = Object.assign(new Event(type, { cancelable: true }), { code, key: '' }); win.dispatchEvent(e); return e.defaultPrevented; };
    key('keydown', 'KeyW');
    expect(intents).toHaveLength(1);
    input.release(); // o chat chama ao ganhar foco: o avatar para
    expect(intents.at(-1)).toEqual({ x: 0, y: 0 });
    typing = true;
    const prevented = key('keydown', 'KeyD');
    key('keydown', 'KeyS');
    expect(intents).toHaveLength(2); // nada novo
    expect(prevented).toBe(false); // a letra vai para o campo
    typing = false;
    key('keydown', 'KeyA');
    expect(intents).toHaveLength(3);
  });
});

describe('limitador de cortesia (espelho das fichas da sala)', () => {
  it('rajada 3, depois 1 a cada 1,5 s; respeita o modo lento e a espera dada pelo servidor', () => {
    let t = 0;
    const l = new ChatLimiter(() => t);
    for (let i = 0; i < CHAT_LIMITS.burst; i++) { expect(l.waitMs()).toBe(0); l.sent(); }
    expect(l.waitMs()).toBeGreaterThan(0);
    t += 1500;
    expect(l.waitMs()).toBe(0);
    l.sent();
    l.slowUntil = t + 60_000;
    t += 1600;
    expect(l.waitMs()).toBeGreaterThan(CHAT_SLOW.gapMs - 1700);
    t += CHAT_SLOW.gapMs;
    expect(l.waitMs()).toBe(0);
    l.slowWait(7000);
    expect(l.waitMs()).toBe(7000);
  });
});
