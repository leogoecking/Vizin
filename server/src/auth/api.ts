// API de identidade (P1.2a, ADR-0010). Ativa só com AUTH_MODE=session.
//
//   GET    /api/session   → sessão atual (identidade + aparência salva) ou 401 com o estado do cadastro
//   POST   /api/session   → cadastro por nickname (18+ e termos); cria conta e sessão; cookie
//   DELETE /api/session   → logout: revoga no D1, apaga o cookie e fecha a conexão na sala
//   PUT    /api/look      → grava a aparência (saneada) da conta
//
// CSRF: métodos que alteram estado exigem Origin permitido + Content-Type application/json (corpo
// pequeno, chaves conhecidas). O cookie é SameSite=Lax e HttpOnly.
import { sanitizeLook } from '../../../src/avatar/persistence';
import { checkNickname } from '../../../src/account/nickname';
import { MP_ROOM_ID } from '../../../src/net/content';
import type { Env } from '../env';
import { json, originAllowed } from '../http';
import type { Guard, Verdict } from './guard';
import {
  clearSessionCookie, cryptoRand, netKey, newSessionToken, newUserId, sessionCookie, sessionTokenFrom, sha256Hex,
  SESSION_RENEW_MS, SESSION_TTL_MS, type Rand,
} from './primitives';
import { AuthStore, TERMS_VERSION, type SessionUser } from './store';
import { ownershipProof } from './admin';
import { TURNSTILE_ACTION, verifyTurnstile, type Fetcher } from './turnstile';

export const BODY_MAX = 2048;
export const DEFAULT_DAILY_CAP = 200;
export const DEFAULT_NET_HOURLY_CAP = 30;
/** Aparência: salvamentos por conta por dia e no total por dia (globais, atômicos no D1). */
export const DEFAULT_LOOK_ACCOUNT_DAILY = 50;
export const DEFAULT_LOOK_GLOBAL_DAILY = 10_000;

export interface AuthDeps { guard: Guard; now: () => number; rand: Rand; fetch: Fetcher }
export const defaultDeps = (guard: Guard): AuthDeps => ({ guard, now: () => Date.now(), rand: cryptoRand, fetch: (i, init) => fetch(i, init) });

export const sessionMode = (env: Env) => env.AUTH_MODE === 'session';
export const signupEnabled = (env: Env) => env.SIGNUP_ENABLED === '1';
const capOf = (raw: string | undefined, def: number) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 100_000 ? n : def;
};

/** Modo sessão sem D1 ou sem segredo forte: ninguém entra (falha fechada, ADR-0009). */
export function authReady(env: Env): boolean {
  return !!env.DB && typeof env.AUTH_SECRET === 'string' && env.AUTH_SECRET.length >= 32;
}

const ipOf = (req: Request) => req.headers.get('CF-Connecting-IP');
const limited = (v: Extract<Verdict, { ok: false }>, error = 'rate_limited') =>
  json({ error, retryAfter: Math.ceil(v.retryAfterMs / 1000) }, 429, { 'retry-after': String(Math.ceil(v.retryAfterMs / 1000)) });

export interface Resolved { user: SessionUser; idHash: string; setCookie: string | null }

/** Ações limitadas por sessão (chave = hash do cookie, calculado sem o D1). */
export type SessionAction = 'lookupSession' | 'logoutSession' | 'lookSession' | 'connectSession' | null;

export type Gate =
  | { kind: 'none' }                                   // sem cookie bem formado, ou já sabido inexistente
  | { kind: 'limited'; res: Response }
  | { kind: 'ok'; token: string; idHash: string };

/**
 * Portão antes do D1 (franquia): cookie malformado ou já sabido inexistente → 'none' sem D1;
 * depois, limite por sessão (hash do cookie) e por rede. Só então a consulta pode acontecer.
 * `netAction` = null quando a rota já limitou a rede antes (upgrade: connectNet).
 */
