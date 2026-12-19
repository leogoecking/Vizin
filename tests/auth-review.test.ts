// Revisão pré-merge do PR #12 — reproduções determinísticas dos achados (ver docs/p1.2a §13).
import { describe, expect, it } from 'vitest';
import { createHandler } from '../server/src/worker';
import type { Env } from '../server/src/env';
import { Guard, RULES } from '../server/src/auth/guard';
import { TERMS_VERSION } from '../server/src/auth/store';
import { SUBPROTOCOL } from '../src/net/protocol';
import { SqliteD1, legacyAccountFixture } from './helpers/d1-sqlite';

const ORIGIN = 'https://colai.vizin.workers.dev';
const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);

export function rig(over: Partial<Env> = {}, fetcher?: (u: string, i: RequestInit) => Promise<Response>) {
  const db = new SqliteD1();
  let seed = 7;
  const clock = { t: T0 };
  const h = createHandler({
    guard: new Guard(), now: () => clock.t,
    rand: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; b[i] = seed >>> 24; } return b; },
    fetch: fetcher ?? (async () => Response.json({ success: false })),
  });
  const env = {
    ALLOWED_ORIGINS: '', MP_ENABLED: '1', DEV_PROBES: '0', AUTH_MODE: 'session', AUTH_SECRET: SECRET, SIGNUP_ENABLED: '1', DB: db,
    ROOM: { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response('do') }) },
    ASSETS: { fetch: async () => new Response('asset') },
    ...over,
  } as unknown as Env;
  return { db, env, clock, call: (r: Request) => h.fetch(r, env) };
}
const req = (path: string, i: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}) => new Request(`${ORIGIN}${path}`, {
  method: i.method ?? 'GET',
  headers: { Origin: ORIGIN, 'CF-Connecting-IP': i.ip ?? '203.0.113.7', ...(i.cookie ? { Cookie: i.cookie } : {}), ...(i.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: i.body !== undefined ? JSON.stringify(i.body) : undefined,
});
const signup = (r: ReturnType<typeof rig>, nickname: string, ip = '203.0.113.7') =>
  r.call(req('/api/session', { method: 'POST', body: { nickname, adult: true, terms: TERMS_VERSION }, ip }));
const randCookie = (i: number) => `__Host-vz_session=${(i.toString(36) + 'Q'.repeat(43)).slice(0, 43)}`;

describe('achado 1: limites de cadastro atômicos no D1', () => {
  it('teto diário: 20 cadastros simultâneos de nicknames diferentes (redes diferentes) criam exatamente o teto', async () => {
    const r = rig({ SIGNUP_DAILY_CAP: '5' });
    r.db.delay = 2; // I/O intercala: as leituras de todos acontecem antes de qualquer gravação
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => signup(r, `pessoa${i}`, `198.51.100.${i + 1}`)));
    expect(all.filter((x) => x.status === 201)).toHaveLength(5);
    expect(r.db.count('users')).toBe(0);
    expect(r.db.count('guest_sessions')).toBe(5);
  });

  it('teto por rede/hora: 8 simultâneos da mesma rede com teto 3 criam exatamente 3', async () => {
    const r = rig({ SIGNUP_NET_HOURLY_CAP: '3' });
    r.db.delay = 2;
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => signup(r, `rede${i}`)));
    expect(all.filter((x) => x.status === 201)).toHaveLength(3);
    expect(all.filter((x) => x.status === 429)).toHaveLength(5);
    expect(r.db.count('guest_sessions')).toBe(3);
  });

  it('interruptor ligado durante cadastros em voo: nenhum cadastro passa depois que a linha existe', async () => {
    const r = rig();
    r.db.delay = 3;
    // o operador liga o interruptor depois das checagens e antes da 1ª gravação
    r.db.beforeBatch = () => { r.db.db.exec("INSERT OR IGNORE INTO flags (key, value, updated_at) VALUES ('signup_paused', '1', 0)"); };
    const all = await Promise.all(Array.from({ length: 6 }, (_, i) => signup(r, `voo${i}`, `198.51.100.${i + 1}`)));
    expect(all.every((x) => x.status === 403)).toBe(true);
    expect(r.db.count('users')).toBe(0);
  });
});

