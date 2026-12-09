// CR.1.5 — barreira do Cloudflare Access no próprio Worker (ambiente `test`).
//
// O Access fica na borda como aplicação por *hostname* (a aplicação no nível do Worker recusa o
// upgrade de WebSocket com 403; documentação da Cloudflare, "WebSocket limitation"). Esta barreira
// é a segunda camada e FALHA FECHADA: com ACCESS_REQUIRED=1, nenhum pedido (assets, /api, /ws)
// passa sem um `Cf-Access-Jwt-Assertion` válido para a equipe e a aplicação configuradas. Assim um
// Access desligado ou mal configurado na borda não abre o ambiente.
//
// Validação (Cloudflare, "Validate JWTs"): RS256; `kid` procurado nas chaves de
// https://<equipe>.cloudflareaccess.com/cdn-cgi/access/certs; `iss` = https://<equipe>; `aud`
// contém o AUD da aplicação; `exp` no futuro; `nbf` não no futuro. Sem dependências (WebCrypto).
import type { Env } from './env';
import { json } from './http';

/** Só equipes do Cloudflare Access: a URL das chaves nunca aponta para outro host. */
const TEAM = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
/** AUD da aplicação do Access: 64 hexadecimais. */
const AUD = /^[0-9a-f]{64}$/;
/** Tolerância de relógio para `nbf`/`exp` (s). */
const SKEW_S = 30;
/** Chaves em cache por até 1 h; `kid` desconhecido força nova busca, no máximo 1 por minuto. */
const KEYS_TTL_MS = 60 * 60_000;
const REFETCH_MIN_MS = 60_000;
/** Tamanho máximo do JWT aceito (bytes). */
const MAX_JWT = 8192;

export type AccessConfig = { kind: 'off' } | { kind: 'on'; team: string; aud: string } | { kind: 'misconfigured' };

/** Lê a configuração: ACCESS_REQUIRED=1 exige equipe e AUD válidos (senão `misconfigured`, que recusa tudo). */
export function accessConfig(env: Pick<Env, 'ACCESS_REQUIRED' | 'ACCESS_TEAM_DOMAIN' | 'ACCESS_AUD'>): AccessConfig {
  if (env.ACCESS_REQUIRED !== '1') return { kind: 'off' };
  const team = (env.ACCESS_TEAM_DOMAIN ?? '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');
  const aud = (env.ACCESS_AUD ?? '').trim().toLowerCase();
  if (!TEAM.test(team) || !AUD.test(aud)) return { kind: 'misconfigured' };
  return { kind: 'on', team, aud };
}

export type FetchKeys = (url: string) => Promise<unknown>;

interface KeySet { keys: Map<string, CryptoKey>; at: number; tried: number }
const cache = new Map<string, KeySet>();

/** Só para testes: esquece as chaves em cache. */
export function resetAccessKeys(): void { cache.clear(); }

async function importKeys(body: unknown): Promise<Map<string, CryptoKey>> {
  const out = new Map<string, CryptoKey>();
  const list = (body as { keys?: unknown })?.keys;
  if (!Array.isArray(list)) return out;
  for (const k of list.slice(0, 16)) {
    const jwk = k as JsonWebKey & { kid?: unknown; alg?: unknown };
    if (typeof jwk?.kid !== 'string' || jwk.kty !== 'RSA' || (jwk.alg !== undefined && jwk.alg !== 'RS256')) continue;
    try {
      const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      out.set(jwk.kid, key);
    } catch { /* chave inválida: ignorada */ }
  }
  return out;
}

async function keyFor(team: string, kid: string, now: number, fetchKeys: FetchKeys): Promise<CryptoKey | null> {
  const url = `https://${team}/cdn-cgi/access/certs`;
  let set = cache.get(team);
  const stale = !set || now - set.at > KEYS_TTL_MS;
  const unknown = !!set && !set.keys.has(kid);
  if (stale || (unknown && now - set!.tried > REFETCH_MIN_MS)) {
    const tried = now;
    try {
      const keys = await importKeys(await fetchKeys(url));
      if (keys.size) set = { keys, at: now, tried };
      else if (set) set = { ...set, tried };
    } catch {
      if (set) set = { ...set, tried };
    }
    if (set) cache.set(team, set);
  }
  return set?.keys.get(kid) ?? null;
}

const b64url = (s: string): Uint8Array<ArrayBuffer> => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
};
const B64URL = /^[A-Za-z0-9_-]+$/;

/** Verifica o JWT do Access. `now` em ms. Nunca lança: qualquer defeito é `false`. */
export async function verifyAccessJwt(token: string, cfg: { team: string; aud: string }, now: number, fetchKeys: FetchKeys = defaultFetchKeys): Promise<boolean> {
  try {
    if (token.length > MAX_JWT) return false;
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every((p) => B64URL.test(p))) return false;
    const header = JSON.parse(new TextDecoder().decode(b64url(parts[0]))) as { alg?: unknown; kid?: unknown };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;
    const claims = JSON.parse(new TextDecoder().decode(b64url(parts[1]))) as { iss?: unknown; aud?: unknown; exp?: unknown; nbf?: unknown };
    const t = now / 1000;
    if (claims.iss !== `https://${cfg.team}`) return false;
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(cfg.aud)) return false;
    if (typeof claims.exp !== 'number' || claims.exp + SKEW_S <= t) return false;
    if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf - SKEW_S > t)) return false;
    const key = await keyFor(cfg.team, header.kid, now, fetchKeys);
    if (!key) return false;
    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), data);
  } catch {
    return false;
  }
}

async function defaultFetchKeys(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error('certs');
  return r.json();
}

/**
 * Barreira: null = segue; senão a resposta de recusa. Sem configuração válida: 503 (fechado).
 * Sem token válido: 403. Nada sai para o log além do tipo da recusa.
 */
export async function accessGate(req: Request, env: Env, now = Date.now(), fetchKeys: FetchKeys = defaultFetchKeys): Promise<Response | null> {
  const cfg = accessConfig(env);
  if (cfg.kind === 'off') return null;
  if (cfg.kind === 'misconfigured') {
    console.log(JSON.stringify({ event: 'access_misconfigured' }));
    return json({ error: 'access_unconfigured' }, 503);
  }
  const token = req.headers.get('Cf-Access-Jwt-Assertion');
  if (token && await verifyAccessJwt(token, cfg, now, fetchKeys)) return null;
  return json({ error: 'access_required' }, 403);
}