export async function gate(req: Request, deps: AuthDeps, net: string, action: SessionAction, netAction: 'lookupNet' | null = 'lookupNet'): Promise<Gate> {
  const token = sessionTokenFrom(req.headers.get('Cookie'));
  if (!token) return { kind: 'none' };
  const idHash = await sha256Hex(token);
  const now = deps.now();
  if (deps.guard.isMiss(idHash, now)) return { kind: 'none' };
  if (action) {
    const v = deps.guard.take(action, `s:${idHash}`, now);
    if (!v.ok) return { kind: 'limited', res: limited(v) };
  }
  if (netAction) {
    const v = deps.guard.take(netAction, `net:${net}`, now);
    if (!v.ok) return { kind: 'limited', res: limited(v) };
  }
  return { kind: 'ok', token, idHash };
}

/**
 * Sessão de um cookie que já passou pelo portão (1 consulta ao D1). Desconhecida/expirada/revogada
 * entra no cache negativo. Renovação deslizante no máximo 1×/dia por sessão (1 linha gravada) e
 * reenvio do cookie — só em respostas HTTP: o upgrade (101 do DO) não renova, senão o D1 valeria
 * mais que o cookie do navegador.
 */
export async function lookupSession(env: Env, deps: AuthDeps, g: { token: string; idHash: string }, opts: { renew?: boolean } = {}): Promise<Resolved | null> {
  const now = deps.now();
  const store = new AuthStore(env.DB!);
  const user = await store.session(g.idHash, now);
  if (!user) { deps.guard.markMiss(g.idHash, now); return null; }
  let setCookie: string | null = null;
  if (opts.renew !== false && now - user.lastSeenAt >= SESSION_RENEW_MS) {
    await store.renew(g.idHash, now, SESSION_TTL_MS);
    user.expiresAt = now + SESSION_TTL_MS;
    user.lastSeenAt = now;
    setCookie = sessionCookie(g.token);
  }
  return { user, idHash: g.idHash, setCookie };
}

async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(all);
}

/** Lê um corpo JSON pequeno com chaves permitidas. null = recusado (resposta em `err`). */
async function readJson(req: Request, keys: readonly string[]): Promise<{ body: Record<string, unknown> } | { err: Response }> {
  const ct = (req.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') return { err: json({ error: 'content_type' }, 415) };
  const declared = Number(req.headers.get('Content-Length') ?? '0');
  if (declared > BODY_MAX) return { err: json({ error: 'too_large' }, 413) };
  // lê em fluxo e para no teto: um corpo chunked sem Content-Length não é bufferizado inteiro
  const text = await readCapped(req, BODY_MAX);
  if (text === null) return { err: json({ error: 'too_large' }, 413) };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { err: json({ error: 'bad_json' }, 400) }; }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { err: json({ error: 'bad_json' }, 400) };
  for (const k of Object.keys(body)) if (!keys.includes(k)) return { err: json({ error: 'bad_field', field: k.slice(0, 32) }, 400) };
  return { body: body as Record<string, unknown> };
}

function signupState(env: Env) {
  return { signup: signupEnabled(env), terms: TERMS_VERSION, ...(env.TURNSTILE_SITE_KEY ? { turnstile: env.TURNSTILE_SITE_KEY } : {}) };
}

const publicUser = (u: SessionUser) => ({
  user: { id: u.userId, nickname: u.nickname },
  look: u.look ? safeParse(u.look) : null,
  lookRev: u.lookRev,
  expiresAt: u.expiresAt,
});
function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }

