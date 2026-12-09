// Moderação manual e titularidade (A0, alpha experimental). Sem painel: o proprietário chama
// POST /api/admin do próprio terminal (roteiro em docs/a0-alpha-experimental.md §5).
//
// Autorização restrita:
// - desligada sem o Worker Secret ADMIN_SECRET (≥ 32 caracteres): a rota responde 404;
// - só `Authorization: Bearer <ADMIN_SECRET>`, comparado em tempo constante (hash dos dois lados);
// - pedidos de navegador (com cabeçalho Origin) são recusados: o segredo nunca vive numa página;
// - limite por rede ANTES de conferir o segredo (falhas geram strikes e bloqueio no Guard).
//
// A expulsão reaproveita a revogação em tempo real da P1.2a (rota interna /revoke do RoomDO,
// alcançável só pelo binding): suspender fecha na hora as conexões abertas do usuário (4007) e,
// como a sessão só vale com `users.status = 'active'`, a reconexão é recusada. O interruptor
// `mp_closed` (D1) fecha o multiplayer sem deploy: a sala fecha todas as conexões com 4005 e o
// Worker recusa novas, e /api/health passa a anunciar `mp: false`.
//
// Titularidade: sem e-mail nem senha, a única prova de que alguém é dono de uma conta é a sessão
// do navegador. GET /api/account/proof (com a sessão) devolve um código de titularidade (HMAC do
// usuário e do dia, válido no dia e no seguinte); exclusão e exportação de dados só acontecem com
// esse código conferido aqui. O código não é verificável fora desta rota restrita (sem oráculo).
import { normalizeNick } from '../../../src/account/nickname';
import { MP_ROOM_ID } from '../../../src/net/content';
import type { Env } from '../env';
import { json } from '../http';
import { notifyRevoked, type AuthDeps } from './api';
import { hmacHex, netKey, sha256Hex } from './primitives';
import { AuthStore } from './store';

export const ADMIN_PATH = '/api/admin';
export const ADMIN_BODY_MAX = 1024;
const DAY_MS = 86400_000;

export const ADMIN_ACTIONS = [
  'status', 'suspend', 'unsuspend', 'kick', 'signup-pause', 'signup-resume', 'mp-close', 'mp-open', 'proof-check', 'export', 'delete',
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

export const adminEnabled = (env: Env) => typeof env.ADMIN_SECRET === 'string' && env.ADMIN_SECRET.length >= 32;

/** Igualdade em tempo constante (compara os SHA-256: mesmo tamanho, sem atalho no primeiro byte diferente). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

// ---- código de titularidade ----

const proofFor = async (secret: string, userId: string, day: number) => {
  const h = (await hmacHex(secret, `vz-proof|${userId}|${day}`)).slice(0, 12).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
};

/** Código do dia para o usuário da sessão; vale até o fim do dia seguinte (UTC). */
export async function ownershipProof(secret: string, userId: string, now: number): Promise<{ code: string; validUntil: number }> {
  const day = Math.floor(now / DAY_MS);
  return { code: await proofFor(secret, userId, day), validUntil: (day + 2) * DAY_MS };
}

export async function checkProof(secret: string, userId: string, code: unknown, now: number): Promise<boolean> {
  if (typeof code !== 'string' || code.length > 32) return false;
  const given = code.toUpperCase().replace(/[^0-9A-F]/g, '');
  if (given.length !== 12) return false;
  const day = Math.floor(now / DAY_MS);
  let ok = false;
  for (const d of [day, day - 1]) ok = (await safeEqual(given, (await proofFor(secret, userId, d)).replaceAll('-', ''))) || ok;
  return ok;
}

// ---- rota ----

/** Fecha todas as conexões da sala com 4005 (interruptor de emergência). 1 pedido ao DO. */
async function closeRoom(env: Env): Promise<number> {
  try {
    const stub = env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never);
    const r = await stub.fetch(new Request('https://room/close-all', { method: 'POST' }));
    return ((await r.json()) as { closed?: number }).closed ?? 0;
  } catch { return 0; }
}

function audit(action: string, ok: boolean, userId?: string): void {
  // trilha mínima nos logs do Worker: ação, resultado e id pseudônimo (sem nickname, sem segredo)
  console.log(JSON.stringify({ event: 'admin', action, ok, ...(userId ? { user: userId } : {}) }));
}

