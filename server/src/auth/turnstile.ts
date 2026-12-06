// Cloudflare Turnstile (gratuito), acionado só por comportamento suspeito (guard.suspicious).
// Validação no servidor: POST https://challenges.cloudflare.com/turnstile/v0/siteverify com
// secret + response (+ idempotency_key). O IP do visitante não é enviado (minimização; o campo é
// opcional). Token: uso único, validade de 300 s, até 2048 caracteres.
export const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_TOKEN_MAX = 2048;

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

export async function verifyTurnstile(secret: string, token: unknown, fetcher: Fetcher, idem: string): Promise<boolean> {
  if (!secret || typeof token !== 'string' || token.length === 0 || token.length > TURNSTILE_TOKEN_MAX) return false;
  try {
    const body = new URLSearchParams({ secret, response: token, idempotency_key: idem });
    const r = await fetcher(SITEVERIFY, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    if (!r.ok) return false;
    const v = (await r.json()) as { success?: unknown };
    return v.success === true;
  } catch {
    return false; // falha de rede no desafio = não verificado (fail-closed)
  }
}