/** Rotas /api/session e /api/look. Devolve null se o caminho não for desta API. */
export async function authApi(req: Request, env: Env, deps: AuthDeps): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  if (pathname !== '/api/session' && pathname !== '/api/look' && pathname !== '/api/account/proof') return null;
  if (!sessionMode(env)) return json({ error: 'not_found' }, 404);
  if (!authReady(env)) return json({ error: 'auth_unavailable' }, 503);
  const now = deps.now();
  const net = await netKey(env.AUTH_SECRET!, ipOf(req));
  const store = new AuthStore(env.DB!);
  const method = req.method;

  // métodos que alteram estado: origem (CSRF + CSWSH) antes de qualquer outra coisa
  if (method !== 'GET' && method !== 'HEAD' && !originAllowed(req, env)) return json({ error: 'origin' }, 403);

  if (pathname === '/api/session' && method === 'GET') {
    const g = await gate(req, deps, net, 'lookupSession');
    if (g.kind === 'limited') return g.res;
    const s = g.kind === 'ok' ? await lookupSession(env, deps, g) : null;
    if (!s) return json({ error: 'no_session', ...signupState(env) }, 401);
    return json(publicUser(s.user), 200, s.setCookie ? { 'set-cookie': s.setCookie } : {});
  }

  if (pathname === '/api/session' && method === 'POST') return signup(req, env, deps, store, net, now);

  // A0: código de titularidade para pedidos de acesso/exclusão (conferido só em /api/admin)
  if (pathname === '/api/account/proof' && method === 'GET') {
    const g = await gate(req, deps, net, 'lookupSession');
    if (g.kind === 'limited') return g.res;
    const s = g.kind === 'ok' ? await lookupSession(env, deps, g, { renew: false }) : null;
    if (!s) return json({ error: 'no_session' }, 401);
    const p = await ownershipProof(env.AUTH_SECRET!, s.user.userId, now);
    return json({ nickname: s.user.nickname, code: p.code, validUntil: new Date(p.validUntil).toISOString(),
      uso: 'Envie este código junto com o pedido de acesso ou exclusão dos dados. Ele prova que você usa esta conta; não o publique.' });
  }

  if (pathname === '/api/session' && method === 'DELETE') {
    const g = await gate(req, deps, net, 'logoutSession');
    if (g.kind === 'limited') return g.res;
    const s = g.kind === 'ok' ? await lookupSession(env, deps, g, { renew: false }) : null;
    if (!s) return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
    await store.revoke(s.idHash, now);
    deps.guard.markMiss(s.idHash, now);
    await notifyRevoked(env, s.user.userId);
    return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
  }

  if (pathname === '/api/look' && method === 'PUT') {
    const g = await gate(req, deps, net, 'lookSession');
    if (g.kind === 'limited') return g.res;
    if (g.kind === 'none') return json({ error: 'unauthorized' }, 401);
    const r = await readJson(req, ['look', 'rev']); // corpo validado antes do D1
    if ('err' in r) return r.err;
    const rev = r.body.rev;
    if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev <= 0) return json({ error: 'bad_rev' }, 400);
    const s = await lookupSession(env, deps, g);
    if (!s) return json({ error: 'unauthorized' }, 401);
    const look = JSON.stringify(sanitizeLook(r.body.look).look);
    const extra: Record<string, string> = s.setCookie ? { 'set-cookie': s.setCookie } : {};
    const res = await store.saveLook(s.user.userId, look, rev, now, {
      accountDaily: capOf(env.LOOK_ACCOUNT_DAILY_CAP, DEFAULT_LOOK_ACCOUNT_DAILY), globalDaily: capOf(env.LOOK_GLOBAL_DAILY_CAP, DEFAULT_LOOK_GLOBAL_DAILY),
    });
    if (res.kind === 'applied') return json({ ok: true, applied: true, rev: res.rev, look: JSON.parse(look) }, 200, extra);
    // revisão antiga: a conta já tem uma aparência mais nova — nada a reenviar
    if (res.kind === 'stale') return json({ ok: true, applied: false, rev: res.rev, look: res.look ? safeParse(res.look) : null }, 200, extra);
    const wait = String(secondsToUtcMidnight(now));
    return json({ error: 'look_quota', scope: res.kind === 'account_cap' ? 'account' : 'global', retryAfter: Number(wait) }, 429, { 'retry-after': wait, ...extra });
  }

  return json({ error: 'method' }, 405, { allow: pathname === '/api/look' ? 'PUT' : 'GET, POST, DELETE' });
}

const secondsToUtcMidnight = (now: number) => Math.max(60, Math.ceil((86400_000 - (now % 86400_000)) / 1000));