export async function adminApi(req: Request, env: Env, deps: AuthDeps): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== ADMIN_PATH) return null;
  if (!adminEnabled(env) || !env.DB || typeof env.AUTH_SECRET !== 'string' || env.AUTH_SECRET.length < 32) return json({ error: 'not_found' }, 404);
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (req.headers.has('Origin')) return json({ error: 'origin' }, 403);
  const now = deps.now();
  const net = await netKey(env.AUTH_SECRET, req.headers.get('CF-Connecting-IP'));
  const tooMany = (ms: number) => json({ error: 'rate_limited' }, 429, { 'retry-after': String(Math.ceil(ms / 1000)) });
  const v = deps.guard.take('adminNet', `net:${net}`, now);
  if (!v.ok) return tooMany(v.retryAfterMs);
  // rede bloqueada por erros de segredo: recusa antes de comparar (nem o segredo certo passa)
  const blocked = deps.guard.blockedFor('adminFail', `net:${net}`, now);
  if (blocked > 0) return tooMany(blocked);
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ') || !(await safeEqual(auth.slice(7), env.ADMIN_SECRET!))) {
    audit('auth', false);
    const f = deps.guard.take('adminFail', `net:${net}`, now);
    return f.ok ? json({ error: 'unauthorized' }, 401) : tooMany(f.retryAfterMs);
  }
  if ((req.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') return json({ error: 'content_type' }, 415);
  if (Number(req.headers.get('Content-Length') ?? '0') > ADMIN_BODY_MAX) return json({ error: 'too_large' }, 413);
  const text = await req.text();
  if (text.length > ADMIN_BODY_MAX) return json({ error: 'too_large' }, 413);
  let body: { action?: unknown; nickname?: unknown; code?: unknown };
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return json({ error: 'bad_json' }, 400);
  const action = body.action as AdminAction;
  if (!ADMIN_ACTIONS.includes(action)) return json({ error: 'bad_action', actions: ADMIN_ACTIONS }, 400);
  const store = new AuthStore(env.DB);

  // interruptores globais
  if (action === 'signup-pause' || action === 'signup-resume') {
    await store.setFlag('signup_paused', action === 'signup-pause', now);
    audit(action, true);
    return json({ ok: true, signupPaused: action === 'signup-pause' });
  }
  if (action === 'mp-close') {
    await store.setFlag('mp_closed', true, now); // primeiro o D1: ninguém reentra entre o fechamento e a flag
    const closed = await closeRoom(env);
    audit(action, true);
    return json({ ok: true, mpClosed: true, closed });
  }
  if (action === 'mp-open') {
    await store.setFlag('mp_closed', false, now);
    audit(action, true);
    return json({ ok: true, mpClosed: false });
  }

  // ações sobre uma conta
  if (typeof body.nickname !== 'string' || body.nickname.length > 64) return json({ error: 'nickname_required' }, 400);
  const user = await store.userByNick(normalizeNick(body.nickname));
  if (!user) { audit(action, false); return json({ error: 'not_found' }, 404); }

  switch (action) {
    case 'status':
      audit(action, true, user.id);
      return json({ ok: true, user: { id: user.id, status: user.status, createdAt: user.createdAt, sessions: user.sessions } });
    case 'suspend': {
      await store.setStatus(user.id, 'suspended');
      const closed = await notifyRevoked(env, user.id, 'suspended');
      audit(action, true, user.id);
      return json({ ok: true, status: 'suspended', closed });
    }
    case 'unsuspend':
      await store.setStatus(user.id, 'active');
      audit(action, true, user.id);
      return json({ ok: true, status: 'active' });
    case 'kick': {
      const closed = await notifyRevoked(env, user.id, 'kicked');
      audit(action, true, user.id);
      return json({ ok: true, closed });
    }
    case 'proof-check':
    case 'export':
    case 'delete': {
      const valid = await checkProof(env.AUTH_SECRET, user.id, body.code, now);
      if (!valid) { audit(action, false, user.id); return json({ error: 'proof_invalid' }, 403); }
      if (action === 'proof-check') { audit(action, true, user.id); return json({ ok: true, valid: true }); }
      if (action === 'export') {
        audit(action, true, user.id);
        return json({ ok: true, data: {
          nickname: user.nickname, status: user.status, createdAt: user.createdAt, adultDeclaredAt: user.adultDeclaredAt,
          termsVersion: user.termsVersion, termsAcceptedAt: user.termsAcceptedAt,
          look: user.look ? safeParse(user.look) : null, lookUpdatedAt: user.lookUpdatedAt, sessions: user.sessions,
        } });
      }
      const closed = await notifyRevoked(env, user.id, 'suspended');
      const deleted = await store.deleteUser(user.id);
      audit(action, deleted, user.id);
      return json({ ok: deleted, deleted, closed });
    }
  }
}

function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
