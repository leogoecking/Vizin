// Estado da interface do chat (P1.3a). Puro, sem DOM: histórico da sessão, silenciamento local,
// limitador de cortesia e decisão de teclado. A vista (src/ui/chat.ts) só desenha isto com
// textContent; os testes (tests/chat-ui.test.ts) exercitam as regras sem navegador.
import { CHAT_LIMITS, CHAT_SLOW } from '../net/chat-text';
import type { ChatMessage, ChatState } from '../net/session';

/** Histórico das últimas 50 mensagens da sessão (PRD RF-30). */
export const HISTORY_MAX = 50;

/** `unknown`: sem prova de entrega nem de recusa (nunca mostrada como enviada). */
export type EntryState = ChatState;
export interface ChatEntry {
  /** Chave estável para a vista: id do servidor ou "l<local>" para as próprias ainda sem eco. */
  key: string;
  id?: string;
  local?: number;
  from: string;
  name: string;
  text: string;
  /** Horário: do servidor quando houver; o local só enquanto a própria não tem eco. */
  ts: number;
  self: boolean;
  state: EntryState;
  code?: string;
}

/** Texto curto do motivo de uma recusa (nunca repete o conteúdo da mensagem). */
export function failureText(code: string | undefined, waitMs?: number): string {
  const secs = waitMs ? Math.max(1, Math.ceil(waitMs / 1000)) : 0;
  switch (code) {
    case 'rate_limited': return 'Calma aí — mensagens rápidas demais.';
    case 'slow_mode': return secs ? `Modo lento: espere ${secs} s.` : 'Modo lento: 1 mensagem a cada 10 s.';
    case 'chat_blocked': return 'Mensagem recusada pelas regras da sala.';
    case 'chat_too_long': return 'Mensagem longa demais (até 200 caracteres).';
    case 'chat_empty': return 'Mensagem vazia.';
    case 'not_sent': return 'Não enviada (a conexão caiu).';
    case 'chat_stale': return 'Não enviada (a sala recusou).';
    case 'chat_unknown':
    case 'unconfirmed': return 'Entrega não confirmada (a conexão caiu).';
    case 'offline': return 'Sem conexão agora.';
    default: return 'Não enviada.';
  }
}

export class ChatModel {
  entries: ChatEntry[] = [];
  /** Silenciados nesta sessão (id → nickname): só para mim, some ao recarregar (segurança §7). */
  readonly muted = new Map<string, string>();
  private readonly ids = new Set<string>();
  /** Muda a cada alteração (a vista redesenha só quando muda). */
  version = 0;

  /** A própria, mostrada na hora (local-first) como "enviando". */
  addOwn(local: number, from: string, name: string, text: string, now: number): ChatEntry {
    const e: ChatEntry = { key: `l${local}`, local, from, name, text, ts: now, self: true, state: 'sending' };
    this.push(e);
    return e;
  }

  /** Mensagem difundida pelo servidor; `local` = eco da própria (atualiza a entrada, sem duplicar). */
  receive(msg: ChatMessage, local?: number): ChatEntry | null {
    if (this.ids.has(msg.id)) return null;
    this.ids.add(msg.id);
    const own = local !== undefined ? this.entries.find((e) => e.local === local) : undefined;
    if (own) {
      Object.assign(own, { id: msg.id, ts: msg.ts, text: msg.text, name: msg.name, state: 'sent' as const, code: undefined });
      this.version++;
      return own;
    }
    const e: ChatEntry = { key: msg.id, id: msg.id, from: msg.from, name: msg.name, text: msg.text, ts: msg.ts, self: msg.self, state: 'sent' };
    this.push(e);
    return e;
  }

  status(local: number, state: EntryState, code?: string): ChatEntry | null {
    const e = this.entries.find((x) => x.local === local);
    if (!e) return null;
    e.state = state;
    e.code = state === 'failed' || state === 'unknown' ? code : undefined;
    this.version++;
    return e;
  }

  /** Tira uma própria que falhou (a pessoa vai reenviar: a reenviada entra como nova). */
  remove(key: string): void {
    const n = this.entries.length;
    this.entries = this.entries.filter((e) => e.key !== key);
    if (this.entries.length !== n) this.version++;
  }

