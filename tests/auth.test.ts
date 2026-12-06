// P1.2a — identidade e acesso (ADR-0010): sessão, autorização, nickname duplicado, concorrência,
// expiração, revogação e abuso. Determinístico: relógio e aleatoriedade injetados; D1 = node:sqlite
// com as migrations reais (a integração com o D1 local do wrangler fica em itests/).
import { describe, expect, it } from 'vitest';
import { createHandler } from '../server/src/worker';
import type { Env } from '../server/src/env';
import { Guard, BLOCK_BASE_MS, RULES } from '../server/src/auth/guard';
import { netPrefix, sessionCookie, sessionTokenFrom, sha256Hex, newUserId, USER_ID_RE, SESSION_TTL_MS, SESSION_RENEW_MS } from '../server/src/auth/primitives';
import { TERMS_VERSION } from '../server/src/auth/store';
import { checkNickname, normalizeNick } from '../src/account/nickname';
import { SUBPROTOCOL, TOKEN_PREFIX } from '../src/net/protocol';
import { mint } from '../tools/net/mint-token.mjs';
import { SqliteD1 } from './helpers/d1-sqlite';

const ORIGIN = 'https://colai.vizin.workers.dev';
const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);

function rig(over: Partial<Env> = {}, opts: { fetch?: (u: string, i: RequestInit) => Promise<Response> } = {}) {
  const db = new SqliteD1();
  const doCalls: Request[] = [];
  let seed = 1;
  const clock = { t: T0 };
  const guard = new Guard();
  const fetches: Array<{ url: string; body: string }> = [];
  const h = createHandler({
    guard, now: () => clock.t,
    rand: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; b[i] = seed >>> 24; } return b; },
    fetch: async (u, i) => { fetches.push({ url: u, body: String(i.body) }); return opts.fetch ? opts.fetch(u, i) : Response.json({ success: false }); },
  });
  const env = {
    ALLOWED_ORIGINS: '', STAGING_ADMISSION_SECRET: SECRET, MP_ENABLED: '1', DEV_PROBES: '0',
    AUTH_MODE: 'session', AUTH_SECRET: SECRET, SIGNUP_ENABLED: '1', DB: db,
    ROOM: {
      idFromName: (n: string) => n,
      get: () => ({ fetch: async (r: Request | string) => { doCalls.push(typeof r === 'string' ? new Request(r) : r); return new Response('do'); } }),
    },
    ASSETS: { fetch: async () => new Response('asset') },
    ...over,
  } as unknown as Env;
  const call = (req: Request) => h.fetch(req, env);
  return { db, env, call, clock, guard, doCalls, fetches };
}

type Init = { method?: string; body?: unknown; cookie?: string | null; origin?: string | null; ip?: string; headers?: Record<string, string> };
function req(path: string, i: Init = {}): Request {
  const headers: Record<string, string> = { 'CF-Connecting-IP': i.ip ?? '203.0.113.7', ...(i.headers ?? {}) };
  if (i.origin !== null) headers.Origin = i.origin ?? ORIGIN;
  if (i.cookie) headers.Cookie = i.cookie;
  let body: string | undefined;
  if (i.body !== undefined) { body = typeof i.body === 'string' ? i.body : JSON.stringify(i.body); headers['Content-Type'] ??= 'application/json'; }
  return new Request(`${ORIGIN}${path}`, { method: i.method ?? 'GET', headers, body });
}
const signupBody = (nickname: string, extra: Record<string, unknown> = {}) => ({ nickname, adult: true, terms: TERMS_VERSION, ...extra });
const cookieOf = (r: Response) => { const sc = r.headers.get('set-cookie') ?? ''; return sc.split(';')[0]; };
const wsReq = (i: Init & { proto?: string } = {}) => {
  const r = req('/ws/room', i);
  const h = new Headers(r.headers); h.set('Upgrade', 'websocket'); h.set('Sec-WebSocket-Protocol', i.proto ?? SUBPROTOCOL);
  return new Request(r.url, { headers: h });
};
async function signup(r: ReturnType<typeof rig>, nick: string, i: Init = {}) {
  const res = await r.call(req('/api/session', { method: 'POST', body: signupBody(nick), ...i }));
  return { res, cookie: cookieOf(res), json: await res.clone().json() as Record<string, unknown> };
}

