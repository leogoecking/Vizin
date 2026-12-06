// Estado do editor de avatar (lógica pura, sem DOM): rascunho x aparência salva,
// opções por slot com motivo de incompatibilidade, correção sugerida, aleatório
// e restauração. A interface (editor.ts) só desenha este estado.
import { catalog as production, equip, incompatibility, item, unequip, validateLook } from '../avatar/outfit';
import { randomLook } from '../avatar/looks';
import type { Catalog, Dir, ItemDef, Look, Slot } from '../avatar/types';

export type Anim = 'idle' | 'walk';
export type Light = 'day' | 'night';
export type MsgKind = 'error' | 'warn' | 'info' | 'ok';

export interface Fix {
  /** Texto do botão, ex.: "Trocar para Curto texturizado e usar Boné". */
  label: string;
  look: Look;
}

export interface EditorState {
  /** Aparência aplicada ao jogador nesta sessão (o que o mundo vê). */
  applied: Look;
  /** Última aparência gravada com sucesso no armazenamento local (vale após recarregar). */
  persisted: Look;
  draft: Look;
  dir: Dir;
  anim: Anim;
  light: Light;
  message: { kind: MsgKind; text: string; fix?: Fix } | null;
}

export interface SlotOption {
  id: string | null; // null = "nenhum" (slots opcionais)
  name: string;
  selected: boolean;
  /** Motivo de incompatibilidade com o rascunho atual, ou null. */
  blocked: string | null;
}

export const DIRS: Dir[] = ['SE', 'SW', 'NW', 'NE']; // ordem de rotação (sentido horário na tela)

/** `persisted` difere de `applied` quando um salvamento anterior da sessão não chegou ao armazenamento. */
export function initState(applied: Look, persisted: Look = applied): EditorState {
  return { applied, persisted, draft: applied, dir: 'SE', anim: 'idle', light: 'day', message: null };
}

export const isRequired = (slot: Slot, c: Catalog = production) => (c.requiredSlots ?? []).includes(slot);
export const sameLook = (a: Look, b: Look) => JSON.stringify(a) === JSON.stringify(b);
export const isDirty = (s: EditorState) => !sameLook(s.applied, s.draft);
/** A aparência aplicada ainda não foi gravada (armazenamento indisponível). */
export const isUnpersisted = (s: EditorState) => !sameLook(s.applied, s.persisted);
/** Há algo a salvar: mudanças no rascunho ou uma aparência aplicada que falhou ao gravar. */
export const canSave = (s: EditorState) => isDirty(s) || isUnpersisted(s);

/** Motivo de incompatibilidade em linguagem de jogo (as regras vêm de outfit.ts). */
export function friendlyReason(look: Look, candidate: ItemDef, c: Catalog = production): string | null {
  const raw = incompatibility(look, candidate, c);
  if (!raw) return null;
  for (const eq of Object.values(look.items)) {
    if (!eq || eq.id === candidate.id) continue;
    const other = item(eq.id, c);
    if (other.slot === candidate.slot) continue;
    if (incompatibility({ ...look, items: { [other.slot]: eq } }, candidate, c) === null) continue;
    if (candidate.requiresHairVariant && other.slot === 'hair') return `O ${other.name} ainda não tem versão para usar com ${candidate.name}.`;
    if (candidate.slot === 'hair' && other.requiresHairVariant) return `O ${candidate.name} ainda não tem versão para usar com ${other.name}.`;
    return `${candidate.name} não combina com ${other.name}.`;
  }
  return raw;
}

export function slotOptions(look: Look, slot: Slot, c: Catalog = production): SlotOption[] {
  const items = c.items.filter((i) => i.slot === slot && i.bodies.includes(look.body));
  const cur = look.items[slot]?.id ?? null;
  const out: SlotOption[] = items.map((it) => ({
    id: it.id, name: it.name, selected: cur === it.id,
    blocked: cur === it.id ? null : friendlyReason(look, it, c),
  }));
  if (!isRequired(slot, c)) out.unshift({ id: null, name: 'Nenhum', selected: cur === null, blocked: null });
  return out;
}

/**
 * Correção para equipar um item incompatível: troca os itens que o bloqueiam
 * pelo primeiro compatível do mesmo slot (ou remove, se o slot for opcional).
 */
