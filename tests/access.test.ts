// CR.1.5 — barreira do Cloudflare Access no Worker (ambiente `test`): JWT RS256 assinado por uma
// chave gerada aqui (dados sintéticos), chaves servidas por um `fetch` dublê. Falha fechada sem
// configuração, 403 sem token válido em TODA rota (página, health, API, WebSocket), sem tocar no
// Durable Object, e nenhuma mudança quando ACCESS_REQUIRED não é "1" (alpha).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { accessConfig, accessGate, resetAccessKeys, verifyAccessJwt } from '../server/src/access';
import { handler } from '../server/src/worker';
import type { Env } from '../server/src/env';

const TEAM = 'equipe-teste.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const ORIGIN = 'https://vizin-test.exemplo.workers.dev';
const NOW = 1_800_000_000_000;

let priv: CryptoKey;
let jwk: JsonWebKey;
let other: CryptoKey;
beforeAll(async () => {
  const gen = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;
  const a = await gen();
  const b = await gen();
  priv = a.privateKey;
  other = b.privateKey;
  jwk = await crypto.subtle.exportKey('jwk', a.publicKey);
});
afterEach(() => { resetAccessKeys(); vi.unstubAllGlobals(); });

const enc = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
async function sign(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid: 'k1', typ: 'JWT' }, key = priv): Promise<string> {
  const head = `${enc(header)}.${enc(claims)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head));
  return `${head}.${Buffer.from(sig).toString('base64url')}`;
}
const good = (over: Record<string, unknown> = {}) => sign({ iss: `https://${TEAM}`, aud: [AUD], exp: NOW / 1000 + 600, nbf: NOW / 1000 - 10, email: 'pessoa@exemplo.invalid', ...over });
function certs(kid = 'k1') {
  const urls: string[] = [];
  const f = async (url: string) => { urls.push(url); return { keys: [{ ...jwk, kid, alg: 'RS256' }], public_cert: { kid, cert: 'x' } }; };
  return { f, urls };
}
const cfg = { team: TEAM, aud: AUD };

describe('CR.1.5: JWT do Access', () => {
  it('aceita o token válido e busca as chaves só na equipe do Access (uma vez, em cache)', async () => {
    const { f, urls } = certs();
    expect(await verifyAccessJwt(await good(), cfg, NOW, f)).toBe(true);
    expect(await verifyAccessJwt(await good(), cfg, NOW + 1000, f)).toBe(true);
    expect(urls).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
  });

  it('recusa aud, iss, exp, nbf, algoritmo, kid, assinatura e forma errados', async () => {
    const { f } = certs();
    const bad: Array<[string, string]> = [
      ['aud de outra aplicação', await good({ aud: ['b'.repeat(64)] })],
      ['emissor de outra equipe', await good({ iss: 'https://outra.cloudflareaccess.com' })],
      ['vencido', await good({ exp: NOW / 1000 - 31 })],
      ['sem exp', await good({ exp: undefined })],
      ['ainda não vale', await good({ nbf: NOW / 1000 + 120 })],
      ['alg none', `${enc({ alg: 'none', kid: 'k1' })}.${enc({ iss: `https://${TEAM}`, aud: AUD, exp: NOW / 1000 + 600 })}.`],
      ['alg HS256', await sign({ iss: `https://${TEAM}`, aud: AUD, exp: NOW / 1000 + 600 }, { alg: 'HS256', kid: 'k1' })],
      ['kid desconhecido', await sign({ iss: `https://${TEAM}`, aud: AUD, exp: NOW / 1000 + 600 }, { alg: 'RS256', kid: 'k9' })],
      ['assinado por outra chave', await sign({ iss: `https://${TEAM}`, aud: AUD, exp: NOW / 1000 + 600 }, undefined, other)],
      ['malformado', 'abc.def'],
      ['enorme', 'a'.repeat(9000)],
      ['vazio', ''],
    ];
    for (const [what, token] of bad) expect({ what, ok: await verifyAccessJwt(token, cfg, NOW, f) }).toEqual({ what, ok: false });
  });

  it('kid desconhecido busca as chaves de novo no máximo 1 vez por minuto (token forjado não amplifica pedidos)', async () => {
    const { f, urls } = certs();
    const forged = await sign({ iss: `https://${TEAM}`, aud: AUD, exp: NOW / 1000 + 600 }, { alg: 'RS256', kid: 'kx' });
    for (let i = 0; i < 20; i++) await verifyAccessJwt(forged, cfg, NOW + i * 100, f);
    expect(urls.length).toBe(1);
    await verifyAccessJwt(forged, cfg, NOW + 61_000, f);
    expect(urls.length).toBe(2);
  });

  it('falha da busca das chaves = recusa (nunca aceita sem verificar)', async () => {
    const f = async () => { throw new Error('rede'); };
    expect(await verifyAccessJwt(await good(), cfg, NOW, f)).toBe(false);
  });

  it('configuração: só equipes *.cloudflareaccess.com e AUD de 64 hexadecimais; o resto é `misconfigured`', () => {
    expect(accessConfig({})).toEqual({ kind: 'off' });
    expect(accessConfig({ ACCESS_REQUIRED: '0', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD })).toEqual({ kind: 'off' });
    expect(accessConfig({ ACCESS_REQUIRED: '1', ACCESS_TEAM_DOMAIN: `https://${TEAM}/`, ACCESS_AUD: AUD.toUpperCase() })).toEqual({ kind: 'on', team: TEAM, aud: AUD });
    for (const team of ['', 'evil.example', 'x.cloudflareaccess.com.evil.example', 'a/b.cloudflareaccess.com', '169.254.169.254', 'cloudflareaccess.com']) {
      expect(accessConfig({ ACCESS_REQUIRED: '1', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: AUD }).kind, team).toBe('misconfigured');
    }
    expect(accessConfig({ ACCESS_REQUIRED: '1', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'curto' }).kind).toBe('misconfigured');
    expect(accessConfig({ ACCESS_REQUIRED: '1', ACCESS_TEAM_DOMAIN: TEAM }).kind).toBe('misconfigured');
  });
});

describe('CR.1.5: barreira no Worker', () => {
  function env(over: Partial<Env> = {}) {
    const doCalls: string[] = [];
    const e = {
      ALLOWED_ORIGINS: '', MP_ENABLED: '1', DEV_PROBES: '0', AUTH_MODE: 'token', STAGING_ADMISSION_SECRET: 's'.repeat(40),
      ROOM: { idFromName: (n: string) => n, get: () => ({ fetch: async (r: Request | string) => { doCalls.push(String(r)); return new Response('do'); } }) },
      ASSETS: { fetch: async () => new Response('página') },
      ...over,
    } as unknown as Env;
    return { e, doCalls };
  }
  const paths = ['/', '/index.html', '/api/health', '/api/session', '/api/admin', '/ws/room'];
  const req = (path: string, headers: Record<string, string> = {}) => new Request(`${ORIGIN}${path}`, {
    headers: path === '/ws/room' ? { Upgrade: 'websocket', Origin: ORIGIN, 'Sec-WebSocket-Protocol': 'vizin.v1', ...headers } : headers,
  });

  it('ACCESS_REQUIRED=1 sem equipe/AUD: 503 em todas as rotas (falha fechada), sem tocar no DO', async () => {
    const { e, doCalls } = env({ ACCESS_REQUIRED: '1' });
    for (const p of paths) {
      const r = await handler.fetch(req(p), e);
      expect({ p, status: r.status }).toEqual({ p, status: 503 });
      expect(await r.json()).toEqual({ error: 'access_unconfigured' });
    }
    expect(doCalls).toEqual([]);
  });

  it('com equipe/AUD e sem token válido: 403 em todas as rotas, inclusive a página e o upgrade do WebSocket', async () => {
    const { f } = certs();
    vi.stubGlobal('fetch', async (u: string) => new Response(JSON.stringify(await f(u))));
    const { e, doCalls } = env({ ACCESS_REQUIRED: '1', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD });
    const forged = await sign({ iss: `https://${TEAM}`, aud: AUD, exp: Date.now() / 1000 + 600 }, undefined, other);
    for (const p of paths) {
      for (const h of [{}, { 'Cf-Access-Jwt-Assertion': forged }, { Cookie: 'CF_Authorization=qualquer' }] as Array<Record<string, string>>) {
        const r = await handler.fetch(req(p, h), e);
        expect({ p, status: r.status }).toEqual({ p, status: 403 });
      }
    }
    expect(doCalls).toEqual([]);
  });

  it('com token válido segue o caminho normal (página, health e admissão do WebSocket)', async () => {
    const { f } = certs();
    vi.stubGlobal('fetch', async (u: string) => new Response(JSON.stringify(await f(u))));
    const { e } = env({ ACCESS_REQUIRED: '1', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD });
    const t = await sign({ iss: `https://${TEAM}`, aud: AUD, exp: Date.now() / 1000 + 600 });
    const h = { 'Cf-Access-Jwt-Assertion': t };
    expect(await (await handler.fetch(req('/', h), e)).text()).toBe('página');
    expect(await (await handler.fetch(req('/api/health', h), e)).json()).toMatchObject({ ok: true });
    // passou pela barreira: a recusa agora é a da admissão (sem token da sala), não a do Access
    expect((await handler.fetch(req('/ws/room', h), e)).status).toBe(401);
  });

  it('alpha (sem ACCESS_REQUIRED): nada muda e nenhuma chave é buscada', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { e } = env();
    expect(await (await handler.fetch(req('/'), e)).text()).toBe('página');
    expect((await handler.fetch(req('/api/health'), e)).status).toBe(200);
    expect(await accessGate(req('/'), e)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