describe('nickname (regras compartilhadas)', () => {
  it('forma canônica une acentos, caixa e separadores; o banco recebe a forma canônica', () => {
    expect(normalizeNick('Léo_Silva')).toBe('leo_silva');
    expect(normalizeNick('LEO-SILVA')).toBe(normalizeNick('leo.silva'));
    expect(checkNickname('  Ñandu99 ')).toEqual({ ok: true, display: 'Ñandu99', norm: 'nandu99' });
  });
  it('recusa tamanho, alfabetos sósias, compatibilidade, separadores nas pontas e reservados', () => {
    for (const n of ['ab', 'x'.repeat(21), 42, null, 'a'.repeat(100)]) expect(checkNickname(n)).toMatchObject({ ok: false, error: 'length' });
    for (const n of ['Аdmin', 'ﬁsh', '١٢٣abc', '_ana', 'ana-', 'a__b', 'ana silva', 'ana<b>', 'ＡＮＡ']) expect(checkNickname(n)).toMatchObject({ ok: false, error: 'chars' });
    for (const n of ['admin', 'Moderador', 'VIZIN', 's.u.p.o.r.t.e', 'Bot']) expect(checkNickname(n)).toMatchObject({ ok: false, error: 'reserved' });
  });
});

describe('primitivos de sessão', () => {
  it('cookie __Host- com Secure, HttpOnly, SameSite=Lax, Path=/ e sem Domain', () => {
    const c = sessionCookie('a'.repeat(43));
    expect(c).toMatch(/^__Host-vz_session=a{43}; /);
    for (const attr of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', `Max-Age=${SESSION_TTL_MS / 1000}`]) expect(c).toContain(attr);
    expect(c).not.toMatch(/Domain/i);
  });
  it('lê só um token bem formado do cookie certo', () => {
    const t = 'A'.repeat(43);
    expect(sessionTokenFrom(`x=1; __Host-vz_session=${t}; y=2`)).toBe(t);
    expect(sessionTokenFrom('vz_session=' + t)).toBeNull();
    expect(sessionTokenFrom('__Host-vz_session=curto')).toBeNull();
    expect(sessionTokenFrom(`__Host-vz_session=${t}'--`)).toBeNull();
    expect(sessionTokenFrom(null)).toBeNull();
  });
  it('ids do servidor: aleatórios, formato fixo, sem relação com nickname', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newUserId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(USER_ID_RE);
  });
  it('rede: IPv4 inteiro (CGNAT não agrupa vizinhos), IPv6 pelo /64', () => {
    expect(netPrefix('100.64.1.2')).toBe('v4:100.64.1.2');
    expect(netPrefix('2804:14c:abcd:12::1')).toBe(netPrefix('2804:14c:abcd:12:ffff:1:2:3'));
    expect(netPrefix('2804:14c:abcd:12::1')).not.toBe(netPrefix('2804:14c:abcd:13::1'));
    expect(netPrefix('lixo')).toBe('unknown');
    expect(netPrefix(null)).toBe('unknown');
  });
});

