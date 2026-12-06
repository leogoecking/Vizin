// Cliente da API de identidade (P1.2a). Sem DOM: o fetch é injetado (testável). O cookie de
// sessão é HttpOnly — o JavaScript nunca o lê; o navegador o envia sozinho na mesma origem.
import { NICK_MESSAGES, type NickError } from './nickname';

export interface Me { user: { id: string; nickname: string }; look: unknown; expiresAt: number }
export interface SignupState { signup: boolean; terms: string; turnstile?: string }

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type SessionResult =
  | { kind: 'signed_in'; me: Me }
  | { kind: 'signed_out'; state: SignupState }
  | { kind: 'unavailable' };

export async function getSession(f: Fetch): Promise<SessionResult> {
  try {
    const r = await f('/api/session', { credentials: 'same-origin', cache: 'no-store' });
    if (r.status === 200) return { kind: 'signed_in', me: (await r.json()) as Me };
    if (r.status === 401) {
      const b = (await r.json()) as Partial<SignupState>;
      return { kind: 'signed_out', state: { signup: b.signup === true, terms: String(b.terms ?? ''), ...(b.turnstile ? { turnstile: b.turnstile } : {}) } };
    }
    return { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export type SignupResult =
  | { kind: 'ok'; me: Me }
  | { kind: 'challenge'; siteKey: string }
  | { kind: 'error'; message: string; field?: 'nickname' };

const MESSAGES: Record<string, string> = {
  signup_closed: 'O cadastro está fechado no momento. Tente de novo mais tarde.',
  try_later: 'Muitas tentativas desta rede. Espere um pouco e tente de novo.',
  rate_limited: 'Muitas tentativas seguidas. Espere um pouco e tente de novo.',
  adult_required: 'É preciso declarar que você tem 18 anos ou mais.',
  terms_required: 'É preciso aceitar os termos da alpha. Recarregue a página se eles mudaram.',
  already_signed_in: 'Este navegador já tem uma sessão. Recarregue a página.',
  origin: 'Pedido recusado por segurança. Recarregue a página.',
};

export async function signup(f: Fetch, body: { nickname: string; terms: string; look?: unknown; turnstile?: string }): Promise<SignupResult> {
  let r: Response;
  try {
    r = await f('/api/session', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: body.nickname, adult: true, terms: body.terms, ...(body.look ? { look: body.look } : {}), ...(body.turnstile ? { turnstile: body.turnstile } : {}) }),
    });
  } catch {
    return { kind: 'error', message: 'Sem conexão com o servidor. Tente de novo.' };
  }
  if (r.status === 201) return { kind: 'ok', me: (await r.json()) as Me };
  let b: { error?: string; reason?: string; turnstile?: string } = {};
  try { b = await r.json(); } catch { /* corpo vazio */ }
  if (b.error === 'challenge' && b.turnstile) return { kind: 'challenge', siteKey: b.turnstile };
  if (b.error === 'nickname') {
    const reason = (b.reason ?? 'chars') as NickError | 'taken';
    return { kind: 'error', field: 'nickname', message: NICK_MESSAGES[reason] ?? NICK_MESSAGES.chars };
  }
  return { kind: 'error', message: MESSAGES[b.error ?? ''] ?? 'Não foi possível entrar agora. Tente de novo em instantes.' };
}

/** Grava a aparência na conta (o servidor saneia e não grava se nada mudou). */
export async function saveLook(f: Fetch, look: unknown): Promise<boolean> {
  try {
    const r = await f('/api/look', {
      method: 'PUT', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look }),
    });
    return r.ok;
  } catch {
    return false;
  }
}
