// CR.1.5 — acesso restrito do ambiente `test` com o token de convite da P1.0 (admission.ts).
//
// Com TEST_ACCESS=1, nenhum pedido (página, API, WebSocket) passa sem o cookie __Host-vz_access
// com um token HMAC válido (`v1.<id>.<exp>.<sig>`, assinado com STAGING_ADMISSION_SECRET e emitido
// por tools/net/mint-token.mjs). O token entra uma vez por navegador, por POST /api/access (nunca
// na URL): a página de acesso lê o `#token=` do link da ferramenta, que não vai ao servidor, e o
// envia. Depois disso o jogo segue igual à alpha, com a sessão por nickname. Falha fechada: sem
// segredo (≥ 32 caracteres), 503 em tudo. Revogar = trocar o segredo ou deixar o token expirar.
import { verifyToken } from './admission';
import type { Env } from './env';
import { json, originAllowed } from './http';

export const ACCESS_COOKIE = '__Host-vz_access';

function cookieToken(req: Request): string | null {
  for (const part of (req.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === ACCESS_COOKIE) return v.join('=');
  }
  return null;
}

const PAGE = (error: boolean) => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Vizin · homologação</title><body style="font:16px system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem">
<h1>Ambiente de homologação</h1><p>Acesso restrito. Cole o código de convite recebido do proprietário.</p>
${error ? '<p role="alert"><strong>Código inválido ou vencido.</strong></p>' : ''}
<form id="convite" method="post" action="/api/access"><input name="token" autocomplete="off" required style="width:100%"> <button>Entrar</button></form>
<script>function go(){const m=/(?:^|[#&])token=([A-Za-z0-9._-]+)/.exec(location.hash);if(m){history.replaceState(null,'','/');convite.token.value=m[1];convite.submit();}}
go();addEventListener('hashchange',go);</script>`;

const page = (status: number, error = false) => new Response(PAGE(error), {
  status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
});

/** Barreira: null = segue; senão a resposta. Sem TEST_ACCESS=1 (alpha), nada muda. */
export async function testGate(req: Request, env: Env, nowSec = Math.floor(Date.now() / 1000)): Promise<Response | null> {
  if (env.TEST_ACCESS !== '1') return null;
  const secret = env.STAGING_ADMISSION_SECRET ?? '';
  if (secret.length < 32) return json({ error: 'access_unconfigured' }, 503);
  const url = new URL(req.url);
  if (url.pathname === '/api/access') {
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    if (!originAllowed(req, env)) return json({ error: 'origin' }, 403);
    const form = await req.formData().catch(() => null);
    const token = String(form?.get('token') ?? '').trim().slice(0, 200);
    const who = await verifyToken(secret, token, nowSec);
    if (!who) return page(403, true);
    const exp = Number(token.split('.')[2]);
    return new Response(null, {
      status: 303,
      headers: { location: '/', 'cache-control': 'no-store', 'set-cookie': `${ACCESS_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, exp - nowSec)}` },
    });
  }
  const token = cookieToken(req);
  if (token && await verifyToken(secret, token, nowSec)) return null;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return json({ error: 'access_required' }, 403);
  return page(401);
}
