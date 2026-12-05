import { describe, expect, it } from 'vitest';
import { applyFix, chooseItem, commitSave, initState, isDirty, randomize, restore, rotate, setHairColor, setItemColor, setSkin, slotOptions, suggestFix } from '../src/editor/state';
import { defaultLook } from '../src/avatar/looks';
import { equip, validateLook } from '../src/avatar/outfit';

const curly = equip(defaultLook(), 'hair.curly').look;

describe('estado do editor', () => {
  it('opções por slot: obrigatórios sem "Nenhum", opcionais com', () => {
    expect(slotOptions(defaultLook(), 'hair').map((o) => o.id)).toEqual(['hair.short', 'hair.curly']);
    expect(slotOptions(defaultLook(), 'head').map((o) => o.id)).toEqual([null, 'head.cap']);
  });

  it('mostra o motivo da incompatibilidade antes do clique', () => {
    const cap = slotOptions(curly, 'head').find((o) => o.id === 'head.cap')!;
    expect(cap.blocked).toBe('O Cacheado volumoso ainda não tem versão para usar com Boné.');
    const withCap = equip(defaultLook(), 'head.cap').look;
    expect(slotOptions(withCap, 'hair').find((o) => o.id === 'hair.curly')!.blocked).toBe('O Cacheado volumoso ainda não tem versão para usar com Boné.');
  });

  it('escolha incompatível não altera o rascunho e oferece correção', () => {
    const s = chooseItem(initState(curly), 'head', 'head.cap');
    expect(s.draft).toEqual(curly);
    expect(s.message!.kind).toBe('error');
    expect(s.message!.text).toBe('O Cacheado volumoso ainda não tem versão para usar com Boné.');
    expect(s.message!.fix!.label).toBe('Trocar para Curto texturizado e usar Boné');
    const fixed = applyFix(s);
    expect(fixed.draft.items.head!.id).toBe('head.cap');
    expect(fixed.draft.items.hair!.id).toBe('hair.short');
    expect(validateLook(fixed.draft)).toEqual([]);
  });

  it('correção ao trocar o cabelo com boné: tira o boné (opcional)', () => {
    const fix = suggestFix(equip(defaultLook(), 'head.cap').look, 'hair.curly')!;
    expect(fix.label).toBe('Tirar Boné e usar Cacheado volumoso');
    expect(fix.look.items.head).toBeUndefined();
  });

  it('não remove item obrigatório', () => {
    const s = chooseItem(initState(defaultLook()), 'top', null);
    expect(s.draft.items.top).toBeDefined();
    expect(s.message!.kind).toBe('error');
  });

  it('mantém a cor escolhida ao trocar de peça no mesmo slot', () => {
    let s = setItemColor(initState(defaultLook()), 'top', 'primary', '#8B6FB0');
    s = chooseItem(s, 'top', 'top.jacket');
    expect(s.draft.items.top!.colors!.primary).toBe('#8B6FB0');
  });

  it('rascunho, restaurar e salvar', () => {
    let s = initState(defaultLook());
    s = setHairColor(setSkin(s, '#4A2C1E'), '#76CED4');
    expect(isDirty(s)).toBe(true);
    const r = restore(s);
    expect(r.draft).toEqual(defaultLook());
    expect(isDirty(r)).toBe(false);
    const saved = commitSave(s, () => ({ ok: true }));
    expect(saved.applied).toEqual(s.draft);
    expect(saved.persisted).toEqual(s.draft);
    expect(isDirty(saved)).toBe(false);
    expect(restore(setSkin(saved, '#F6D7C3')).draft.skin).toBe('#4A2C1E'); // restaura o último salvo
  });

  it('aleatório gera visual válido; rotação percorre as 4 direções', () => {
    let seed = 3;
    const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    let s = initState(defaultLook());
    for (let i = 0; i < 50; i++) { s = randomize(s, rand); expect(validateLook(s.draft)).toEqual([]); }
    const dirs = [s.dir];
    for (let i = 0; i < 4; i++) { s = rotate(s, 1); dirs.push(s.dir); }
    expect(dirs).toEqual(['SE', 'SW', 'NW', 'NE', 'SE']);
    expect(rotate(initState(defaultLook()), -1).dir).toBe('NE');
  });
});
