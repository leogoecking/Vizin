// Admissão temporária da P1.0 (staging fechado; não é a autenticação final — ADR-0006).
// Cada jogador recebe um token próprio, assinado com HMAC-SHA-256 por um segredo que só existe
// como Worker Secret (staging) ou em .dev.vars (local, fora do git):
//
//   v1.<id>.<exp>.<sig>     id = [a-z0-9-]{2,24}; exp = segundos Unix; sig = base64url(HMAC(segredo, "v1.<id>.<exp>"))
//
// O token viaja no subprotocolo do WebSocket (nunca na URL: não cai em logs de acesso nem no
// histórico). Identidades distintas por jogador; revogar = trocar o segredo ou deixar expirar.

export interface Identity { id: string; name: string; net?: string }

const enc = new TextEncoder();
const ID = /^[a-z0-9-]{2,24}$/;
export const TOKEN_RE = /^v1\.([a-z0-9-]{2,24})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

function b64url(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/** Emite um token (ferramenta do proprietário e testes). */
export async function mintToken(secret: string, id: string, exp: number): Promise<string> {
  if (!ID.test(id)) throw new Error('id inválido: use [a-z0-9-]{2,24}');
  const body = `v1.${id}.${Math.floor(exp)}`;
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Verifica o token (tempo constante via crypto.subtle.verify). null = não autorizado. */
export async function verifyToken(secret: string, token: string, nowSec: number): Promise<Identity | null> {
  if (!secret || secret.length < 32) return null; // segredo ausente ou fraco: ninguém entra
  const m = TOKEN_RE.exec(token);
  if (!m) return null;
  const [, id, exp, sig] = m;
  if (Number(exp) < nowSec) return null;
  const ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(sig) as BufferSource, enc.encode(`v1.${id}.${exp}`));
  return ok ? { id, name: id } : null;
}

/** Extrai o token do cabeçalho Sec-WebSocket-Protocol ("vizin.v1, vz.<token>"). */
export function tokenFromProtocols(header: string | null, subprotocol: string, prefix: string): { ok: boolean; token: string | null } {
  if (!header) return { ok: false, token: null };
  const parts = header.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.includes(subprotocol)) return { ok: false, token: null };
  const t = parts.find((p) => p.startsWith(prefix));
  return { ok: true, token: t ? t.slice(prefix.length) : null };
}