describe('cadastro e sessão', () => {
  it('cadastro público fechado por padrão: 403 sem tocar no D1', async () => {
    const r = rig({ SIGNUP_ENABLED: undefined });
    const { res } = await signup(r, 'ana');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'signup_closed' });
    expect(r.db.queries).toBe(0);
    const s = await r.call(req('/api/session'));
    expect(await s.json()).toMatchObject({ error: 'no_session', signup: false });
  });

  it('modo token (padrão do staging atual): a API de sessão não existe; modo sessão sem D1/segredo: 503', async () => {
    expect((await rig({ AUTH_MODE: undefined }).call(req('/api/session'))).status).toBe(404);
    expect((await rig({ DB: undefined }).call(req('/api/session'))).status).toBe(503);
    expect((await rig({ AUTH_SECRET: 'curto' }).call(req('/api/session'))).status).toBe(503);
    const h = await (await rig().call(req('/api/health'))).json();
    expect(h.auth).toBe('session');
  });

  it('cria conta e sessão: cookie seguro; o D1 guarda só o SHA-256; id independente do nickname', async () => {
    const r = rig();
    const { res, cookie, json } = await signup(r, 'Léo_Silva', { body: signupBody('Léo_Silva', { look: { body: 'b' } }) });
    expect(res.status).toBe(201);
    const sc = res.headers.get('set-cookie')!;
    for (const a of ['__Host-vz_session=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) expect(sc).toContain(a);
    const token = cookie.split('=')[1];
    const user = json.user as { id: string; nickname: string };
    expect(user.nickname).toBe('Léo_Silva');
    expect(user.id).toMatch(USER_ID_RE);
    const row = r.db.db.prepare('SELECT * FROM sessions').get() as Record<string, unknown>;
    expect(row.id_hash).toBe(await sha256Hex(token));
    expect(JSON.stringify(r.db.db.prepare('SELECT * FROM sessions, users').all())).not.toContain(token);
    const u = r.db.db.prepare('SELECT * FROM users').get() as Record<string, unknown>;
    expect(u).toMatchObject({ nickname: 'Léo_Silva', nickname_norm: 'leo_silva', terms_version: TERMS_VERSION, adult_declared_at: T0 });
    // nada derivado do IP fica na conta
    expect(JSON.stringify(u)).not.toContain('203.0.113.7');
    expect(JSON.stringify(r.db.db.prepare('SELECT * FROM counters').all())).not.toContain('203.0.113');
  });

  it('o mesmo navegador recupera identidade e aparência; aparência saneada no servidor', async () => {
    const r = rig();
    const { cookie, json } = await signup(r, 'ana', { body: signupBody('ana', { look: { body: 'urban', items: { 'hat.x': 'nao-existe' } } }) });
    const me = await (await r.call(req('/api/session', { cookie }))).json();
    expect(me.user.nickname).toBe('ana');
    expect(me.look).toEqual(json.look);
    expect(me.look.body).toBe('urban');
    expect(JSON.stringify(me.look)).not.toContain('nao-existe');
  });

  it('exige 18+ e aceite da versão vigente dos termos; recusa campos desconhecidos', async () => {
    const r = rig();
    const bad = async (body: unknown) => (await r.call(req('/api/session', { method: 'POST', body }))).json();
    expect(await bad({ nickname: 'ana', terms: TERMS_VERSION })).toMatchObject({ error: 'adult_required' });
    expect(await bad({ nickname: 'ana', adult: 'sim', terms: TERMS_VERSION })).toMatchObject({ error: 'adult_required' });
    expect(await bad({ nickname: 'ana', adult: true, terms: true })).toMatchObject({ error: 'terms_required' });
    expect(await bad({ ...signupBody('ana'), role: 'admin' })).toMatchObject({ error: 'bad_field' });
    expect(await bad({ ...signupBody('ana'), id: 'u_aaaaaaaaaaaaaaaaaaaaaaaaaa' })).toMatchObject({ error: 'bad_field' });
    expect(await bad([1])).toMatchObject({ error: 'bad_json' });
    expect(r.db.count('users')).toBe(0);
  });

  it('CSRF e formato: Origin obrigatório e permitido, JSON, tamanho', async () => {
    const r = rig();
    expect((await r.call(req('/api/session', { method: 'POST', body: signupBody('ana'), origin: null }))).status).toBe(403);
    expect((await r.call(req('/api/session', { method: 'POST', body: signupBody('ana'), origin: 'https://evil.example' }))).status).toBe(403);
    expect((await r.call(req('/api/session', { method: 'POST', body: 'nickname=ana', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }))).status).toBe(415);
    expect((await r.call(req('/api/session', { method: 'POST', body: 'text/plain', headers: { 'Content-Type': 'text/plain' } }))).status).toBe(415);
    expect((await r.call(req('/api/session', { method: 'POST', body: JSON.stringify(signupBody('ana', { look: 'x'.repeat(3000) })) }))).status).toBe(413);
    expect((await r.call(req('/api/session', { method: 'POST', body: '{nope' }))).status).toBe(400);
    expect((await r.call(req('/api/session', { method: 'DELETE', origin: 'https://evil.example' }))).status).toBe(403);
    expect((await r.call(req('/api/look', { method: 'PUT', body: { look: {} }, origin: null }))).status).toBe(403);
    expect(r.db.count('users')).toBe(0);
  });

  it('nickname duplicado pela forma canônica: 409 e nenhuma gravação parcial', async () => {
    const r = rig();
    expect((await signup(r, 'Léo_Silva')).res.status).toBe(201);
    for (const n of ['leo.silva', 'LEO-SILVA', 'léo_silva']) {
      const { res, json } = await signup(r, n, { ip: '198.51.100.9' });
      expect(res.status).toBe(409);
      expect(json).toMatchObject({ error: 'nickname', reason: 'taken' });
    }
    expect(r.db.count('users')).toBe(1);
    expect(r.db.count('sessions')).toBe(1);
  });

  it('concorrência: 12 cadastros simultâneos do mesmo nickname criam exatamente 1 conta', async () => {
    const r = rig();
    r.db.delay = 2; // I/O intercala os pedidos
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => signup(r, i % 2 ? 'Zé.Mané' : 'ze_mane', { ip: `198.51.100.${i + 1}` })));
    expect(all.filter((x) => x.res.status === 201)).toHaveLength(1);
    expect(all.filter((x) => x.res.status === 409)).toHaveLength(11);
    expect(r.db.count('users')).toBe(1);
    expect(r.db.count('sessions')).toBe(1);
    expect(r.db.count('looks')).toBe(0);
  });

  it('não cria segunda conta por cima de uma sessão válida no mesmo navegador', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    const res = await r.call(req('/api/session', { method: 'POST', body: signupBody('bia'), cookie }));
    expect(res.status).toBe(409);
    expect(r.db.count('users')).toBe(1);
  });

  it('expiração em 30 dias; renovação deslizante grava no máximo 1×/dia', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    const writes = () => (r.db.db.prepare('SELECT last_seen_at AS l FROM sessions').get() as { l: number }).l;
    r.clock.t = T0 + 3600_000;
    const a = await r.call(req('/api/session', { cookie }));
    expect(a.status).toBe(200);
    expect(a.headers.get('set-cookie')).toBeNull(); // sem renovação antes de 1 dia
    expect(writes()).toBe(T0);
    r.clock.t = T0 + SESSION_RENEW_MS + 1;
    const b = await r.call(req('/api/session', { cookie }));
    expect(b.headers.get('set-cookie')).toContain('__Host-vz_session=');
    expect(writes()).toBe(r.clock.t);
    const renewed = r.clock.t;
    r.clock.t += 3600_000;
    await r.call(req('/api/session', { cookie }));
    expect(writes()).toBe(renewed); // segunda consulta no mesmo dia: nenhuma gravação
    // o upgrade do WebSocket não renova (não poderia reenviar o cookie)
    r.clock.t = renewed + 2 * SESSION_RENEW_MS;
    expect(await (await r.call(wsReq({ cookie }))).text()).toBe('do');
    expect(writes()).toBe(renewed);
    // sem uso por 30 dias depois da última renovação: expirada
    r.clock.t = renewed + SESSION_TTL_MS + 1;
    expect((await r.call(req('/api/session', { cookie }))).status).toBe(401);
    expect((await r.call(wsReq({ cookie }))).status).toBe(401);
  });

  it('logout revoga no D1, apaga o cookie e manda a sala fechar as conexões do usuário', async () => {
    const r = rig();
    const { cookie, json } = await signup(r, 'ana');
    const out = await r.call(req('/api/session', { method: 'DELETE', cookie }));
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    const revoke = r.doCalls.find((c) => new URL(c.url).pathname === '/revoke')!;
    expect(revoke.headers.get('X-Vz-Revoke')).toBe((json.user as { id: string }).id);
    expect((await r.call(req('/api/session', { cookie }))).status).toBe(401);
    expect((await r.call(wsReq({ cookie }))).status).toBe(401);
    // reapresentar o cookie revogado não reabre nada
    expect((await r.call(req('/api/look', { method: 'PUT', cookie, body: { look: {} } }))).status).toBe(401);
  });

  it('conta suspensa perde o acesso mesmo com sessão válida', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    r.db.db.exec("UPDATE users SET status = 'suspended'");
    expect((await r.call(req('/api/session', { cookie }))).status).toBe(401);
    expect((await r.call(wsReq({ cookie }))).status).toBe(401);
  });

  it('aparência: PUT saneado com revisão; revisão antiga não grava; limitado por sessão', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    const put = (look: unknown, rev: number) => r.call(req('/api/look', { method: 'PUT', cookie, body: { look, rev } }));
    expect(await (await put({ body: 'urban' }, 10)).json()).toMatchObject({ applied: true, rev: 10 });
    const at = (r.db.db.prepare('SELECT updated_at AS u FROM looks').get() as { u: number }).u;
    r.clock.t += 1000;
    expect(await (await put({ body: 'urban' }, 10)).json()).toMatchObject({ applied: false, rev: 10 }); // mesma revisão: nada
    expect((r.db.db.prepare('SELECT updated_at AS u FROM looks').get() as { u: number }).u).toBe(at);
    expect((await put({}, 0)).status).toBe(400); // revisão obrigatória, inteira e positiva
    expect((await put({}, 1.5)).status).toBe(400);
    let limited = 0;
    for (let i = 0; i < 12; i++) if ((await put({ body: 'urban' }, 100 + i)).status === 429) limited++;
    expect(limited).toBeGreaterThan(0);
    expect((await r.call(req('/api/look', { method: 'PUT', body: { look: {} } }))).status).toBe(401);
  });
});

