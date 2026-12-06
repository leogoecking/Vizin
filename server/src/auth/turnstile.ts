// Cloudflare Turnstile (gratuito), acionado só por comportamento suspeito (guard.suspicious).
// Validação no servidor: POST https://challenges.cloudflare.com/turnstile/v0/siteverify com
// secret + response (+ idempotency_key). O IP do visitante não é enviado (minimização; o campo é
// opcional). Token: uso único, validade de 300 s, até 2048 caracteres.
export const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_TOKEN_MAX = 2048;

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** Ação declarada pelo widget da tela de entrada (src/account/entry.ts). */
export const TURNSTILE_ACTION = 'signup';
/**
 * Chaves secretas de teste documentadas pela Cloudflare: respondem com hostname "example.com" e
 * sem `action`. Só com elas a conferência de hostname/ação é dispensada.
 */
export const TEST_SECRETS = new Set(['1x0000000000000000000000000000000AA', '2x0000000000000000000000000000000AA', '3x0000000000000000000000000000000AA']);

/**
 * `expect`: hostname da página que pediu o cadastro e a ação do widget. Com chave real, o token
 * precisa ter sido emitido para este hostname e para a ação de cadastro (um token de outro
 * formulário ou de outro site com a mesma chave não vale).
 */
export async function verifyTurnstile(secret: string, token: unknown, fetcher: Fetcher, idem: string, expect: { hostname: string; action: string }): Promise<boolean> {
  if (!secret || typeof token !== 'string' || token.length === 0 || token.length > TURNSTILE_TOKEN_MAX) return false;
  try {
    const body = new URLSearchParams({ secret, response: token, idempotency_key: idem });
    const r = await fetcher(SITEVERIFY, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    if (!r.ok) return false;
    const v = (await r.json()) as { success?: unknown; hostname?: unknown; action?: unknown };
    if (v.success !== true) return false;
    if (TEST_SECRETS.has(secret)) return true;
    return v.hostname === expect.hostname && v.action === expect.action;
  } catch {
    return false; // falha de rede no desafio = não verificado (fail-closed)
  }
}
