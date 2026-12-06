// Persistência local da aparência (P0.3): esquema versionado, validação de
// cada campo e recuperação segura. Sem backend: o armazenamento é injetado
// (localStorage no navegador, um Map nos testes). Lógica pura.
import { catalog as production, equip, validateLook } from './outfit';
import { defaultLook } from './looks';
import type { Catalog, EquippedItem, Look, Slot } from './types';

export const STORAGE_KEY = 'vizin.avatar';
export const LOOK_SCHEMA = 'vizin.avatar-look/1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SavedLook {
  schema: typeof LOOK_SCHEMA;
  /** Esquema do catálogo em que a aparência foi salva (diagnóstico e migrações futuras). */
  catalog: string;
  savedAt: string;
  look: Look;
}

/**
 * - empty: nada salvo (look padrão)
 * - ok: carregado sem mudanças
 * - repaired: carregado com correções (itens removidos, cores trocadas, ids renomeados)
 * - reset: dado ilegível ou de esquema desconhecido (look padrão)
 */
export type LoadStatus = 'empty' | 'ok' | 'repaired' | 'reset';

export interface LoadResult {
  look: Look;
  status: LoadStatus;
  issues: string[];
}

const SLOT_ORDER: Slot[] = ['hair', 'top', 'bottom', 'shoes', 'head', 'face', 'torso', 'back'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const norm = (v: unknown) => (typeof v === 'string' ? v.toUpperCase() : '');

export function serializeLook(look: Look, c: Catalog = production, now = new Date()): string {
  const payload: SavedLook = { schema: LOOK_SCHEMA, catalog: c.schema, savedAt: now.toISOString(), look };
  return JSON.stringify(payload);
}

/** Migra versões anteriores do formato para o atual. null = desconhecido. */
function migrate(data: unknown): { look: unknown } | null {
  if (!isObj(data)) return null;
  if (data.schema === LOOK_SCHEMA) return { look: data.look };
  // v0 (protótipo P0.2): o Look salvo diretamente, sem envelope
  if (data.schema === undefined && 'items' in data && 'skin' in data) return { look: data };
  return null;
}

/** Reconstrói um look válido a partir de dados não confiáveis, registrando cada correção. */
export function sanitizeLook(raw: unknown, c: Catalog = production): { look: Look; issues: string[] } {
  const issues: string[] = [];
  const base = defaultLook(c);
  if (!isObj(raw)) return { look: base, issues: ['aparência ausente ou malformada'] };

  const body = c.bodies.find((b) => b.id === raw.body);
  if (!body) issues.push(`corpo "${String(raw.body)}" indisponível; usando ${base.body}`);
  const b = body ?? c.bodies.find((x) => x.id === base.body)!;

  const pickColor = (v: unknown, palette: string[], fallback: string, what: string) => {
    const hit = palette.find((p) => p.toUpperCase() === norm(v));
    if (!hit) issues.push(`${what} "${String(v)}" fora da paleta; usando ${fallback}`);
    return hit ?? fallback;
  };
  let look: Look = {
    body: b.id,
    skin: pickColor(raw.skin, c.palettes.skin, base.skin, 'pele'),
    hairColor: pickColor(raw.hairColor, c.palettes.hair, base.hairColor, 'cor de cabelo'),
    expression: b.expressions.includes(raw.expression as string) ? (raw.expression as string) : b.expressions[0],
    items: {},
  };
  if (look.expression !== raw.expression) issues.push(`expressão "${String(raw.expression)}" indisponível`);

  const items = isObj(raw.items) ? raw.items : {};
  if (!isObj(raw.items)) issues.push('lista de itens malformada');
  const known = new Set<string>(SLOT_ORDER);
  for (const slot of Object.keys(items)) if (!known.has(slot)) issues.push(`slot desconhecido "${slot}" ignorado`);

  for (const slot of SLOT_ORDER) {
    const eq = items[slot];
    if (eq === undefined || eq === null) continue;
    if (!isObj(eq) || typeof eq.id !== 'string') { issues.push(`item malformado em ${slot}`); continue; }
    let id = eq.id;
    if (c.aliases?.[id]) { issues.push(`${id} agora é ${c.aliases[id]}`); id = c.aliases[id]; }
    const it = c.items.find((i) => i.id === id);
    if (!it) { issues.push(`item "${id}" não existe mais no catálogo`); continue; }
    if (it.slot !== slot) { issues.push(`${id} estava no slot errado (${slot})`); }
    if (look.items[it.slot]) continue;
    const r = equip(look, id, c);
    if (r.error) { issues.push(`${it.name} removido: ${r.error}`); continue; }
    // cores salvas, se ainda existirem na paleta do canal
    const colors: EquippedItem['colors'] = { ...r.look.items[it.slot]!.colors };
    const saved = isObj(eq.colors) ? eq.colors : {};
    for (const ch of ['primary', 'secondary'] as const) {
      const def = it.colors?.[ch];
      if (!def || saved[ch] === undefined) continue;
      colors[ch] = pickColor(saved[ch], c.palettes[def.palette] ?? [], def.default, `cor ${ch} de ${it.name}`);
    }
    look = { ...r.look, items: { ...r.look.items, [it.slot]: { id, colors } } };
  }

  // slots obrigatórios: completa com o item padrão compatível
  for (const slot of c.requiredSlots ?? []) {
    if (look.items[slot]) continue;
    const options = c.items.filter((i) => i.slot === slot && i.bodies.includes(look.body));
    const fallback = options.find((i) => !equip(look, i.id, c).error);
    if (fallback) { look = equip(look, fallback.id, c).look; issues.push(`${slot} ausente; usando ${fallback.name}`); }
  }

  const left = validateLook(look, c);
  if (left.length) return { look: base, issues: [...issues, ...left, 'aparência inválida; usando a padrão'] };
  return { look, issues };
}

export function parseSavedLook(text: string | null, c: Catalog = production): LoadResult {
  if (text === null || text === '') return { look: defaultLook(c), status: 'empty', issues: [] };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { look: defaultLook(c), status: 'reset', issues: ['dado salvo ilegível (JSON inválido)'] };
  }
  const m = migrate(data);
  if (!m) {
    const schema = isObj(data) ? String(data.schema) : typeof data;
    return { look: defaultLook(c), status: 'reset', issues: [`formato desconhecido (${schema})`] };
  }
  const { look, issues } = sanitizeLook(m.look, c);
  const migrated = isObj(data) && data.schema !== LOOK_SCHEMA;
  if (migrated) issues.unshift('formato antigo migrado');
  const reset = issues.includes('aparência inválida; usando a padrão') || issues[issues.length - 1] === 'aparência ausente ou malformada';
  return { look, status: reset ? 'reset' : issues.length ? 'repaired' : 'ok', issues };
}

export function loadLook(storage: StorageLike | null, c: Catalog = production): LoadResult {
  let text: string | null = null;
  try {
    text = storage?.getItem(STORAGE_KEY) ?? null;
  } catch (e) {
    return { look: defaultLook(c), status: 'reset', issues: [`armazenamento indisponível: ${(e as Error).message}`] };
  }
  return parseSavedLook(text, c);
}

export function saveLook(storage: StorageLike | null, look: Look, c: Catalog = production, now = new Date()): { ok: boolean; error: string | null } {
  const errs = validateLook(look, c);
  if (errs.length) return { ok: false, error: `aparência inválida: ${errs[0]}` };
  if (!storage) return { ok: false, error: 'armazenamento local indisponível' };
  try {
    storage.setItem(STORAGE_KEY, serializeLook(look, c, now));
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: `não foi possível salvar: ${(e as Error).message}` };
  }
}

/** localStorage, se acessível (modo privado/iframes podem bloquear). */
export function browserStorage(): StorageLike | null {
  try {
    const s = (globalThis as { localStorage?: StorageLike }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}
