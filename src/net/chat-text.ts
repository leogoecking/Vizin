// Texto do chat público (P1.3a). Puro, compartilhado por cliente e servidor: o servidor é quem
// decide (o cliente só antecipa a mesma regra para não enviar o que seria recusado).
//
// Texto puro: nada aqui interpreta HTML, Markdown ou links — quem desenha usa `textContent` ou o
// texto do canvas. A limpeza tira o que serve para enganar a leitura (controles, marcas de
// direção, caracteres invisíveis, "zalgo") e não mexe em emojis Unicode (ZWJ, seletores de
// variação, modificadores de tom e bandeiras de subdivisão continuam).

/** Máximo de caracteres visíveis (grafemas) por mensagem (PRD RF-30). */
export const CHAT_MAX = 200;
/** Teto bruto no fio (unidades UTF-16): cabe nos 2 KB por mensagem mesmo com emojis compostos. */
export const CHAT_WIRE_MAX = 600;
/**
 * Limites (orçamento §5, segurança §9), fonte única: a sala aplica (autoritativo) e o cliente oficial
 * espelha por cortesia, para não mandar o que seria recusado. Taxas em mensagens/s.
 */
export const CHAT_LIMITS = {
  /** 1 a cada 1,5 s, rajada 3. */
  rate: 1 / 1.5, burst: 3,
  /** Sustentado: 20/min, com folga de 10. */
  minRate: 20 / 60, minBurst: 10,
} as const;
/** Modo lento automático: > 30 mensagens/min na sala → 1 a cada 10 s por pessoa, por ≥ 60 s. */
export const CHAT_SLOW = { trigger: 30, windowMs: 60_000, gapMs: 10_000, holdMs: 60_000 } as const;
/** Marcas combinantes seguidas aceitas por caractere-base (o resto é "zalgo"). */
const MAX_MARKS = 3;

export type ChatTextError = 'chat_empty' | 'chat_too_long' | 'chat_invalid';
export type ChatText = { ok: true; text: string } | { ok: false; code: ChatTextError };

// Formatação invisível (Cf), exceto o ZWJ (U+200D, emojis compostos) e os caracteres de tag
// (bandeiras de subdivisão, tratados à parte). Inclui as marcas bidi (U+202A–202E, U+2066–2069,
// U+200E/200F, U+061C), zero-width (U+200B, U+2060…), BOM e hífen suave.
const FORMAT = /(?![‍\u{E0020}-\u{E007F}])\p{Cf}/gu;
/** Bandeira de subdivisão válida: 🏴 + tags a–z/0–9 + terminador. Tags fora disso escondem texto. */
const FLAG = /\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{2,7}\u{E007F}/gu;
const TAGS = /[\u{E0020}-\u{E007F}]/gu;
/** Controles (Cc), substitutos soltos (Cs) e uso privado (Co). */
const CONTROL = /[\p{Cc}\p{Cs}\p{Co}]/gu;
/** "Brancos" que não são espaço para o Unicode e servem para mandar mensagem vazia. */
const BLANKS = /[ᅟᅠㅤﾠ⠀]/gu;
const ZALGO = new RegExp(`(\\p{M}{${MAX_MARKS}})\\p{M}+`, 'gu');

let segmenter: Intl.Segmenter | null | undefined;
/** Caracteres visíveis (grafemas); sem `Intl.Segmenter`, conta pontos de código (mais estrito). */
export function graphemeCount(text: string): number {
  if (segmenter === undefined) segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('pt', { granularity: 'grapheme' }) : null;
  if (!segmenter) return [...text].length;
  let n = 0;
  for (const _ of segmenter.segment(text)) n++;
  return n;
}

/** Limpa e valida o texto de uma mensagem. Idempotente: limpar o já limpo não muda nada. */
export function cleanChatText(raw: unknown): ChatText {
  if (typeof raw !== 'string') return { ok: false, code: 'chat_invalid' };
  if (raw.length > CHAT_WIRE_MAX) return { ok: false, code: 'chat_too_long' };
  const flags: string[] = [];
  let s = raw.normalize('NFC')
    .replace(/\s/gu, ' ') // quebras de linha e tabulações viram espaço antes de tirar controles
    .replace(CONTROL, '') // inclui o uso privado: os marcadores abaixo não podem vir de fora
    .replace(FLAG, (f) => `\u{F0000}${flags.push(f) - 1}\u{F0001}`) // protege as bandeiras
    .replace(TAGS, '')
    .replace(FORMAT, '')
    .replace(/\u{F0000}(\d+)\u{F0001}/gu, (_, i: string) => flags[Number(i)] ?? '')
    .replace(BLANKS, ' ')
    .replace(ZALGO, '$1')
    .replace(/ {2,}/g, ' ')
    .trim();
  s = s.normalize('NFC');
  if (!s) return { ok: false, code: 'chat_empty' };
  if (graphemeCount(s) > CHAT_MAX) return { ok: false, code: 'chat_too_long' };
  return { ok: true, text: s };
}

/** Duração do balão (ms), proporcional ao tamanho: ~4 s para "oi", até 10 s para 200 caracteres. */
export function bubbleMs(text: string): number {
  return Math.round(Math.min(10_000, Math.max(4000, 2500 + graphemeCount(text) * 45)));
}
