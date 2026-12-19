// P1.2a — integração com o D1 local real (wrangler dev → Miniflare/SQLite, migrations aplicadas
// pelo wrangler) e o RoomDO: cadastro, sessão por cookie, admissão no WebSocket, revogação em
// tempo real, nickname duplicado sob concorrência e interruptor de emergência. LOCAL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { startDevServer, type DevServer } from '../tools/net/devserver';
import { mint } from '../tools/net/mint-token.mjs';
import { CONTENT_HASH } from '../src/net/content';
import { CLOSE, encode, PROTO, SUBPROTOCOL, TOKEN_PREFIX, type ServerMsg } from '../src/net/protocol';
import { TERMS_VERSION } from '../server/src/auth/store';

let srv: DevServer;
const PORT = 8890 + Math.floor(Math.random() * 100);
const ORIGIN = 'http://localhost:5173';
const base = () => `http://127.0.0.1:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000, what = 'condição') {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error(`tempo esgotado: ${what}`); await sleep(20); }
}

// cada teste numa "rede" própria (o Miniflare repassa CF-Connecting-IP; na borda real a Cloudflare o define)
let net = 0;
const newNet = () => { net++; return `198.51.100.${net}`; };
let ip = newNet();
const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`${base()}/api/session`, {
  method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers }, body: JSON.stringify(body),
});
const signupBody = (nickname: string) => ({ nickname, adult: true, terms: TERMS_VERSION });
const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const me = (cookie: string) => fetch(`${base()}/api/session`, { headers: { Cookie: cookie } });

function ws(cookie: string | null, protocols: string[] = [SUBPROTOCOL]) {
  const headers: Record<string, string> = { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) };
  const sock = new WebSocket(`ws://127.0.0.1:${PORT}/ws/room`, { protocols, headers } as unknown as string[]);
  const st = { sock, msgs: [] as ServerMsg[], close: null as null | { code: number; reason: string }, open: false };
  sock.onopen = () => { st.open = true; sock.send(encode({ t: 'hello', proto: PROTO, build: 'itest', catalog: CONTENT_HASH, cs: crypto.randomUUID().replace(/-/g, '').slice(0, 16) })); };
  sock.onmessage = (e) => { const d = String(e.data); if (d !== 'pong') st.msgs.push(JSON.parse(d)); };
  sock.onclose = (e) => { st.close = { code: e.code, reason: e.reason }; };
  return st;
}

// teto por rede/hora baixo (5) para provar a atomicidade no D1 real; cada teste usa redes próprias
beforeAll(async () => { srv = await startDevServer(PORT, { auth: { signup: true, dailyCap: 1000, netHourlyCap: 5, admin: true } }); }, 120_000);
afterAll(async () => { await srv?.stop(); });