  mute(id: string, name: string): void { this.muted.set(id, name); this.version++; }
  unmute(id: string): void { if (this.muted.delete(id)) this.version++; }
  isMuted(id: string): boolean { return this.muted.has(id); }

  /** O que aparece: tudo menos os silenciados (as mensagens continuam guardadas: desfazer as mostra). */
  visible(): ChatEntry[] { return this.entries.filter((e) => e.self || !this.muted.has(e.from)); }

  private push(e: ChatEntry): void {
    this.entries.push(e);
    while (this.entries.length > HISTORY_MAX) {
      const old = this.entries.shift()!;
      if (old.id) this.ids.delete(old.id);
    }
    this.version++;
  }
}

/**
 * Limitador de cortesia: espelha as fichas da sala (CHAT_LIMITS) e o modo lento, para o cliente
 * oficial não mandar o que seria recusado. Não é proteção — a sala decide.
 */
export class ChatLimiter {
  private tokens: number = CHAT_LIMITS.burst;
  private minTokens: number = CHAT_LIMITS.minBurst;
  private at = -Infinity;
  private lastSent = -Infinity;
  /** Modo lento ativo até (relógio local). */
  slowUntil = -Infinity;

  constructor(private readonly now: () => number) {}

  private refill(t: number): void {
    const dt = this.at === -Infinity ? 0 : Math.max(0, t - this.at) / 1000;
    this.tokens = Math.min(CHAT_LIMITS.burst, this.tokens + CHAT_LIMITS.rate * dt);
    this.minTokens = Math.min(CHAT_LIMITS.minBurst, this.minTokens + CHAT_LIMITS.minRate * dt);
    this.at = t;
  }

  /** 0 = pode enviar agora; senão, ms até poder. */
  waitMs(): number {
    const t = this.now();
    this.refill(t);
    const need = (have: number, rate: number) => (have >= 1 ? 0 : ((1 - have) / rate) * 1000);
    let w = Math.max(need(this.tokens, CHAT_LIMITS.rate), need(this.minTokens, CHAT_LIMITS.minRate));
    if (t < this.slowUntil) w = Math.max(w, this.lastSent + CHAT_SLOW.gapMs - t);
    return Math.max(0, Math.ceil(w));
  }

  sent(): void {
    const t = this.now();
    this.refill(t);
    this.tokens = Math.max(0, this.tokens - 1);
    this.minTokens = Math.max(0, this.minTokens - 1);
    this.lastSent = t;
  }

  /** O servidor recusou por ficha: zera as locais (ele sabe melhor). */
  limited(): void { this.refill(this.now()); this.tokens = 0; }
  /** O servidor recusou por modo lento com espera: respeita a espera dele. */
  slowWait(waitMs: number): void { const t = this.now(); this.slowUntil = Math.max(this.slowUntil, t + waitMs); this.lastSent = t + waitMs - CHAT_SLOW.gapMs; }
}

export type ChatKeyAction = 'none' | 'focus' | 'send' | 'blur' | 'close';

/**
 * Teclado do chat: Enter abre/foca e envia; Esc tira o foco e, sem foco, fecha o histórico. Com o
 * editor ou outro diálogo aberto, o chat não reage. Enter com o campo vazio só tira o foco.
 */
export function chatKey(e: { key: string; typing: boolean; historyOpen: boolean; blocked: boolean; text: string; composing?: boolean; onControl?: boolean }): ChatKeyAction {
  if (e.blocked || e.composing) return 'none'; // composição (IME) usa Enter para confirmar
  // Enter num botão ou link aciona o próprio controle (acessibilidade): só abre o chat a partir do mundo
  if (e.key === 'Enter') return !e.typing ? (e.onControl ? 'none' : 'focus') : e.text.trim() ? 'send' : 'blur';
  if (e.key === 'Escape') return e.typing ? 'blur' : e.historyOpen ? 'close' : 'none';
  return 'none';
}

export { isTypingTarget } from '../input/input';

/** O alvo é um controle que usa Enter por conta própria (botão, link, campo, resumo)? */
export function isControlTarget(t: EventTarget | null): boolean {
  const el = t as { tagName?: unknown; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return ['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY'].includes(el.tagName.toUpperCase()) || !!el.isContentEditable;
}