describe('admissão no WebSocket pelo modo sessão', () => {
  it('sessão válida admite: identidade = id interno + nickname; cookie e X-Vz-* do cliente não seguem', async () => {
    const r = rig();
    const { cookie, json } = await signup(r, 'ana');
    const res = await r.call(wsReq({ cookie, headers: { 'X-Vz-Identity': '{"id":"admin","name":"x"}' } }));
    expect(await res.text()).toBe('do');
    const fwd = r.doCalls.at(-1)!;
    expect(JSON.parse(fwd.headers.get('X-Vz-Identity')!)).toEqual({ id: (json.user as { id: string }).id, name: 'ana' });
    expect(fwd.headers.get('Cookie')).toBeNull();
  });

  it('sem bypass: token manual válido não admite no modo sessão; recusas não tocam no DO', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    const token = `${SUBPROTOCOL}, ${TOKEN_PREFIX}${mint(SECRET, 'ana', T0 / 1000 + 600)}`;
    r.db.queries = 0;
    const cases: Array<[Request, number]> = [
      [wsReq({ proto: token }), 401],
      [wsReq({ proto: token, cookie }), 401],
      [wsReq({}), 401],
      [wsReq({ cookie: '__Host-vz_session=' + 'A'.repeat(43) }), 401],
      [wsReq({ cookie, origin: 'https://evil.example' }), 403],
      [wsReq({ cookie, origin: null }), 403],
    ];
    for (const [q, status] of cases) expect((await r.call(q)).status).toBe(status);
    expect(r.doCalls).toHaveLength(0);
    // sem cookie bem formado, origem errada ou token: nenhuma leitura no D1
    expect(r.db.queries).toBe(1); // só o cookie bem formado e desconhecido foi consultado
  });

  it('modo sessão sem D1: 503 (falha fechada), nunca cai no token', async () => {
    const r = rig({ DB: undefined });
    const token = `${SUBPROTOCOL}, ${TOKEN_PREFIX}${mint(SECRET, 'ana', T0 / 1000 + 600)}`;
    expect((await r.call(wsReq({ proto: token }))).status).toBe(503);
    expect(r.doCalls).toHaveLength(0);
  });

  it('limite de conexões por sessão (10/min) com bloqueio crescente; outra pessoa da mesma rede segue entrando', async () => {
    const r = rig();
    const a = await signup(r, 'ana');
    const b = await signup(r, 'bia');
    let ok = 0, limited = 0;
    for (let i = 0; i < 14; i++) { const s = (await r.call(wsReq({ cookie: a.cookie }))).status; if (s === 429) limited++; else ok++; }
    expect(ok).toBe(RULES.connectSession.burst);
    expect(limited).toBe(4);
    expect(await (await r.call(wsReq({ cookie: b.cookie }))).text()).toBe('do'); // CGNAT: mesma rede, outra sessão
    // bloqueio temporário: mesmo depois de reabastecer o bucket, segue bloqueado até o fim da pena
    r.clock.t += 30_000;
    expect((await r.call(wsReq({ cookie: a.cookie }))).status).toBe(429);
    r.clock.t += 10 * BLOCK_BASE_MS;
    expect((await r.call(wsReq({ cookie: a.cookie }))).status).not.toBe(429);
  });
});