describe('achado 2: limites antes do D1 em todas as rotas autenticadas', () => {
  for (const [name, mk] of [
    ['PUT /api/look', (c: string) => req('/api/look', { method: 'PUT', cookie: c, body: { look: {} } })],
    ['DELETE /api/session', (c: string) => req('/api/session', { method: 'DELETE', cookie: c })],
    ['GET /api/session', (c: string) => req('/api/session', { cookie: c })],
  ] as const) {
    it(`${name}: cookies aleatórios de uma rede param de chegar ao D1 no limite por rede`, async () => {
      const r = rig();
      const n = RULES.lookupNet.burst + 40;
      for (let i = 0; i < n; i++) await r.call(mk(randCookie(i)));
      expect(r.db.queries).toBeLessThanOrEqual(RULES.lookupNet.burst);
    });
  }

  it('o mesmo cookie inexistente repetido consulta o D1 uma vez (cache negativo)', async () => {
    const r = rig();
    for (let i = 0; i < 50; i++) await r.call(req('/api/session', { cookie: randCookie(1), ip: `198.51.100.${i % 250}` }));
    expect(r.db.queries).toBe(1);
  });

  it('cookie malformado nunca chega ao D1; outra rede (CGNAT vizinho) segue atendida', async () => {
    const r = rig();
    for (const c of ['__Host-vz_session=curto', '__Host-vz_session=' + '!'.repeat(43), 'x=1']) {
      for (const p of ['/api/session']) expect((await r.call(req(p, { cookie: c }))).status).toBe(401);
      expect((await r.call(req('/api/look', { method: 'PUT', cookie: c, body: { look: {} } }))).status).toBe(401);
    }
    expect(r.db.queries).toBe(0);
    for (let i = 0; i < RULES.lookupNet.burst + 40; i++) await r.call(req('/api/session', { cookie: randCookie(i) }));
    const before = r.db.queries;
    const s = await signup(r, 'vizinha', '198.51.100.99');
    expect(s.status).toBe(201);
    const c = (s.headers.get('set-cookie') ?? '').split(';')[0];
    expect((await r.call(req('/api/session', { cookie: c, ip: '198.51.100.99' }))).status).toBe(200);
    expect(r.db.queries).toBeGreaterThan(before);
  });

  it('upgrade do WebSocket: o limite por sessão vale antes do D1', async () => {
    const r = rig();
    const s = await signup(r, 'ana');
    const cookie = (s.headers.get('set-cookie') ?? '').split(';')[0];
    const ws = () => new Request(`${ORIGIN}/ws/room`, { headers: { Origin: ORIGIN, Upgrade: 'websocket', 'Sec-WebSocket-Protocol': SUBPROTOCOL, Cookie: cookie, 'CF-Connecting-IP': '203.0.113.7' } });
    const q0 = r.db.queries;
    for (let i = 0; i < RULES.connectSession.burst + 20; i++) await r.call(ws());
    expect(r.db.queries - q0).toBe(RULES.connectSession.burst);
  });
});

