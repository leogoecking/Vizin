// Regras do seletor de emojis do chat (P1.3a). Puro, sem DOM: inserção na posição do cursor
// respeitando o limite de 200 caracteres (grafemas) e o teto bruto do fio, e a lista de recentes
// guardada no navegador (validada contra o catálogo local). A vista fica em emoji-picker.ts.
import { CHAT_MAX, CHAT_WIRE_MAX, graphemeCount } from '../net/chat-text';
import { EMOJI_SET } from './emoji-data';

export const RECENT_MAX = 24;
export const RECENT_KEY = 'vz.chat.emojiRecent';

export type InsertResult = { ok: true; value: string; caret: number } | { ok: false; reason: 'too_long' };

/**
 * Insere `emoji` no lugar da seleção [start, end) (cursor quando iguais), preservando o resto do
 * texto. Recusa se passar de CHAT_MAX grafemas ou do teto bruto (o campo nunca vira mensagem inválida).
 */
export function insertEmoji(value: string, start: number | null, end: number | null, emoji: string): InsertResult {
  const len = value.length;
  let a = start ?? len;
  let b = end ?? a;
  a = Math.max(0, Math.min(len, a));
  b = Math.max(a, Math.min(len, b));
  const next = value.slice(0, a) + emoji + value.slice(b);
  if (graphemeCount(next) > CHAT_MAX || next.length > CHAT_WIRE_MAX) return { ok: false, reason: 'too_long' };
  return { ok: true, value: next, caret: a + emoji.length };
}

/** Armazenamento mínimo (localStorage no navegador; um Map nos testes). Pode falhar (modo privado). */
export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** Usados recentemente: só neste navegador, no máximo RECENT_MAX, o mais novo primeiro. */
export class EmojiRecents {
  private list: string[];

  constructor(private readonly store: KeyValue | null) {
    this.list = EmojiRecents.read(store);
  }

  /** Lê e confere: só strings do catálogo, sem repetir (dado local adulterado vira lista vazia ou menor). */
  static read(store: KeyValue | null): string[] {
    try {
      const raw = store?.getItem(RECENT_KEY);
      const v: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(v)) return [];
      const out: string[] = [];
      for (const e of v) if (typeof e === 'string' && EMOJI_SET.has(e) && !out.includes(e)) out.push(e);
      return out.slice(0, RECENT_MAX);
    } catch { return []; }
  }

  get items(): readonly string[] { return this.list; }

  use(emoji: string): void {
    if (!EMOJI_SET.has(emoji)) return;
    this.list = [emoji, ...this.list.filter((e) => e !== emoji)].slice(0, RECENT_MAX);
    try { this.store?.setItem(RECENT_KEY, JSON.stringify(this.list)); } catch { /* sem armazenamento: vale só nesta página */ }
  }
}

/** Próximo índice na grade com as setas (Home/End também); null = tecla não é de navegação. */
export function gridMove(key: string, index: number, count: number, cols: number): number | null {
  if (count <= 0) return null;
  const c = Math.max(1, cols);
  switch (key) {
    case 'ArrowRight': return Math.min(count - 1, index + 1);
    case 'ArrowLeft': return Math.max(0, index - 1);
    case 'ArrowDown': return index + c < count ? index + c : index;
    case 'ArrowUp': return index - c >= 0 ? index - c : index;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}