describe('proteção contra abuso no cadastro', () => {
  it('interruptor de emergência no D1 (sem deploy) fecha novos cadastros; quem já tem sessão segue', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    r.db.db.exec("INSERT INTO flags (key, value, updated_at) VALUES ('signup_paused', '1', 0)");
    expect((await signup(r, 'bia', { ip: '198.51.100.2' })).res.status).toBe(403);
    expect((await r.call(req('/api/session', { cookie }))).status).toBe(200);
    expect(await (await r.call(wsReq({ cookie }))).text()).toBe('do');
  });

  it('teto diário global e teto por rede/hora (valem entre isolates, no D1)', async () => {
    const r = rig({ SIGNUP_DAILY_CAP: '3', SIGNUP_NET_HOURLY_CAP: '2' });
    expect((await signup(r, 'ana1')).res.status).toBe(201);
    expect((await signup(r, 'ana2')).res.status).toBe(201);
    const third = await signup(r, 'ana3');
    expect(third.res.status).toBe(429);
    expect(third.res.headers.get('retry-after')).toBe('3600');
    expect((await signup(r, 'bia1', { ip: '198.51.100.2' })).res.status).toBe(201);
    expect((await signup(r, 'cid1', { ip: '198.51.100.3' })).json).toMatchObject({ error: 'signup_closed', reason: 'daily_cap' });
    // nova janela: a rede volta a cadastrar (o teto diário segue até a virada UTC)
    r.clock.t += 3600_000;
    expect((await signup(r, 'ana4')).json).toMatchObject({ reason: 'daily_cap' });
    r.clock.t += 24 * 3600_000;
    expect((await signup(r, 'ana5')).res.status).toBe(201);
    // janelas encerradas são apagadas pelo próprio cadastro: sobram os 2 últimos dias e a hora atual
    expect(r.db.db.prepare('SELECT win FROM counters ORDER BY win').all().map((x) => (x as { win: string }).win)).toEqual(['d:20261206', 'd:20261207', 'h:2026120713']);
  });

  it('rajada de tentativas por rede: 429 com Retry-After e bloqueio proporcional, que expira sozinho', async () => {
    const r = rig();
    const statuses: number[] = [];
    for (let i = 0; i < RULES.signupNet.burst + 4; i++) statuses.push((await signup(r, `nick${i}x`)).res.status);
    expect(statuses.slice(0, RULES.signupNet.burst).every((s) => s !== 429)).toBe(true);
    expect(statuses.slice(RULES.signupNet.burst).every((s) => s === 429)).toBe(true);
    const blocked = await signup(r, 'depois1');
    expect(blocked.res.status).toBe(429);
    expect(Number(blocked.res.headers.get('retry-after'))).toBeGreaterThan(0);
    r.clock.t += 2 * 60 * 60_000;
    expect((await signup(r, 'depois2')).res.status).not.toBe(429);
  });

  it('suspeita por falhas repetidas: sem Turnstile, espera; com Turnstile, desafio verificado no servidor', async () => {
    const noTs = rig();
    await signup(noTs, 'ana');
    for (let i = 0; i < 5; i++) await signup(noTs, 'ana'); // 5 × nickname em uso
    const wait = await signup(noTs, 'outro_nick');
    expect(wait.res.status).toBe(429);
    expect(wait.json).toMatchObject({ error: 'try_later' });

    let verdict = false, host = 'colai.vizin.workers.dev', action = 'signup';
    const ts = rig({ TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET: 'segredo-ts' }, { fetch: async () => Response.json({ success: verdict, hostname: host, action }) });
    await signup(ts, 'ana');
    for (let i = 0; i < 5; i++) await signup(ts, 'ana');
    const ch = await signup(ts, 'outro_nick');
    expect(ch.res.status).toBe(403);
    expect(ch.json).toMatchObject({ error: 'challenge', turnstile: '1x00000000000000000000AA' });
    expect(ts.fetches).toHaveLength(0); // sem token, nem chama o siteverify
    const fail = await signup(ts, 'outro_nick', { body: signupBody('outro_nick', { turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }) });
    expect(fail.res.status).toBe(403);
    expect(ts.fetches[0].url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(ts.fetches[0].body).toContain('secret=segredo-ts');
    expect(ts.fetches[0].body).not.toContain('remoteip'); // minimização: o IP não vai ao desafio
    verdict = true;
    // token válido, mas emitido para outro site ou para outro formulário: recusado
    ts.clock.t += 3 * 60_000; // reabastece a rajada de tentativas da rede (a suspeita só cai em 10 min)
    host = 'outro.exemplo';
    expect((await signup(ts, 'outro_nick', { body: signupBody('outro_nick', { turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }) })).res.status).toBe(403);
    host = 'colai.vizin.workers.dev'; action = 'login';
    expect((await signup(ts, 'outro_nick', { body: signupBody('outro_nick', { turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }) })).res.status).toBe(403);
    action = 'signup';
    const pass = await signup(ts, 'outro_nick', { body: signupBody('outro_nick', { turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }) });
    expect(pass.res.status).toBe(201);
    // a suspeita é por rede: outra rede não é desafiada
    expect((await signup(ts, 'terceiro', { ip: '198.51.100.40' })).res.status).toBe(201);
  });

  it('abuso de cadastro numa rede não bloqueia a conexão de quem já tem sessão nessa rede (CGNAT)', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    for (let i = 0; i < 30; i++) await signup(r, 'ana');
    expect((await signup(r, 'novo_nick')).res.status).toBe(429);
    expect(await (await r.call(wsReq({ cookie }))).text()).toBe('do');
    expect((await r.call(req('/api/session', { cookie }))).status).toBe(200);
  });

  it('consultas com cookies aleatórios são limitadas por rede antes do D1 (franquia de leituras)', async () => {
    const r = rig();
    const bad = (i: number) => '__Host-vz_session=' + (i.toString(36) + 'B'.repeat(43)).slice(0, 43);
    let limited = 0;
    for (let i = 0; i < RULES.lookupNet.burst + 10; i++) if ((await r.call(req('/api/session', { cookie: bad(i) }))).status === 429) limited++;
    expect(limited).toBe(10);
    expect(r.db.queries).toBe(RULES.lookupNet.burst);
  });
});