describe('achado 3 (servidor): aparência sem regressão de versão e com cotas atômicas', () => {
  async function account(r: ReturnType<typeof rig>, nick = 'ana', ip = '203.0.113.7') {
    const s = await signup(r, nick, ip);
    await legacyAccountFixture(r.db, s);
    return (s.headers.get('set-cookie') ?? '').split(';')[0];
  }
  const put = (r: ReturnType<typeof rig>, cookie: string, look: unknown, rev: number, ip = '203.0.113.7') =>
    r.call(req('/api/look', { method: 'PUT', cookie, body: { look, rev }, ip }));
  const stored = (r: ReturnType<typeof rig>) => r.db.db.prepare('SELECT look, rev FROM looks').get() as { look: string; rev: number };

  it('versão antiga que chega depois não sobrescreve a mais nova (PUTs concorrentes fora de ordem)', async () => {
    const r = rig();
    const cookie = await account(r);
    r.db.delay = 2;
    const [a, b] = await Promise.all([put(r, cookie, { body: 'urban', expression: 'happy' }, 200), put(r, cookie, { body: 'urban', expression: 'neutral' }, 100)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const late = await put(r, cookie, { body: 'urban', expression: 'neutral' }, 150);
    expect(await late.json()).toMatchObject({ applied: false, rev: 200 });
    expect(stored(r).rev).toBe(200);
    expect(JSON.parse(stored(r).look).expression).toBe('happy');
  });

  it('revisão inválida é recusada antes do D1', async () => {
    const r = rig();
    const cookie = await account(r);
    const q0 = r.db.queries;
    for (const rev of [0, -1, 1.5, '9', null, 2 ** 60]) { r.clock.t += 61_000; expect((await r.call(req('/api/look', { method: 'PUT', cookie, body: { look: {}, rev } }))).status).toBe(400); }
    expect(r.db.queries).toBe(q0);
  });

  it('teto por conta/dia aplicado na gravação; volta no dia seguinte', async () => {
    const r = rig({ LOOK_ACCOUNT_DAILY_CAP: '3' });
    const cookie = await account(r);
    const codes: number[] = [];
    for (let i = 1; i <= 5; i++) { r.clock.t += 61_000; codes.push((await put(r, cookie, { body: 'urban' }, i)).status); }
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    const q = await put(r, cookie, { body: 'urban' }, 9);
    expect(await q.json()).toMatchObject({ error: 'look_quota', scope: 'account' });
    expect(stored(r).rev).toBe(3);
    r.clock.t += 24 * 3600_000;
    expect((await put(r, cookie, { body: 'urban' }, 10)).status).toBe(200);
  });

  it('teto global/dia atômico: 12 contas simultâneas com teto 5 gravam exatamente 5; o contador só conta as gravadas', async () => {
    const r = rig({ LOOK_GLOBAL_DAILY_CAP: '5' });
    const cookies: string[] = [];
    for (let i = 0; i < 12; i++) cookies.push(await account(r, `conta${i}`, `198.51.100.${i + 1}`));
    r.db.delay = 2;
    const all = await Promise.all(cookies.map((c, i) => put(r, c, { body: 'urban' }, 1, `198.51.100.${i + 1}`)));
    expect(all.filter((x) => x.status === 200)).toHaveLength(5);
    expect(all.filter((x) => x.status === 429)).toHaveLength(7);
    expect(r.db.count('looks')).toBe(5);
    const g = r.db.db.prepare("SELECT n FROM counters WHERE win LIKE 'l:%'").get() as { n: number };
    expect(g.n).toBe(5);
    // revisão repetida (reenvio) não grava nem conta
    await put(r, cookies[all.findIndex((x) => x.status === 200)], { body: 'urban' }, 1);
    expect((r.db.db.prepare("SELECT n FROM counters WHERE win LIKE 'l:%'").get() as { n: number }).n).toBe(5);
  });

  it('Turnstile: chave secreta de teste dispensa hostname/ação (respostas de teste vêm com example.com)', async () => {
    const r = rig({ TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET: '1x0000000000000000000000000000000AA' },
      async () => Response.json({ success: true, hostname: 'example.com' }));
    await signup(r, 'ana');
    for (let i = 0; i < 5; i++) await signup(r, '_invalido');
    const res = await r.call(req('/api/session', { method: 'POST', body: { nickname: 'teste_ok', adult: true, terms: TERMS_VERSION, turnstile: 'XXXX.DUMMY.TOKEN.XXXX' } }));
    expect(res.status).toBe(201);
  });
});
