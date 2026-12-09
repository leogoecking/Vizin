// Worker da Vizin. Serve os assets estáticos (gratuitos) e encaminha só /ws/* e /api/* para o
// código. Toda recusa acontece AQUI, antes de tocar no Durable Object (cada pedido ao DO conta no
// limite diário gratuito de 100 mil).
//
// Ambiente `test` (CR.1.5, wrangler.test.jsonc): todo pedido passa pelo código (run_worker_first)
// e a barreira do Cloudflare Access (server/src/access.ts) vem antes de qualquer rota.
//
// Admissão no WebSocket (P1.2a, ADR-0010):
// - AUTH_MODE=session: só a sessão do cookie __Host-vz_session (validada no D1) admite. O token
//   manual da P1.0 é recusado — não há caminho alternativo. Sem D1/segredo: 503 (falha fechada).
// - outro valor (padrão, staging atual): token HMAC da P1.0 no subprotocolo.
import { CONTENT_HASH, MP_ROOM_ID } from '../../src/net/content';
import { PROTO, SUBPROTOCOL, TOKEN_PREFIX } from '../../src/net/protocol';
import { tokenFromProtocols, verifyToken, type Identity } from './admission';
import { authApi, authReady, defaultDeps, gate, lookupSession, sessionMode, type AuthDeps } from './auth/api';
import { adminApi } from './auth/admin';
import { AuthStore } from './auth/store';
import { Guard } from './auth/guard';
import { netKey } from './auth/primitives';
import type { Env } from './env';
import { json, originAllowed } from './http';
import { accessGate } from './access';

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
  // limite por sessão (hash do cookie) antes do D1; a rede já foi limitada acima (connectNet)
  const g = await gate(req, deps, net, 'connectSession', null);
  if (g.kind === 'limited') return { ok: false, res: g.res };
  if (g.kind === 'none') return { ok: false, res: json({ error: 'unauthorized' }, 401) }; // sem D1
  const s = await lookupSession(env, deps, g, { renew: false });
  if (!s) return { ok: false, res: json({ error: 'unauthorized' }, 401) };
  // A0: interruptor de emergência no D1 (sem deploy), lido na mesma consulta da sessão
  if (s.user.mpClosed) return { ok: false, res: json({ error: 'budget_closed' }, 503) };
  return { ok: true, who: { id: s.user.userId, name: s.user.nickname } };
}

export function createHandler(deps: AuthDeps = defaultDeps(new Guard())) {
  return {
    async fetch(req: Request, env: Env): Promise<Response> {
      const url = new URL(req.url);

      // CR.1.5: ambiente `test` — antes de tudo (assets, health, API e WebSocket), falha fechada
      const denied = await accessGate(req, env);
      if (denied) return denied;

      if (url.pathname === '/api/health') {
        let mp = env.MP_ENABLED !== '0';
        // A0: o interruptor do D1 também fecha o anúncio (o cliente fica offline com aviso).
        // Falha do D1 não derruba o health: a admissão já falha fechada sem ele.
        if (mp && sessionMode(env) && authReady(env)) mp = !(await new AuthStore(env.DB!).mpClosed().catch(() => false));
        return json({ ok: true, proto: PROTO, content: CONTENT_HASH, mp, auth: sessionMode(env) ? 'session' : 'token' });
      }

      if (url.pathname === '/api/room/stats' && env.DEV_PROBES === '1') {
        return env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never).fetch('https://room/stats');
      }

      // A0: moderação manual (rota restrita; 404 sem ADMIN_SECRET)
      const admin = await adminApi(req, env, deps).catch(authFailure);
      if (admin) return admin;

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
          // CR.1.5: o JWT do Access (traz o e-mail de quem homologa) também não segue para a sala
          if (!l.startsWith('x-vz-') && l !== 'sec-websocket-protocol' && l !== 'cookie' && l !== 'cf-access-jwt-assertion') headers.set(k, v);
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