describe('identidade com D1 local (wrangler dev)', () => {
  it('health anuncia o modo sessão; sem cookie, 401 com o estado do cadastro', async () => {
    expect(await (await fetch(`${base()}/api/health`)).json()).toMatchObject({ ok: true, auth: 'session' });
    const r = await fetch(`${base()}/api/session`);
    expect(r.status).toBe(401);
    expect(await r.json()).toMatchObject({ error: 'no_session', signup: true, terms: TERMS_VERSION });
  });

  it('cadastro → cookie → mesma identidade e aparência na volta → admissão no WebSocket com o nickname', async () => {
    const r = await post({ ...signupBody('Ana_Int'), look: { body: 'urban' } });
    expect(r.status).toBe(201);
    const sc = r.headers.get('set-cookie')!;
    for (const a of ['__Host-vz_session=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) expect(sc).toContain(a);
    const cookie = cookieOf(r);
    const created = await r.json();
    const back = await (await me(cookie)).json();
    expect(back.user).toEqual(created.user);
    expect(back.look).toEqual(created.look);

    const a = ws(cookie);
    await until(() => a.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome');
    const welcome = a.msgs.find((m) => m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>;
    expect(welcome.you).toBe(created.user.id);
    expect(JSON.stringify(welcome)).toContain('Ana_Int');
    a.sock.close();
  });

  it('a criação concorrente não reserva nickname no D1', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => post(signupBody(i % 2 ? 'corrida.int' : 'Corrida-Int'), { 'CF-Connecting-IP': `203.0.113.${i + 1}` })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(10);
  });

  it('sem bypass: token manual válido, sem cookie ou cookie inventado não entram', async () => {
    const t = mint(srv.secret, 'ana', Math.floor(Date.now() / 1000) + 600);
    for (const s of [ws(null, [SUBPROTOCOL, TOKEN_PREFIX + t]), ws(null), ws('__Host-vz_session=' + 'A'.repeat(43))]) {
      await until(() => s.close !== null, 5000, 'recusa');
      expect(s.open).toBe(false);
    }
  });

  it('logout revoga: a conexão aberta cai com 4003 e o cookie deixa de valer', async () => {
    ip = newNet();
    const r = await post(signupBody('Saindo_Int'));
    const cookie = cookieOf(r);
    const a = ws(cookie);
    await until(() => a.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome');
    const out = await fetch(`${base()}/api/session`, { method: 'DELETE', headers: { Origin: ORIGIN, Cookie: cookie } });
    expect(out.status).toBe(200);
    await until(() => a.close !== null, 5000, 'fechamento após revogação');
    expect(a.close!.code).toBe(CLOSE.unauthorized);
    expect((await me(cookie)).status).toBe(401);
  });

  it('interruptor de emergência no D1 local fecha novos cadastros sem reiniciar o Worker', async () => {
    ip = newNet();
    const sql = (q: string) => spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--env=', '--persist-to', srv.persistDir, '--command', q],
      { encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
    const keep = await post(signupBody('Antes_Int'));
    const cookie = cookieOf(keep);
    expect(sql("INSERT INTO flags (key, value, updated_at) VALUES ('signup_paused', '1', 0)").status).toBe(0);
    const r = await post(signupBody('Depois_Int'));
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: 'signup_closed' });
    expect((await me(cookie)).status).toBe(200); // quem já tem sessão segue
    expect(sql("DELETE FROM flags WHERE key = 'signup_paused'").status).toBe(0);
    expect((await post(signupBody('Depois_Int'))).status).toBe(201);
  });

  const d1 = (q: string) => {
    const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--env=', '--persist-to', srv.persistDir, '--json', '--command', q],
      { encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
    if (r.status !== 0) throw new Error(r.stderr);
    return (JSON.parse(r.stdout) as Array<{ results: Array<Record<string, unknown>> }>)[0].results;
  };

  it('teto por rede/hora atômico no D1 real: 8 cadastros simultâneos de nicknames diferentes na mesma rede criam exatamente 5', async () => {
    const netIp = '192.0.2.200';
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => post(signupBody(`Teto_${i}`), { 'CF-Connecting-IP': netIp })));
    const codes = all.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(3);
    expect(d1("SELECT COUNT(*) AS n FROM guest_sessions WHERE nickname LIKE 'Teto_%'")[0].n).toBe(5);
  });

  // Prepara conta anterior de forma explícita para manter a cobertura das rotas legadas.
  const legacy = async (nickname: string) => {
    const response = await post(signupBody(nickname));
    const body = await response.clone().json() as { user?: { id: string; nickname: string }; error?: string };
    if (!body.user) throw new Error(`fixture da conta: ${response.status} ${body.error ?? 'desconhecido'}`);
    const id = body.user.id;
    const norm = nickname.toLowerCase().replace(/[.-]/g, '_');
    d1(`INSERT INTO users (id, nickname, nickname_norm, status, adult_declared_at, terms_version, terms_accepted_at, created_at)
      SELECT user_id, nickname, '${norm}', 'active', adult_declared_at, terms_version, terms_accepted_at, created_at FROM guest_sessions WHERE user_id = '${id}';
      INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at)
      SELECT id_hash, user_id, created_at, expires_at, last_seen_at FROM guest_sessions WHERE user_id = '${id}';
      DELETE FROM guest_sessions WHERE user_id = '${id}';`);
    return response;
  };

  it('aparência no D1 real: revisão antiga não sobrescreve; o contador global só conta gravações efetivas (changes())', async () => {
    ip = newNet();
    const cookie = cookieOf(await legacy('Visual_Int'));
    const put = async (rev: number, expression: string) => (await fetch(`${base()}/api/look`, {
      method: 'PUT', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: cookie, 'CF-Connecting-IP': ip },
      body: JSON.stringify({ look: { body: 'urban', expression }, rev }),
    })).json();
    const counter = () => Number(d1("SELECT COALESCE(SUM(n), 0) AS n FROM counters WHERE win LIKE 'l:%'")[0].n);
    const c0 = counter();
    expect(await put(100, 'happy')).toMatchObject({ applied: true, rev: 100 });
    expect(await put(100, 'happy')).toMatchObject({ applied: false, rev: 100 }); // reenvio
    expect(await put(50, 'neutral')).toMatchObject({ applied: false, rev: 100 }); // atrasada
    expect(await put(200, 'neutral')).toMatchObject({ applied: true, rev: 200 });
    expect(counter() - c0).toBe(2);
    const back = await (await me(cookie)).json();
    expect(back).toMatchObject({ lookRev: 200 });
    expect(back.look.expression).toBe('neutral');
  }, 20_000);

  // ---- A0: moderação manual no RoomDO e no D1 reais ----
  const admin = (body: unknown) => fetch(`${base()}/api/admin`, {
    method: 'POST', headers: { Authorization: `Bearer adm-${srv.secret}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.200' }, body: JSON.stringify(body),
  });
  const health = async () => (await (await fetch(`${base()}/api/health`)).json()) as { mp: boolean };

  it('moderação encontra o id ativo e suspende apenas a sessão de visitante', async () => {
    ip = newNet();
    const response = await post(signupBody('Moderacao_Visitante'));
    const body = await response.clone().json() as { user: { id: string } };
    const cookie = cookieOf(response);
    const socket = ws(cookie);
    await until(() => socket.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome do visitante');
    const roster = await (await admin({ action: 'active-users' })).json() as { users: Array<{ userId: string; nickname: string }> };
    expect(roster.users).toContainEqual({ userId: body.user.id, nickname: 'Moderacao_Visitante' });
    expect((await admin({ action: 'suspend-guest', userId: body.user.id })).status).toBe(200);
    await until(() => socket.close !== null, 5000, 'sessão suspensa');
    expect(socket.close!.code).toBe(CLOSE.banned);
    expect((await me(cookie)).status).toBe(401);
  }, 20_000);

  it('A0: suspender expulsa na hora a conexão aberta (4007), sem deploy; a reconexão é recusada', async () => {
    ip = newNet();
    const cookie = cookieOf(await legacy('Suspensa_Int'));
    const a = ws(cookie);
    await until(() => a.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome');
    const r = await admin({ action: 'suspend', nickname: 'suspensa_int' });
    expect(await r.json()).toMatchObject({ ok: true, status: 'suspended', room: { ok: true, closed: 1 } });
    await until(() => a.close !== null, 5000, 'expulsão');
    expect(a.close!.code).toBe(CLOSE.banned);
    const b = ws(cookie);
    await until(() => b.close !== null, 5000, 'reconexão recusada');
    expect(b.open).toBe(false);
    expect((await me(cookie)).status).toBe(401);
  }, 20_000);

  it('A0: mp-close fecha as conexões abertas (4005), o health anuncia mp:false e ninguém entra; mp-open reabre', async () => {
    ip = newNet();
    const c1 = cookieOf(await post(signupBody('Fecha_Um')));
    const c2 = cookieOf(await post(signupBody('Fecha_Dois')));
    const a = ws(c1); const b = ws(c2);
    await until(() => [a, b].every((s) => s.msgs.some((m) => m.t === 'welcome')), 8000, 'welcome');
    const r = await admin({ action: 'mp-close' });
    expect(await r.json()).toMatchObject({ ok: true, mpClosed: true, room: { ok: true, closed: 2 } });
    await until(() => a.close !== null && b.close !== null, 5000, 'fechamento geral');
    expect([a.close!.code, b.close!.code]).toEqual([CLOSE.budget_closed, CLOSE.budget_closed]);
    expect((await health()).mp).toBe(false);
    const c = ws(c1);
    await until(() => c.close !== null, 5000, 'recusa com o multiplayer fechado');
    expect(c.open).toBe(false);
    expect((await me(c1)).status).toBe(200); // a conta segue válida

    expect((await admin({ action: 'mp-open' })).status).toBe(200);
    expect((await health()).mp).toBe(true);
    const d = ws(c1);
    await until(() => d.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome após reabrir');
    d.sock.close();
  });

  it('A0: exclusão só com o código de titularidade; no D1 real a cascata leva sessões e aparência', async () => {
    ip = newNet();
    const cookie = cookieOf(await legacy('Apagar_Int'));
    expect((await admin({ action: 'delete', nickname: 'apagar_int', code: '0000-0000-0000' })).status).toBe(403);
    const p = (await (await fetch(`${base()}/api/account/proof`, { headers: { Cookie: cookie, 'CF-Connecting-IP': ip } })).json()) as { code: string };
    const id = d1("SELECT id FROM users WHERE nickname_norm = 'apagar_int'")[0].id as string;
    const r = await admin({ action: 'delete', nickname: 'apagar_int', code: p.code });
    expect(await r.json()).toMatchObject({ ok: true, deleted: true, room: { ok: true } });
    expect(d1(`SELECT (SELECT count(*) FROM users WHERE id = '${id}') AS u, (SELECT count(*) FROM sessions WHERE user_id = '${id}') AS s, (SELECT count(*) FROM looks WHERE user_id = '${id}') AS l`)[0])
      .toEqual({ u: 0, s: 0, l: 0 });
    expect((await me(cookie)).status).toBe(401);
  }, 20_000);

  // Corrida (comprovada antes da correção: a sala aceitava): o Worker lê o D1 ANTES da moderação e
  // o upgrade chega à sala DEPOIS. Reproduzido no runtime real deixando o D1 "atrasado" por SQL —
  // o Worker admite, e só o portão da sala pode recusar.
  it('A0 corrida: admissão com leitura do D1 anterior à suspensão é recusada pela própria sala', async () => {
    ip = newNet();
    const cookie = cookieOf(await legacy('Corrida_Sus'));
    expect((await admin({ action: 'suspend', nickname: 'corrida_sus' })).status).toBe(200);
    d1("UPDATE users SET status = 'active' WHERE nickname_norm = 'corrida_sus'"); // leitura antiga do Worker
    const a = ws(cookie);
    await until(() => a.close !== null, 5000, 'recusa na sala');
    expect(a.open).toBe(false);
    expect(a.msgs.some((m) => m.t === 'welcome')).toBe(false);
    // reativar pela rota libera a sala e o D1: entra
    expect((await admin({ action: 'unsuspend', nickname: 'corrida_sus' })).status).toBe(200);
    const b = ws(cookie);
    await until(() => b.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome após reativar');
    b.sock.close();
  }, 20_000);

  it('visitante: upgrade atrasado após logout é recusado pela sala', async () => {
    ip = newNet();
    const response = await post(signupBody('Corrida_Visitante'));
    const cookie = cookieOf(response);
    const body = await response.json() as { user: { id: string } };
    const out = await fetch(`${base()}/api/session`, { method: 'DELETE', headers: { Origin: ORIGIN, Cookie: cookie } });
    expect(out.status).toBe(200);
    d1(`UPDATE guest_sessions SET revoked_at = NULL WHERE user_id = '${body.user.id}'`);
    const socket = ws(cookie);
    await until(() => socket.close !== null, 5000, 'upgrade atrasado recusado');
    expect(socket.open).toBe(false);
    d1(`UPDATE guest_sessions SET revoked_at = 1 WHERE user_id = '${body.user.id}'`);
  }, 20_000);

  it('A0 corrida: admissão com leitura anterior ao fechamento emergencial é recusada pela própria sala', async () => {
    ip = newNet();
    const cookie = cookieOf(await post(signupBody('Corrida_Mp')));
    expect((await admin({ action: 'mp-close' })).status).toBe(200);
    d1("DELETE FROM flags WHERE key = 'mp_closed'"); // leitura antiga do Worker
    const a = ws(cookie);
    await until(() => a.close !== null, 5000, 'recusa na sala');
    expect(a.open).toBe(false);
    expect((await admin({ action: 'mp-open' })).status).toBe(200);
    const b = ws(cookie);
    await until(() => b.msgs.some((m) => m.t === 'welcome'), 8000, 'welcome após reabrir');
    b.sock.close();
  });

  it('A0: sem o segredo certo, /api/admin recusa e nada muda', async () => {
    const r = await fetch(`${base()}/api/admin`, { method: 'POST', headers: { Authorization: 'Bearer ' + 'z'.repeat(48), 'Content-Type': 'application/json' }, body: '{"action":"mp-close"}' });
    expect(r.status).toBe(401);
    expect((await health()).mp).toBe(true);
  });
});