export function suggestFix(look: Look, id: string, c: Catalog = production): Fix | null {
  const it = item(id, c);
  let next = look;
  const changed: string[] = [];
  for (const [slot, eq] of Object.entries(look.items) as [Slot, { id: string }][]) {
    if (!eq || slot === it.slot) continue;
    const alone: Look = { ...look, items: { [slot]: eq } };
    if (!incompatibility(alone, it, c)) continue;
    const alt = c.items.find((o) => o.slot === slot && o.id !== eq.id && o.bodies.includes(look.body) && !incompatibility({ ...look, items: { [slot]: { id: o.id } } }, it, c));
    if (alt) { next = equip(unequip(next, slot), alt.id, c).look; changed.push(`trocar para ${alt.name}`); }
    else if (!isRequired(slot, c)) { next = unequip(next, slot); changed.push(`tirar ${item(eq.id, c).name}`); }
    else return null;
  }
  const r = equip(next, id, c);
  if (r.error || !changed.length) return null;
  const label = changed.join(' e ');
  return { label: `${label[0].toUpperCase()}${label.slice(1)} e usar ${it.name}`, look: r.look };
}

const withDraft = (s: EditorState, draft: Look, message: EditorState['message'] = null): EditorState => ({ ...s, draft, message });

export function chooseItem(s: EditorState, slot: Slot, id: string | null, c: Catalog = production): EditorState {
  if (id === null) {
    if (isRequired(slot, c)) return { ...s, message: { kind: 'error', text: 'Esse item é obrigatório.' } };
    return withDraft(s, unequip(s.draft, slot));
  }
  if (s.draft.items[slot]?.id === id) return s;
  // mantém as cores escolhidas quando o novo item usa os mesmos canais e paletas
  const prev = s.draft.items[slot];
  const r = equip(s.draft, id, c);
  if (r.error) {
    const fix = suggestFix(s.draft, id, c) ?? undefined;
    return { ...s, message: { kind: 'error', text: friendlyReason(s.draft, item(id, c), c) ?? r.error, fix } };
  }
  const it: ItemDef = item(id, c);
  const colors = { ...r.look.items[slot]!.colors };
  for (const ch of ['primary', 'secondary'] as const) {
    const old = prev?.colors?.[ch];
    if (old && it.colors?.[ch] && c.palettes[it.colors[ch]!.palette].includes(old)) colors[ch] = old;
  }
  return withDraft(s, { ...r.look, items: { ...r.look.items, [slot]: { id, colors } } });
}

export function applyFix(s: EditorState): EditorState {
  const fix = s.message?.fix;
  return fix ? withDraft(s, fix.look, { kind: 'info', text: 'Pronto: ajustamos o visual para a combinação funcionar.' }) : s;
}

export function setSkin(s: EditorState, hex: string): EditorState {
  return withDraft(s, { ...s.draft, skin: hex });
}
export function setHairColor(s: EditorState, hex: string): EditorState {
  return withDraft(s, { ...s.draft, hairColor: hex });
}
export function setExpression(s: EditorState, expr: string): EditorState {
  return withDraft(s, { ...s.draft, expression: expr });
}
export function setItemColor(s: EditorState, slot: Slot, ch: 'primary' | 'secondary', hex: string): EditorState {
  const eq = s.draft.items[slot];
  if (!eq) return s;
  return withDraft(s, { ...s.draft, items: { ...s.draft.items, [slot]: { ...eq, colors: { ...eq.colors, [ch]: hex } } } });
}

export function rotate(s: EditorState, step: 1 | -1): EditorState {
  const i = DIRS.indexOf(s.dir);
  return { ...s, dir: DIRS[(i + step + DIRS.length) % DIRS.length] };
}

export function randomize(s: EditorState, rand: () => number, c: Catalog = production): EditorState {
  return withDraft(s, randomLook(rand, c, s.draft.body), { kind: 'info', text: 'Visual sorteado. Gostou? É só salvar.' });
}

export function restore(s: EditorState): EditorState {
  return withDraft(s, s.applied, { kind: 'info', text: 'Visual anterior restaurado.' });
}

/** Resultado de gravar a aparência no armazenamento local. */
/** `text`: mensagem de sucesso específica (ex.: "salvo neste navegador; enviando para a conta"). */
export type PersistResult = { ok: true; text?: string } | { ok: false; error: string };

/**
 * Salvar = aplicar o rascunho ao jogador e tentar gravá-lo. Se a gravação falhar,
 * a aparência continua aplicada (vale na sessão, inclusive após fechar o editor),
 * mas `persisted` não muda: o botão de salvar segue disponível para tentar de novo.
 * Um visual inválido não é aplicado nem gravado (`persist` não é chamado).
 */
export function commitSave(s: EditorState, persist: (look: Look) => PersistResult): EditorState {
  if (validateLook(s.draft).length) return { ...s, message: { kind: 'error', text: 'Esse visual tem uma combinação inválida.' } };
  const r = persist(s.draft);
  if (r.ok) return { ...s, applied: s.draft, persisted: s.draft, message: { kind: 'ok', text: r.text ?? 'Visual salvo!' } };
  return {
    ...s, applied: s.draft,
    message: { kind: 'warn', text: `Visual aplicado nesta sessão, mas não foi guardado no navegador (${r.error}). Ele some ao recarregar a página.` },
  };
}
