// Primitivos de identidade (P1.2a, ADR-0010): ids, tokens de sessão, hash, cookie e chave de rede.
// Só Web Crypto (presente no Workers e no Node): sem dependências.

const enc = new TextEncoder();
export const SESSION_COOKIE = '__Host-vz_session';
/** 30 dias; renovação deslizante (no máx. 1 gravação por dia por sessão). */
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
export const SESSION_RENEW_MS = 24 * 3600_000;

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function base32(bytes: Uint8Array): string {
  let out = '', bits = 0, v = 0;
  for (const b of bytes) {
    v = (v << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(v << (5 - bits)) & 31];
  return out;
}
function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export type Rand = (n: number) => Uint8Array;
export const cryptoRand: Rand = (n) => crypto.getRandomValues(new Uint8Array(n));

/** Id interno do usuário: 128 bits aleatórios, sem relação com nickname ou IP. */
export const newUserId = (rand: Rand = cryptoRand) => `u_${base32(rand(16))}`;
export const USER_ID_RE = /^u_[a-z2-7]{26}$/;

/** Token de sessão: 256 bits, base64url (43 caracteres). Só vive no cookie. */
export const newSessionToken = (rand: Rand = cryptoRand) => b64url(rand(32));
export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export async function sha256Hex(s: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

export async function hmacHex(secret: string, s: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(s)));
}

/** Lê o token do cookie de sessão (formato conferido; qualquer outra coisa = sem sessão). */
export function sessionTokenFrom(cookieHeader: string | null): string | null {
  if (!cookieHeader || cookieHeader.length > 4096) return null;
  for (const part of cookieHeader.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== SESSION_COOKIE) continue;
    const v = part.slice(i + 1).trim();
    return SESSION_TOKEN_RE.test(v) ? v : null;
  }
  return null;
}

/** `__Host-`: exige Secure, Path=/ e nenhum Domain (o navegador recusa o cookie se faltar algo). */
export function sessionCookie(token: string, maxAgeMs = SESSION_TTL_MS): string {
  return `${SESSION_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}
export const clearSessionCookie = () => `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;

/**
 * Chave de rede para limites: IPv4 inteiro (no CGNAT, um IP já reúne muita gente — agrupar mais
 * puniria desconhecidos), IPv6 pelo /64 (o bloco de um assinante). Nunca guardada em claro: só o
 * HMAC truncado, com segredo do servidor, e só em contadores por janela.
 */
export function netPrefix(ip: string | null): string {
  if (!ip) return 'unknown';
  if (ip.includes(':')) {
    const full = expandV6(ip);
    return full ? `v6:${full.slice(0, 4).join(':')}` : 'unknown';
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? `v4:${ip}` : 'unknown';
}
function expandV6(ip: string): string[] | null {
  const [head, tail, extra] = ip.split('::');
  if (extra !== undefined) return null;
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  if (fill < 0) return null;
  const parts = [...h, ...Array(fill).fill('0'), ...t];
  if (parts.length !== 8 || !parts.every((p) => /^[0-9a-f]{1,4}$/i.test(p))) return null;
  return parts.map((p) => p.toLowerCase().replace(/^0+(?=.)/, ''));
}
export async function netKey(secret: string, ip: string | null): Promise<string> {
  return (await hmacHex(secret, `net|${netPrefix(ip)}`)).slice(0, 16);
}
