// CR.1.5 — ambiente `test` no runtime real (workerd via `wrangler dev -c wrangler.test.jsonc
// --env test`), com D1 local e as migrations reais. Prova, LOCAL, o que a unidade não alcança:
// com `run_worker_first: true` a própria página passa pelo convite; sem segredo o ambiente recusa
// tudo (503); sem cookie, 401/403 em todas as rotas, inclusive o upgrade do WebSocket; com o
// convite da P1.0, a página real, o health em modo sessão e o cadastro fechado. Valores sintéticos.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { startDevServer, type DevServer } from '../tools/net/devserver';
import { mint } from '../tools/net/mint-token.mjs';

const PORT = 8990 + Math.floor(Math.random() * 100);
const AUTH = randomBytes(32).toString('base64url');
const INVITE = randomBytes(32).toString('base64url');
const PATHS = ['/', '/index.html', '/qualquer/rota', '/api/health', '/api/session'];

/** Status HTTP do pedido de upgrade (o `fetch` do Node não envia `Upgrade`). */
function wsStatus(port: number, cookie = ''): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/ws/room', headers: {
      Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Protocol': 'vizin.v1', Origin: `http://127.0.0.1:${port}`, ...(cookie ? { Cookie: cookie } : {}),
    } });
    req.on('response', (r) => { r.resume(); resolve(r.statusCode ?? 0); });
    req.on('upgrade', (_r, sock) => { sock.destroy(); resolve(101); });
    req.on('error', reject);
    req.end();
  });
}

describe('ambiente test sem o segredo do convite (falha fechada)', () => {
  let srv: DevServer;
  beforeAll(async () => {
    srv = await startDevServer(PORT, { config: { file: 'wrangler.test.jsonc', env: 'test', vars: { AUTH_SECRET: AUTH }, migrate: true } });
  }, 120_000);
  afterAll(async () => { await srv?.stop(); });

  it('503 access_unconfigured em todas as rotas, inclusive a página e o WebSocket', async () => {
    for (const p of PATHS) {
      const r = await fetch(`http://127.0.0.1:${PORT}${p}`);
      expect({ p, status: r.status, body: await r.json() }).toEqual({ p, status: 503, body: { error: 'access_unconfigured' } });
    }
    expect(await wsStatus(PORT)).toBe(503);
    expect(srv.log.join('\n')).not.toContain(AUTH);
  });
});

describe('ambiente test com o convite da P1.0', () => {
  let srv: DevServer;
  const port = PORT + 100;
  const base = `http://127.0.0.1:${port}`;
  beforeAll(async () => {
    srv = await startDevServer(port, { config: { file: 'wrangler.test.jsonc', env: 'test', vars: { AUTH_SECRET: AUTH, STAGING_ADMISSION_SECRET: INVITE }, migrate: true } });
  }, 120_000);
  afterAll(async () => { await srv?.stop(); });

  it('sem cookie: página de convite (não a do jogo) e 403 na API e no WebSocket', async () => {
    const page = await fetch(`${base}/`);
    expect(page.status).toBe(401);
    const html = await page.text();
    expect(html).toContain('action="/api/access"');
    expect(html).not.toContain('<title>Vizin<');
    for (const p of ['/api/health', '/api/session']) expect((await fetch(`${base}${p}`)).status).toBe(403);
    expect(await wsStatus(port)).toBe(403);
  });

  it('com o convite: cookie, página real, health em modo sessão e cadastro fechado; o WebSocket chega à admissão da sessão', async () => {
    const token = mint(INVITE, 'testador-1', Math.floor(Date.now() / 1000) + 3600);
    const r = await fetch(`${base}/api/access`, {
      method: 'POST', redirect: 'manual', headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString(),
    });
    expect(r.status).toBe(303);
    const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
    expect(cookie.startsWith('__Host-vz_access=')).toBe(true);
    const page = await fetch(`${base}/`, { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).toMatch(/<title>[^<]*Vizin/);
    expect(await (await fetch(`${base}/api/health`, { headers: { Cookie: cookie } })).json()).toMatchObject({ ok: true, auth: 'session', mp: true });
    const me = await fetch(`${base}/api/session`, { headers: { Cookie: cookie } });
    expect(me.status).toBe(401);
    expect(await me.json()).toMatchObject({ error: 'no_session', signup: false });
    // passou pelo convite; sem sessão do jogo a sala recusa (401): convite não substitui a sessão
    expect(await wsStatus(port, cookie)).toBe(401);
  });

  it('o Wrangler aplica o `secrets.required` do ambiente e nenhum valor aparece nos logs', () => {
    // `--var` não conta como secret: o aviso prova que a lista exigida é a do env.test
    const log = srv.log.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    expect(log).toMatch(/Missing required secrets: AUTH_SECRET, STAGING_ADMISSION_SECRET/);
    for (const v of [AUTH, INVITE]) expect(log).not.toContain(v);
  });
});
