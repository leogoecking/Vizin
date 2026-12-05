import { describe, expect, it } from 'vitest';
import { LOOK_SCHEMA, STORAGE_KEY, loadLook, parseSavedLook, saveLook, serializeLook, type StorageLike } from '../src/avatar/persistence';
import { defaultLook } from '../src/avatar/looks';
import { catalog, equip, validateLook } from '../src/avatar/outfit';
import type { Catalog, Look } from '../src/avatar/types';

class MemStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}
const wrap = (look: unknown) => JSON.stringify({ schema: LOOK_SCHEMA, catalog: catalog.schema, savedAt: '2026-12-05T00:00:00.000Z', look });
const styled = (): Look => {
  let l = defaultLook();
  for (const id of ['hair.curly', 'top.jacket', 'bottom.joggers', 'face.glasses', 'torso.crossbody']) l = equip(l, id).look;
  l.items.top!.colors = { primary: '#8B6FB0', secondary: '#252B35' };
  return { ...l, skin: '#4A2C1E', hairColor: '#E88B80', expression: 'happy' };
};

describe('persistência da aparência', () => {
  it('salva e carrega sem perda (ida e volta)', () => {
    const s = new MemStorage();
    const look = styled();
    expect(saveLook(s, look, catalog, new Date('2026-12-05T12:00:00Z'))).toEqual({ ok: true, error: null });
    const saved = JSON.parse(s.getItem(STORAGE_KEY)!);
    expect(saved).toMatchObject({ schema: LOOK_SCHEMA, catalog: 'vizin.avatar-catalog/0.3', savedAt: '2026-12-05T12:00:00.000Z' });
    expect(loadLook(s)).toEqual({ look, status: 'ok', issues: [] });
  });

  it('sem nada salvo: look padrão (status empty)', () => {
    const r = loadLook(new MemStorage());
    expect(r.status).toBe('empty');
    expect(r.look).toEqual(defaultLook());
  });

  it('JSON corrompido: recupera com o look padrão', () => {
    for (const bad of ['{', 'null', '42', '"texto"', '[]', '{"schema":"vizin.avatar-look/99","look":{}}']) {
      const r = parseSavedLook(bad);
      expect(r.status, bad).toBe('reset');
      expect(r.look).toEqual(defaultLook());
      expect(r.issues.length).toBeGreaterThan(0);
    }
  });

  it('armazenamento que lança erro (modo privado/cota) não quebra', () => {
    const throwing: StorageLike = {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceededError'); },
      removeItem() {},
    };
    expect(loadLook(throwing).status).toBe('reset');
    expect(saveLook(throwing, defaultLook())).toEqual({ ok: false, error: 'não foi possível salvar: QuotaExceededError' });
    expect(saveLook(null, defaultLook()).ok).toBe(false);
  });

  it('não salva um look inválido', () => {
    const bad = { ...defaultLook(), skin: 'vermelho' };
    expect(saveLook(new MemStorage(), bad).ok).toBe(false);
  });

  it('remove itens desconhecidos e completa slots obrigatórios', () => {
    const r = parseSavedLook(wrap({ ...defaultLook(), items: { hair: { id: 'hair.mohawk' }, top: { id: 'top.hoodie' }, shoes: { id: 'shoes.sneakers' } } }));
    expect(r.status).toBe('repaired');
    expect(r.issues).toEqual(expect.arrayContaining(['item "hair.mohawk" não existe mais no catálogo', 'hair ausente; usando Curto texturizado', 'bottom ausente; usando Jeans']));
    expect(validateLook(r.look)).toEqual([]);
  });

  it('resolve ids renomeados (aliases do catálogo)', () => {
    const r = parseSavedLook(wrap({ ...defaultLook(), items: { ...defaultLook().items, hair: { id: 'hair.sidepart' } } }));
    expect(r.look.items.hair!.id).toBe('hair.short');
    expect(r.issues).toContain('hair.sidepart agora é hair.short');
  });

  it('corrige cores fora da paleta e campos com tipo errado', () => {
    const l = styled();
    const r = parseSavedLook(wrap({ ...l, skin: '#123456', hairColor: 7, expression: 'angry', items: { ...l.items, top: { id: 'top.jacket', colors: { primary: '#000000', secondary: '#252b35' } } } }));
    expect(r.status).toBe('repaired');
    expect(r.look.skin).toBe(defaultLook().skin);
    expect(r.look.hairColor).toBe(defaultLook().hairColor);
    expect(r.look.expression).toBe('neutral');
    expect(r.look.items.top!.colors).toEqual({ primary: '#203B46', secondary: '#252B35' }); // cor válida mantida (normalizada)
  });

  it('remove combinações incompatíveis salvas (cacheado + boné)', () => {
    const r = parseSavedLook(wrap({ ...styled(), items: { ...styled().items, head: { id: 'head.cap' } } }));
    expect(r.look.items.head).toBeUndefined();
    expect(r.issues.some((m) => m.startsWith('Boné removido'))).toBe(true);
    expect(validateLook(r.look)).toEqual([]);
  });

  it('corpo de proposta histórica (ex.: "d") cai no corpo de produção', () => {
    const r = parseSavedLook(wrap({ ...defaultLook(), body: 'd' }));
    expect(r.look.body).toBe('urban');
    expect(r.status).toBe('repaired');
  });

  it('migra o formato v0 (look sem envelope)', () => {
    const r = parseSavedLook(JSON.stringify(styled()));
    expect(r.status).toBe('repaired');
    expect(r.issues[0]).toBe('formato antigo migrado');
    expect(r.look).toEqual(styled());
  });

  it('ignora campos e slots desconhecidos (versões futuras)', () => {
    const r = parseSavedLook(wrap({ ...styled(), mood: 'chill', items: { ...styled().items, wrist: { id: 'wrist.watch' } } }));
    expect(r.look).toEqual(styled());
    expect(r.issues).toContain('slot desconhecido "wrist" ignorado');
  });

  it('item removido de uma versão futura do catálogo some sem quebrar', () => {
    const smaller = structuredClone(catalog) as Catalog;
    smaller.items = smaller.items.filter((i) => i.id !== 'torso.crossbody');
    const r = parseSavedLook(serializeLook(styled()), smaller);
    expect(r.look.items.torso).toBeUndefined();
    expect(r.status).toBe('repaired');
  });
});
