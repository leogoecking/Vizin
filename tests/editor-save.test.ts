// Regressão (hardening P0.3): salvar com o armazenamento indisponível. Antes, a
// aparência era aplicada ao jogador, mas o estado "salvo" do editor não mudava;
// ao fechar, o editor devolvia o visual anterior e desfazia a troca da sessão.
import { describe, expect, it } from 'vitest';
import { canSave, commitSave, initState, isDirty, isUnpersisted, restore, setSkin, type PersistResult } from '../src/editor/state';
import { defaultLook } from '../src/avatar/looks';
import { loadLook, saveLook, type StorageLike } from '../src/avatar/persistence';
import type { Look } from '../src/avatar/types';

/** Armazenamento que falha na escrita (cota cheia, modo privado etc.) até ser "consertado". */
function flakyStorage() {
  const data = new Map<string, string>();
  const st = {
    broken: true,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (st.broken) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  };
  return st;
}

/** O que o main.ts faz no onSave: aplica ao jogador e tenta gravar. */
function session(storage: StorageLike | null) {
  const s = { player: defaultLook() as Look, persisted: defaultLook() as Look };
  const onSave = (look: Look): PersistResult => {
    s.player = look;
    const r = saveLook(storage, look);
    if (!r.ok) return { ok: false, error: r.error! };
    s.persisted = look;
    return { ok: true };
  };
  return { s, onSave };
}

describe('salvar com armazenamento indisponível', () => {
  it('a aparência fica aplicada no estado do editor, e não só no jogador', () => {
    const st = flakyStorage();
    const { s, onSave } = session(st);
    let e = setSkin(initState(s.player), '#4A2C1E');
    e = commitSave(e, onSave);

    expect(e.applied.skin).toBe('#4A2C1E'); // o que o editor devolve ao fechar (onClose(applied))
    expect(s.player.skin).toBe('#4A2C1E');
    expect(e.persisted.skin).toBe(defaultLook().skin); // nada foi gravado
    expect(e.message?.kind).toBe('warn');
    expect(e.message?.text).toMatch(/aplicado nesta sessão/);
    expect(e.message?.text).toMatch(/QuotaExceededError/);
    expect(isDirty(e)).toBe(false); // não há rascunho pendente
    expect(isUnpersisted(e)).toBe(true);
    expect(canSave(e)).toBe(true); // dá para tentar gravar de novo
    expect(loadLook(st).status).toBe('empty'); // recarregar volta ao padrão
  });

  it('"desfazer mudanças" volta à aparência aplicada, não à gravada', () => {
    const { onSave } = session(null);
    const e = commitSave(setSkin(initState(defaultLook()), '#4A2C1E'), onSave);
    expect(restore(setSkin(e, '#F6D7C3')).draft.skin).toBe('#4A2C1E');
  });

  it('reabrir o editor na mesma sessão mantém a pendência de gravação', () => {
    const st = flakyStorage();
    const { s, onSave } = session(st);
    commitSave(setSkin(initState(s.player), '#4A2C1E'), onSave);
    const reopened = initState(s.player, s.persisted);
    expect(reopened.draft.skin).toBe('#4A2C1E');
    expect(isDirty(reopened)).toBe(false);
    expect(canSave(reopened)).toBe(true);
  });

  it('tentar de novo quando o armazenamento volta grava e limpa a pendência', () => {
    const st = flakyStorage();
    const { s, onSave } = session(st);
    let e = commitSave(setSkin(initState(s.player), '#4A2C1E'), onSave);
    st.broken = false;
    e = commitSave(e, onSave);
    expect(e.message?.kind).toBe('ok');
    expect(isUnpersisted(e)).toBe(false);
    expect(canSave(e)).toBe(false);
    expect(loadLook(st).look.skin).toBe('#4A2C1E');
  });

  it('visual inválido não é aplicado nem gravado', () => {
    let called = false;
    const bad: Look = { ...defaultLook(), expression: 'inexistente' };
    const e = commitSave({ ...initState(defaultLook()), draft: bad }, () => { called = true; return { ok: true }; });
    expect(called).toBe(false);
    expect(e.applied).toEqual(defaultLook());
    expect(e.message?.kind).toBe('error');
  });

  it('sem nenhuma falha, aplicada = gravada', () => {
    const st = flakyStorage();
    st.broken = false;
    const { onSave } = session(st);
    const e = commitSave(setSkin(initState(defaultLook()), '#4A2C1E'), onSave);
    expect(e.message?.kind).toBe('ok');
    expect(e.applied).toEqual(e.persisted);
    expect(canSave(e)).toBe(false);
  });
});
