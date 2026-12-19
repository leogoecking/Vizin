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
// Concorrência: a sala também guarda o bloqueio (room/gate.ts) e o confere em cada upgrade, porque
// o Worker pode ter lido o D1 antes da moderação. Ordem: para fechar, D1 e depois a sala; para
// reabrir, a sala e depois o D1. Falha da sala é informada (502, `partial`), nunca como "0 fechadas",
// e o sistema fica no lado fechado; repetir a ação é seguro.
//
// Titularidade: sem e-mail nem senha, a única prova de que alguém é dono de uma conta é a sessão
// do navegador. GET /api/account/proof (com a sessão) devolve um código de titularidade (HMAC do
// usuário e do dia, válido no dia e no seguinte); exclusão e exportação de dados só acontecem com
// esse código conferido aqui. O código não é verificável fora desta rota restrita (sem oráculo).
import { normalizeNick } from '../../../src/account/nickname';
import { MP_ROOM_ID } from '../../../src/net/content';
import type { Env } from '../env';
import { json } from '../http';
import type { AuthDeps } from './api';
import { hmacHex, netKey, sha256Hex, USER_ID_RE } from './primitives';
import { AuthStore } from './store';

export const ADMIN_PATH = '/api/admin';
export const ADMIN_BODY_MAX = 1024;
const DAY_MS = 86400_000;

export const ADMIN_ACTIONS = [
  'active-users', 'suspend-guest', 'status', 'suspend', 'unsuspend', 'kick', 'signup-pause', 'signup-resume', 'mp-close', 'mp-open', 'proof-check', 'export', 'delete',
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

/**
 * Resultado explícito da chamada à sala: falha de comunicação (exceção, status não-2xx ou resposta
 * sem `closed` numérico) NÃO vira "0 conexões fechadas".
 */
export type RoomResult = { ok: true; closed: number } | { ok: false; error: 'room_unreachable' | 'room_error' };

/** Rota interna do RoomDO (só alcançável pelo binding). */
export async function roomCall(env: Env, path: '/revoke' | '/allow' | '/close-all' | '/open', headers: Record<string, string> = {}): Promise<RoomResult> {
  let r: Response;
  try {
    const stub = env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never);
    r = await stub.fetch(new Request(`https://room${path}`, { method: 'POST', headers }));
  } catch { return { ok: false, error: 'room_unreachable' }; }
  if (!r.ok) return { ok: false, error: 'room_error' };
  const body = (await r.json().catch(() => null)) as { closed?: unknown } | null;
  return typeof body?.closed === 'number' && Number.isInteger(body.closed) && body.closed >= 0
    ? { ok: true, closed: body.closed } : { ok: false, error: 'room_error' };
}

/**
 * Resposta de uma ação que mexe no D1 e na sala. Sala ok → 200 `ok: true`. Sala falhou → 502
 * `ok: false, partial: true`: o que já foi aplicado vem em `applied`, e a mensagem diz que
 * repetir é seguro (as operações são idempotentes e a ordem deixa o sistema no lado fechado).
 */