describe('Guard (bloqueio proporcional)', () => {
  it('3ª violação bloqueia 1 min, a 4ª 2 min…; strikes caem pela metade sem violações', () => {
    const g = new Guard();
    let t = 0;
    const burn = () => { for (let i = 0; i < RULES.logoutSession.burst; i++) g.take('logoutSession', 'k', t); };
    burn();
    expect(g.take('logoutSession', 'k', t)).toMatchObject({ ok: false, blocked: false });
    expect(g.take('logoutSession', 'k', t)).toMatchObject({ ok: false, blocked: false });
    expect(g.take('logoutSession', 'k', t)).toMatchObject({ ok: false, blocked: true, retryAfterMs: BLOCK_BASE_MS });
    t += BLOCK_BASE_MS;
    burn();
    expect(g.take('logoutSession', 'k', t)).toMatchObject({ ok: false, blocked: true, retryAfterMs: 2 * BLOCK_BASE_MS });
    // muito tempo sem violação: volta ao normal
    t += 3 * 60 * 60_000;
    expect(g.take('logoutSession', 'k', t)).toEqual({ ok: true });
    expect(g.take('logoutSession', 'outra', t)).toEqual({ ok: true });
  });
});

describe('falhas e limites de leitura', () => {
  it('corpo chunked acima do teto: 413 sem bufferizar tudo', async () => {
    const r = rig();
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled++; if (pulled > 1000) { c.close(); return; } c.enqueue(new Uint8Array(1024).fill(32)); } });
    const q = new Request(`${ORIGIN}/api/session`, { method: 'POST', body, headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' }, duplex: 'half' } as RequestInit);
    expect((await r.call(q)).status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it('D1 indisponível (ex.: franquia diária esgotada): 503 fechado na API e no WebSocket, sem tocar no DO', async () => {
    const r = rig();
    const { cookie } = await signup(r, 'ana');
    const broken = { prepare: () => { throw new Error('D1_ERROR: daily limit exceeded'); }, batch: async () => { throw new Error('x'); } };
    (r.env as unknown as { DB: unknown }).DB = broken;
    const s = await r.call(req('/api/session', { cookie }));
    expect(s.status).toBe(503);
    expect(await s.text()).not.toContain('daily limit');
    expect((await r.call(wsReq({ cookie }))).status).toBe(503);
    expect(r.doCalls).toHaveLength(0);
  });
});

