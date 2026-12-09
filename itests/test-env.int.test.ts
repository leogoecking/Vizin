// CR.1.5 — ambiente `test` no runtime real (workerd via `wrangler dev -c wrangler.test.jsonc
// --env test`), com D1 local e as migrations reais. Prova, LOCAL, o que a unidade não alcança:
// com `run_worker_first: true` a própria página passa pela barreira do Access; sem equipe/AUD o
// ambiente recusa tudo (503); com eles e sem JWT, 403 em todas as rotas, inclusive o upgrade do
// WebSocket. Valores sintéticos; nenhum pedido sai para a rede (sem token não há busca de chaves).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { startDevServer, type DevServer } from '../tools/net/devserver';

const PORT = 8990 + Math.floor(Math.random() * 100);
const base = `http://127.0.0.1:${PORT}`;
const AUTH = randomBytes(32).toString('base64url');
const AUD = randomBytes(32).toString('hex');
const PATHS = ['/', '/index.html', '/qualquer/rota', '/api/health', '/api/session'];

/** Status HTTP do pedido de upgrade (o `fetch` do Node não envia `Upgrade`). */
function wsStatus(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/ws/room', headers: {
      Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Protocol': 'vizin.v1', Origin: `http://127.0.0.1:${port}`, Cookie: 'CF_Authorization=forjado',
    } });
    req.on('response', (r) => { r.resume(); resolve(r.statusCode ?? 0); });
    req.on('upgrade', (_r, sock) => { sock.destroy(); resolve(101); });
    req.on('error', reject);
    req.end();
  });
}

describe('ambiente test sem equipe/AUD do Access (falha fechada)', () => {
  let srv: DevServer;
  beforeAll(async () => {
    srv = await startDevServer(PORT, { config: { file: 'wrangler.test.jsonc', env: 'test', vars: { AUTH_SECRET: AUTH }, migrate: true } });
  }, 120_000);
  afterAll(async () => { await srv?.stop(); });

  it('503 access_unconfigured em todas as rotas, inclusive a página e o WebSocket', async () => {
    for (const p of PATHS) {
      const r = await fetch(`${base}${p}`);
      expect({ p, status: r.status, body: await r.json() }).toEqual({ p, status: 503, body: { error: 'access_unconfigured' } });
    }
    expect(await wsStatus(PORT)).toBe(503);
    expect(srv.log.join('\n')).not.toContain(AUTH);
  });
});

describe('ambiente test com o Access configurado e sem JWT', () => {
  let srv: DevServer;
  beforeAll(async () => {
    srv = await startDevServer(PORT + 100, {
      config: { file: 'wrangler.test.jsonc', env: 'test', vars: { AUTH_SECRET: AUTH, ACCESS_TEAM_DOMAIN: 'equipe-sintetica.cloudflareaccess.com', ACCESS_AUD: AUD }, migrate: true },
    });
  }, 120_000);
  afterAll(async () => { await srv?.stop(); });
  const b = () => `http://127.0.0.1:${PORT + 100}`;

  it('403 access_required em todas as rotas; a página (asset estático) também não sai', async () => {
    for (const p of PATHS) {
      const r = await fetch(`${b()}${p}`, { headers: { Cookie: 'CF_Authorization=forjado' } });
      const text = await r.text();
      expect({ p, status: r.status }).toEqual({ p, status: 403 });
      expect(text).toBe('{"error":"access_required"}');
      expect(text).not.toContain('<html');
    }
    expect(await wsStatus(PORT + 100)).toBe(403);
    expect(srv.log.join('\n')).not.toContain(AUD);
  });

  it('o Wrangler aplica o `secrets.required` do ambiente: avisa dos 3 secrets e nunca mostra valores', () => {
    // `--var` não conta como secret: o aviso prova que a lista exigida é a do env.test. No deploy
    // remoto, a mesma lista é conferida pelo Wrangler (documentação da Cloudflare, Secrets).
    const log = srv.log.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    expect(log).toMatch(/Missing required secrets: AUTH_SECRET, ACCESS_TEAM_DOMAIN, ACCESS_AUD/);
    for (const v of [AUTH, AUD]) expect(log).not.toContain(v);
  });
});
