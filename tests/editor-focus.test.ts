// Regressão (hardening P0.3): o editor recria os controles com replaceChildren a
// cada mudança, e o nó focado era descartado (foco caía no <body>, fora do diálogo).
import { describe, expect, it } from 'vitest';
import { pickFocus, trapTab, type FocusCandidate } from '../src/editor/focus';

const c = (key: string, group: string | null, checked = false): FocusCandidate => ({ key, group, checked });

describe('restauração de foco após redesenhar', () => {
  const items = [c('item:top:top.hoodie', 'item:top', true), c('item:top:top.tee', 'item:top'), c('tab:clothes', 'tabs', true)];

  it('volta ao mesmo controle recriado (item, cor, aba, alternador)', () => {
    expect(pickFocus({ key: 'item:top:top.tee', group: 'item:top' }, items)).toBe('item:top:top.tee');
    expect(pickFocus({ key: 'tab:clothes', group: 'tabs' }, items)).toBe('tab:clothes');
  });

  it('se o controle sumiu, vai para o marcado do mesmo grupo', () => {
    // ex.: a cor escolhida não existe na paleta do novo item
    const sw = [c('sw:top:primary:#E88B80', 'sw:top:primary'), c('sw:top:primary:#76CED4', 'sw:top:primary', true)];
    expect(pickFocus({ key: 'sw:top:primary:#FFFFFF', group: 'sw:top:primary' }, sw)).toBe('sw:top:primary:#76CED4');
  });

  it('sem marcado no grupo, o primeiro do grupo', () => {
    expect(pickFocus({ key: 'x:9', group: 'x' }, [c('x:1', 'x'), c('x:2', 'x')])).toBe('x:1');
  });

  it('grupo inteiro sumiu (ex.: botão de correção usado) -> null, o editor usa o destino padrão', () => {
    expect(pickFocus({ key: 'fix', group: null }, items)).toBeNull();
    expect(pickFocus({ key: 'sw:head:primary:#E88B80', group: 'sw:head:primary' }, items)).toBeNull();
  });
});

describe('Tab fica dentro do editor', () => {
  it('do último vai ao primeiro; Shift+Tab do primeiro vai ao último', () => {
    expect(trapTab(5, 4, false)).toBe(0);
    expect(trapTab(5, 0, true)).toBe(4);
  });
  it('no meio, deixa o navegador seguir a ordem', () => {
    expect(trapTab(5, 2, false)).toBeNull();
    expect(trapTab(5, 2, true)).toBeNull();
  });
  it('foco fora da lista (ex.: no <body>) é puxado de volta para o diálogo', () => {
    expect(trapTab(5, -1, false)).toBe(0);
    expect(trapTab(5, -1, true)).toBe(4);
  });
  it('lista vazia não quebra', () => {
    expect(trapTab(0, -1, false)).toBeNull();
  });
});
