// CR.1.5 — convite do ambiente `test` (server/src/test-gate.ts), reaproveitando o token HMAC da
// P1.0 (tools/net/mint-token.mjs). Falha fechada sem segredo; sem cookie válido nada passa (página,
// API, WebSocket) e o DO não é tocado; o token entra só por POST e nunca volta na resposta; a
// alpha (sem TEST_ACCESS) não muda. Valores sintéticos.
import { describe, expect, it } from 'vitest';
import { handler } from '../server/src/worker';
import { ACCESS_COOKIE } from '../server/src/test-gate';
import type { Env } from '../server/src/env';
import { mint } from '../tools/net/mint-token.mjs';
import { spawnSync } from 'node:child_process';

const SECRET = 'segredo-sintetico-do-ambiente-test-0123456789';
const ORIGIN = 'https://vizin-test.exemplo.workers.dev';
const now = () => Math.floor(Date.now() / 1000);
const valid = () => mint(SECRET, 'testador-1', now() + 3600);

function env(over: Partial<Env> = {}) {
  const doCalls: string[] = [];
  const e = {
    ALLOWED_ORIGINS: '', MP_ENABLED: '1', DEV_PROBES: '0', TEST_ACCESS: '1', STAGING_ADMISSION_SECRET: SECRET,
    ROOM: { idFromName: (n: string) => n, get: () => ({ fetch: async (r: Request | string) => { doCalls.push(String(r)); return new Response('do'); } }) },
    ASSETS: { fetch: async () => new Response('página do jogo') },
    ...over,
  } as unknown as Env;
  return { e, doCalls };
}
const get = (path: string, headers: Record<string, string> = {}) => new Request(`${ORIGIN}${path}`, {
  headers: path === '/ws/room' ? { Upgrade: 'websocket', Origin: ORIGIN, 'Sec-WebSocket-Protocol': 'vizin.v1', ...headers } : headers,
});
const post = (token: string, headers: Record<string, string> = { Origin: ORIGIN }) => new Request(`${ORIGIN}/api/access`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ token }).toString(),
});
const withCookie = (token: string) => ({ Cookie: `__Host-vz_session=abc; ${ACCESS_COOKIE}=${token}` });

describe('CR.1.5: convite do ambiente test', () => {
  it('sem segredo (ou fraco): 503 em tudo, inclusive /api/access; o DO não é tocado', async () => {
    for (const secret of [undefined, 'curto']) {
      const { e, doCalls } = env({ STAGING_ADMISSION_SECRET: secret });
      for (const r of [get('/'), get('/api/health'), get('/ws/room'), post(valid())]) {
        const res = await handler.fetch(r, e);
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: 'access_unconfigured' });
      }
      expect(doCalls).toEqual([]);
    }
  });

  it('sem cookie válido: página de convite na navegação; 403 na API e no WebSocket; o DO não é tocado', async () => {
    const { e, doCalls } = env();
    const bad = [
      {}, withCookie('lixo'), withCookie(mint(SECRET, 'testador-1', now() - 10)), // vencido
      withCookie(mint('outro-segredo-com-mais-de-32-caracteres-xyz', 'testador-1', now() + 3600)),
      { Cookie: `vz_access=${valid()}` }, // nome errado
    ];
    for (const h of bad) {
      const page = await handler.fetch(get('/', h), e);
      expect(page.status).toBe(401);
      const html = await page.text();
      expect(html).toContain('action="/api/access"');
      expect(html).not.toContain('página do jogo');
      for (const p of ['/api/health', '/api/session', '/ws/room']) {
        const r = await handler.fetch(get(p, h), e);
        expect({ p, status: r.status, body: await r.json() }).toEqual({ p, status: 403, body: { error: 'access_required' } });
      }
    }
    expect(doCalls).toEqual([]);
  });

  it('POST com token válido: cookie __Host- HttpOnly até o vencimento e volta para /, sem ecoar o token', async () => {
    const { e } = env();
    const exp = now() + 3600;
    const token = mint(SECRET, 'testador-1', exp);
    const r = await handler.fetch(post(token), e);
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/');
    const sc = r.headers.get('set-cookie')!;
    expect(sc.startsWith(`${ACCESS_COOKIE}=${token}; `)).toBe(true);
    for (const a of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) expect(sc).toContain(a);
    expect(Number(/Max-Age=(\d+)/.exec(sc)![1])).toBeGreaterThan(3590);
    expect(await r.text()).toBe('');
  });

  it('com o cookie: o jogo segue igual (página, health e a admissão normal do WebSocket)', async () => {
    const { e } = env();
    const h = withCookie(valid());
    expect(await (await handler.fetch(get('/', h), e)).text()).toBe('página do jogo');
    expect(await (await handler.fetch(get('/api/health', h), e)).json()).toMatchObject({ ok: true });
    // passou pelo convite: a recusa agora é a da admissão da sala (sem sessão/token), não a do convite
    const ws = await handler.fetch(get('/ws/room', h), e);
    expect(ws.status).toBe(401);
    expect(await ws.json()).toEqual({ error: 'unauthorized' });
  });

  it('POST inválido, de outra origem ou outro método: recusado, sem cookie e sem ecoar o que veio', async () => {
    const { e } = env();
    const wrong = await handler.fetch(post('v1.intruso.9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), e);
    expect(wrong.status).toBe(403);
    expect(wrong.headers.get('set-cookie')).toBeNull();
    expect(await wrong.text()).not.toContain('intruso');
    expect((await handler.fetch(post(valid(), { Origin: 'https://evil.example' }), e)).status).toBe(403);
    expect((await handler.fetch(post(valid(), {}), e)).status).toBe(403);
    expect((await handler.fetch(get('/api/access'), e)).status).toBe(405);
  });

  it('alpha (sem TEST_ACCESS): nada muda, nem com o segredo da P1.0 presente', async () => {
    const { e } = env({ TEST_ACCESS: undefined });
    expect(await (await handler.fetch(get('/'), e)).text()).toBe('página do jogo');
    expect((await handler.fetch(get('/api/health'), e)).status).toBe(200);
    expect((await handler.fetch(get('/api/access'), e)).status).toBe(404); // rota só existe no test
  });

  it('a ferramenta da P1.0 gera o link do convite (`--convite`: sem ?net=staging, token só no fragmento)', () => {
    const r = spawnSync(process.execPath, ['tools/net/mint-token.mjs', 'testador-1', '--convite', '--base', ORIGIN, '--days', '1'], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { PATH: process.env.PATH ?? '', STAGING_ADMISSION_SECRET: SECRET },
    });
    expect(r.status).toBe(0);
    const [id, link] = r.stdout.trim().split('\t');
    expect(id).toBe('testador-1');
    expect(link).toMatch(new RegExp(`^${ORIGIN}/#token=v1\\.testador-1\\.\\d+\\.[A-Za-z0-9_-]{43}$`));
  });
});
