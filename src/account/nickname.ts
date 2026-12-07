// Nickname (P1.2a, ADR-0010): regras compartilhadas pelo cliente (aviso imediato) e pelo servidor
// (autoridade). Puro, sem DOM.
//
// - Exibição: o texto digitado em NFC, sem espaços nas pontas; 3 a 20 caracteres.
// - Alfabeto: letras latinas (com acento), dígitos, "_", "." e "-"; começa e termina em letra ou
//   dígito; sem dois separadores seguidos. Só escrita latina: evita sósias de outros alfabetos
//   (o "а" cirílico no lugar do "a").
// - Unicidade: pela forma canônica — minúsculas, sem acentos e com separadores unificados — de
//   modo que "Léo_Silva", "leo.silva" e "LEO-SILVA" sejam o mesmo nickname. Garantida no banco
//   (UNIQUE em users.nickname_norm).
// - Reservados: nomes que imitam a equipe ou o sistema.

export const NICK_MIN = 3;
export const NICK_MAX = 20;

// letras latinas (com acento) e dígitos 0-9 (sem dígitos de outros sistemas de escrita)
const SHAPE = /^[\p{Script=Latin}0-9](?:[\p{Script=Latin}0-9_.-]*[\p{Script=Latin}0-9])?$/u;
const DOUBLE_SEP = /[_.-]{2}/;

/** Partes canônicas que não podem aparecer como nickname (comparação pela forma canônica). */
const RESERVED = new Set([
  'admin', 'administrador', 'adm', 'mod', 'moderador', 'moderacao', 'moderation', 'staff', 'equipe',
  'suporte', 'support', 'sistema', 'system', 'root', 'vizin', 'oficial', 'official', 'anonimo',
  'null', 'undefined', 'servidor', 'server', 'bot',
]);

export type NickError = 'length' | 'chars' | 'reserved';
export type NickResult = { ok: true; display: string; norm: string } | { ok: false; error: NickError };

/** Forma canônica para unicidade. */
export function normalizeNick(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[_.-]/g, '_');
}

export function checkNickname(raw: unknown): NickResult {
  if (typeof raw !== 'string' || raw.length > 64) return { ok: false, error: 'length' };
  const display = raw.normalize('NFC').trim();
  const len = [...display].length;
  if (len < NICK_MIN || len > NICK_MAX) return { ok: false, error: 'length' };
  // sem caracteres de compatibilidade (ligaduras, largura total): o que se vê é o que se compara
  if (display !== display.normalize('NFKC')) return { ok: false, error: 'chars' };
  if (!SHAPE.test(display) || DOUBLE_SEP.test(display)) return { ok: false, error: 'chars' };
  const norm = normalizeNick(display);
  // ligatures/compatibilidade podem mudar o tamanho na forma canônica: confere de novo
  if (norm.length < NICK_MIN || norm.length > NICK_MAX * 2 || !/^[a-z0-9_]+$/.test(norm)) return { ok: false, error: 'chars' };
  if (RESERVED.has(norm.replace(/_/g, '')) || RESERVED.has(norm)) return { ok: false, error: 'reserved' };
  return { ok: true, display, norm };
}

export const NICK_MESSAGES: Record<NickError | 'taken', string> = {
  length: `Use de ${NICK_MIN} a ${NICK_MAX} caracteres.`,
  chars: 'Use letras, números, "_", "." ou "-" (começando e terminando com letra ou número).',
  reserved: 'Esse nickname é reservado. Escolha outro.',
  taken: 'Esse nickname já está em uso. Escolha outro.',
};