function outcome(action: string, room: RoomResult, applied: Record<string, unknown>, userId?: string): Response {
  audit(action, room.ok, userId);
  if (room.ok) return json({ ok: true, ...applied, room });
  return json({ ok: false, partial: true, ...applied, room, retry: 'A sala não confirmou. Repita a mesma ação: é seguro.' }, 502);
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
  let body: { action?: unknown; nickname?: unknown; code?: unknown; userId?: unknown };
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return json({ error: 'bad_json' }, 400);
  const action = body.action as AdminAction;
  if (!ADMIN_ACTIONS.includes(action)) return json({ error: 'bad_action', actions: ADMIN_ACTIONS }, 400);
  const store = new AuthStore(env.DB);

  if (action === 'active-users') {
    try {
      const room = env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never);
      const response = await room.fetch(new Request('https://room/active', { method: 'POST' }));
      if (!response.ok) return json({ error: 'room_unavailable' }, 503);
      const data = await response.json() as { users?: unknown };
      if (!Array.isArray(data.users)) return json({ error: 'room_unavailable' }, 503);
      audit(action, true);
      return json({ ok: true, users: data.users });
    } catch {
      return json({ error: 'room_unavailable' }, 503);
    }
  }

  // interruptores globais
  if (action === 'signup-pause' || action === 'signup-resume') {
    await store.setFlag('signup_paused', action === 'signup-pause', now);
    audit(action, true);
    return json({ ok: true, signupPaused: action === 'signup-pause' });
  }
  if (action === 'mp-close') {
    // fechar: primeiro o D1 (o Worker deixa de admitir), depois a sala (bloqueia e fecha). Se a sala
    // falhar, o bloqueio do D1 fica e a ação pode ser repetida.
    await store.setFlag('mp_closed', true, now);
    return outcome(action, await roomCall(env, '/close-all'), { mpClosed: true });
  }
  if (action === 'mp-open') {
    // reabrir: primeiro a sala, depois o D1. Se a sala falhar, nada muda (continua fechado).
    const room = await roomCall(env, '/open');
    if (room.ok) await store.setFlag('mp_closed', false, now);
    return outcome(action, room, { mpClosed: !room.ok });
  }

  if ((action === 'proof-check' || action === 'export' || action === 'delete') && body.userId !== undefined) {
    if (typeof body.userId !== 'string' || !USER_ID_RE.test(body.userId)) return json({ error: 'user_required' }, 400);
    const guest = await store.guestById(body.userId);
    if (!guest) return json({ error: 'not_found' }, 404);
    if (!(await checkProof(env.AUTH_SECRET, guest.id, body.code, now))) return json({ error: 'proof_invalid' }, 403);
    if (action === 'proof-check') return json({ ok: true, valid: true });
    if (action === 'export') return json({ ok: true, data: guest });
    await store.suspendGuest(guest.id, now);
    const room = await roomCall(env, '/revoke', { 'X-Vz-Revoke': guest.id, 'X-Vz-Revoke-Reason': 'suspended' });
    if (!room.ok) return outcome(action, room, { deleted: false }, guest.id);
    const deleted = await store.deleteGuest(guest.id);
    audit(action, deleted, guest.id);
    return json({ ok: deleted, deleted, room });
  }

  if (action === 'suspend-guest') {
    if (typeof body.userId !== 'string' || !USER_ID_RE.test(body.userId)) return json({ error: 'user_required' }, 400);
    const suspended = await store.suspendGuest(body.userId, now);
    if (!suspended) return json({ error: 'not_found' }, 404);
    return outcome(action, await roomCall(env, '/revoke', { 'X-Vz-Revoke': body.userId, 'X-Vz-Revoke-Reason': 'suspended' }), { status: 'suspended' }, body.userId);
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
      // D1 primeiro (sessões deixam de valer no Worker), depois a sala bloqueia e fecha
      await store.setStatus(user.id, 'suspended');
      return outcome(action, await roomCall(env, '/revoke', { 'X-Vz-Revoke': user.id, 'X-Vz-Revoke-Reason': 'suspended' }), { status: 'suspended' }, user.id);
    }
    case 'unsuspend': {
      // sala primeiro, depois o D1: falha no meio deixa a conta ainda bloqueada (lado seguro)
      const room = await roomCall(env, '/allow', { 'X-Vz-Revoke': user.id });
      if (room.ok) await store.setStatus(user.id, 'active');
      return outcome(action, room, { status: room.ok ? 'active' : user.status }, user.id);
    }
    case 'kick':
      return outcome(action, await roomCall(env, '/revoke', { 'X-Vz-Revoke': user.id, 'X-Vz-Revoke-Reason': 'kicked' }), {}, user.id);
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
      // exclusão: 1) suspende no D1 (o Worker deixa de admitir); 2) a sala bloqueia e fecha as
      // conexões; 3) só então apaga. Se a sala falhar, a conta fica suspensa e não é apagada.
      await store.setStatus(user.id, 'suspended');
      const room = await roomCall(env, '/revoke', { 'X-Vz-Revoke': user.id, 'X-Vz-Revoke-Reason': 'suspended' });
      if (!room.ok) return outcome(action, room, { deleted: false, status: 'suspended' }, user.id);
      const deleted = await store.deleteUser(user.id);
      audit(action, deleted, user.id);
      return json({ ok: deleted, deleted, room }, deleted ? 200 : 500);
    }
  }
}

function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
