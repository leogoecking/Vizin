// Utilidades HTTP do Worker (respostas JSON sem cache e checagem de origem).
import type { Env } from './env';

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

/** Origem permitida: a do próprio Worker ou uma da lista ALLOWED_ORIGINS. Sem Origin = recusa. */
export function originAllowed(req: Request, env: Env): boolean {
  const origin = req.headers.get('Origin');
  if (!origin) return false; // navegadores sempre mandam Origin no WebSocket e em POST/PUT/DELETE
  const self = new URL(req.url).origin;
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return origin === self || allowed.includes(origin);
}
