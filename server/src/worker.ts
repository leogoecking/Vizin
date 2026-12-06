// Worker da Vizin (P1.0). Serve os assets estáticos (gratuitos) e encaminha só /ws/* e /api/*
// para o código. Toda recusa acontece AQUI, antes de tocar no Durable Object (cada pedido ao
// DO conta no limite diário gratuito de 100 mil).
import { CONTENT_HASH, MP_ROOM_ID } from '../../src/net/content';
import { PROTO, SUBPROTOCOL, TOKEN_PREFIX } from '../../src/net/protocol';
import { tokenFromProtocols, verifyToken } from './admission';
import type { Env } from './env';


const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

function originAllowed(req: Request, env: Env): boolean {
  const origin = req.headers.get('Origin');
  if (!origin) return false; // navegadores sempre mandam Origin no WebSocket; bots precisam declarar
  const self = new URL(req.url).origin;
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return origin === self || allowed.includes(origin);
}

export const handler = {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, proto: PROTO, content: CONTENT_HASH, mp: env.MP_ENABLED !== '0' });
    }

    if (url.pathname === '/api/room/stats' && env.DEV_PROBES === '1') {
      return env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never).fetch('https://room/stats');
    }

    if (url.pathname === '/ws/room') {
      if (req.method !== 'GET' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'upgrade_required' }, 426);
      if (env.MP_ENABLED === '0') return json({ error: 'budget_closed' }, 503);
      if (!originAllowed(req, env)) return json({ error: 'origin' }, 403);
      const proto = tokenFromProtocols(req.headers.get('Sec-WebSocket-Protocol'), SUBPROTOCOL, TOKEN_PREFIX);
      if (!proto.ok) return json({ error: 'subprotocol' }, 400);
      const who = proto.token ? await verifyToken(env.STAGING_ADMISSION_SECRET ?? '', proto.token, Math.floor(Date.now() / 1000)) : null;
      if (!who) return json({ error: 'unauthorized' }, 401);
      // cabeçalhos internos: descarta qualquer X-Vz-* vindo do cliente e injeta a identidade verificada
      const headers = new Headers();
      for (const [k, v] of req.headers) if (!k.toLowerCase().startsWith('x-vz-') && k.toLowerCase() !== 'sec-websocket-protocol') headers.set(k, v);
      headers.set('X-Vz-Identity', JSON.stringify(who));
      const stub = env.ROOM.get(env.ROOM.idFromName(`${MP_ROOM_ID}#1`) as never);
      return stub.fetch(new Request(req.url, { method: 'GET', headers }));
    }

    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return json({ error: 'not_found' }, 404);
    return env.ASSETS.fetch(req);
  },
};