async function signup(req: Request, env: Env, deps: AuthDeps, store: AuthStore, net: string, now: number): Promise<Response> {
  // interruptor do ambiente (padrão: fechado) — não lê o D1
  if (!signupEnabled(env)) return json({ error: 'signup_closed' }, 403);
  const v = deps.guard.take('signupNet', `net:${net}`, now);
  if (!v.ok) return limited(v);
  const r = await readJson(req, ['nickname', 'adult', 'terms', 'look', 'turnstile']);
  if ('err' in r) return r.err;
  const { body } = r;
  if (body.adult !== true) return json({ error: 'adult_required' }, 400);
  if (body.terms !== TERMS_VERSION) return json({ error: 'terms_required', terms: TERMS_VERSION }, 400);
  const nick = checkNickname(body.nickname);
  if (!nick.ok) { deps.guard.flag(net, now); return json({ error: 'nickname', reason: nick.error }, 400); }

  // já tem sessão válida neste navegador: não cria outra conta por cima (o signupNet já limitou a rede)
  const g = await gate(req, deps, net, null, null);
  if (g.kind === 'ok' && (await lookupSession(env, deps, g, { renew: false }))) return json({ error: 'already_signed_in' }, 409);

  // comportamento suspeito → desafio (se configurado) ou espera
  if (deps.guard.suspicious(net, now)) {
    if (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY) return json({ error: 'try_later', retryAfter: 600 }, 429, { 'retry-after': '600' });
    if (body.turnstile === undefined) return json({ error: 'challenge', turnstile: env.TURNSTILE_SITE_KEY }, 403);
    const idem = [...deps.rand(16)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!(await verifyTurnstile(env.TURNSTILE_SECRET, body.turnstile, deps.fetch, idem, { hostname: new URL(req.url).hostname, action: TURNSTILE_ACTION }))) {
      deps.guard.flag(net, now);
      return json({ error: 'challenge', turnstile: env.TURNSTILE_SITE_KEY }, 403);
    }
    deps.guard.clear(net);
  }

  const look = body.look === undefined ? null : JSON.stringify(sanitizeLook(body.look).look);
  const token = newSessionToken(deps.rand);
  const idHash = await sha256Hex(token);
  const id = newUserId(deps.rand);
  // interruptor e tetos (dia, rede/hora) conferidos na MESMA transação que cria a conta
  const res = await store.createUser({
    id, nickname: nick.display, norm: nick.norm, idHash, now, ttlMs: SESSION_TTL_MS, net, look,
    caps: { daily: capOf(env.SIGNUP_DAILY_CAP, DEFAULT_DAILY_CAP), netHourly: capOf(env.SIGNUP_NET_HOURLY_CAP, DEFAULT_NET_HOURLY_CAP) },
  });
  if (res === 'taken') { deps.guard.flag(net, now); return json({ error: 'nickname', reason: 'taken' }, 409); }
  if (res === 'paused') return json({ error: 'signup_closed' }, 403);
  if (res === 'daily_cap') return json({ error: 'signup_closed', reason: 'daily_cap' }, 403);
  if (res === 'net_cap') { deps.guard.flag(net, now, 2); return json({ error: 'try_later', retryAfter: 3600 }, 429, { 'retry-after': '3600' }); }
  return json(
    { user: { id, nickname: nick.display }, look: look ? JSON.parse(look) : null, lookRev: 0, expiresAt: now + SESSION_TTL_MS },
    201, { 'set-cookie': sessionCookie(token) },
  );
}

/**
 * Revogação em tempo real: a sala fecha as conexões do usuário. 1 pedido ao DO. Motivo:
 * logout (4003, padrão), suspensão (4007) ou expulsão (4006). Devolve quantas fechou.
 */
export async function notifyRevoked(env: Env, userId: string, reason: 'logout' | 'suspended' | 'kicked' = 'logout'): Promise<number> {
  try {
    const stub = env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never);
    const r = await stub.fetch(new Request('https://room/revoke', { method: 'POST', headers: { 'X-Vz-Revoke': userId, 'X-Vz-Revoke-Reason': reason } }));
    return Number(((await r.json().catch(() => ({}))) as { closed?: number }).closed ?? 0);
  } catch { return 0; /* a próxima reconexão já é recusada pelo D1 */ }
}
