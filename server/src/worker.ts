// Worker da Vizin. Serve os assets estáticos (gratuitos) e encaminha só /ws/* e /api/* para o
// código. Toda recusa acontece AQUI, antes de tocar no Durable Object (cada pedido ao DO conta no
// limite diário gratuito de 100 mil).
//
// Admissão no WebSocket (P1.2a, ADR-0010):
// - AUTH_MODE=session: só a sessão do cookie __Host-vz_session (validada no D1) admite. O token
//   manual da P1.0 é recusado — não há caminho alternativo. Sem D1/segredo: 503 (falha fechada).
// - outro valor (padrão, staging atual): token HMAC da P1.0 no subprotocolo.
import { CONTENT_HASH, MP_ROOM_ID } from '../../src/net/content';
import { PROTO, SUBPROTOCOL, TOKEN_PREFIX } from '../../src/net/protocol';
import { tokenFromProtocols, verifyToken, type Identity } from './admission';
import { authApi, authReady, defaultDeps, resolveSession, sessionMode, type AuthDeps } from './auth/api';
import { Guard } from './auth/guard';
import { netKey, sessionTokenFrom } from './auth/primitives';
import type { Env } from './env';
import { json, originAllowed } from './http';

function authFailure(e: unknown): Response {
  console.log(JSON.stringify({ event: 'auth_error', kind: e instanceof Error ? e.name : typeof e })); // sem mensagem: pode conter dados
  return json({ error: 'auth_unavailable' }, 503);
}

type Admit = { ok: true; who: Identity } | { ok: false; res: Response };

async function admitSession(req: Request, env: Env, deps: AuthDeps, token: string | null): Promise<Admit> {
  if (!authReady(env)) return { ok: false, res: json({ error: 'auth_unavailable' }, 503) };
  if (token) return { ok: false, res: json({ error: 'unauthorized' }, 401) }; // token manual não vale neste modo
  const now = deps.now();
  const net = await netKey(env.AUTH_SECRET!, req.headers.get('CF-Connecting-IP'));
  const vn = deps.guard.take('connectNet', `net:${net}`, now);
  if (!vn.ok) return { ok: false, res: json({ error: 'rate_limited' }, 429, { 'retry-after': String(Math.ceil(vn.retryAfterMs / 1000)) }) };
  if (!sessionTokenFrom(req.headers.get('Cookie'))) return { ok: false, res: json({ error: 'unauthorized' }, 401) }; // sem D1
  const s = await resolveSession(req, env, deps, { renew: false });
  if (!s) return { ok: false, res: json({ error: 'unauthorized' }, 401) };
  const vs = deps.guard.take('connectSession', `s:${s.idHash}`, now);
  if (!vs.ok) return { ok: false, res: json({ error: 'rate_limited' }, 429, { 'retry-after': String(Math.ceil(vs.retryAfterMs / 1000)) }) };
  return { ok: true, who: { id: s.user.userId, name: s.user.nickname } };
}

export function createHandler(deps: AuthDeps = defaultDeps(new Guard())) {
  return {
    async fetch(req: Request, env: Env): Promise<Response> {
      const url = new URL(req.url);

      if (url.pathname === '/api/health') {
        return json({ ok: true, proto: PROTO, content: CONTENT_HASH, mp: env.MP_ENABLED !== '0', auth: sessionMode(env) ? 'session' : 'token' });
      }

      if (url.pathname === '/api/room/stats' && env.DEV_PROBES === '1') {
        return env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never).fetch('https://room/stats');
      }

      // falha do D1 (franquia esgotada, indisponível): recusa explícita e fechada, sem detalhes
      const api = await authApi(req, env, deps).catch(authFailure);
      if (api) return api;

      if (url.pathname === '/ws/room') {
        if (req.method !== 'GET' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'upgrade_required' }, 426);
        if (env.MP_ENABLED === '0') return json({ error: 'budget_closed' }, 503);
        if (!originAllowed(req, env)) return json({ error: 'origin' }, 403);
        const proto = tokenFromProtocols(req.headers.get('Sec-WebSocket-Protocol'), SUBPROTOCOL, TOKEN_PREFIX);
        if (!proto.ok) return json({ error: 'subprotocol' }, 400);
        let who: Identity | null;
        if (sessionMode(env)) {
          const a = await admitSession(req, env, deps, proto.token).catch((e): Admit => ({ ok: false, res: authFailure(e) }));
          if (!a.ok) return a.res;
          who = a.who;
        } else {
          who = proto.token ? await verifyToken(env.STAGING_ADMISSION_SECRET ?? '', proto.token, Math.floor(Date.now() / 1000)) : null;
        }
        if (!who) return json({ error: 'unauthorized' }, 401);
        // cabeçalhos internos: descarta qualquer X-Vz-* vindo do cliente, o subprotocolo e o cookie,
        // e injeta a identidade verificada
        const headers = new Headers();
        for (const [k, v] of req.headers) {
          const l = k.toLowerCase();
          if (!l.startsWith('x-vz-') && l !== 'sec-websocket-protocol' && l !== 'cookie') headers.set(k, v);
        }
        headers.set('X-Vz-Identity', JSON.stringify(who));
        const stub = env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never);
        return stub.fetch(new Request(req.url, { method: 'GET', headers }));
      }

      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return json({ error: 'not_found' }, 404);
      return env.ASSETS.fetch(req);
    },
  };
}

export const handler = createHandler();
