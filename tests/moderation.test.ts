// A0 — moderação manual e titularidade: autorização restrita de /api/admin, suspensão com expulsão
// imediata pela revogação da sala, interruptor de emergência do multiplayer sem deploy (inclusive
// para conexões abertas), código de titularidade antes de exportar/excluir e a sonda do cliente
// que distingue "multiplayer fechado" de "acesso negado". D1 = node:sqlite com as migrations reais.
import { describe, expect, it } from 'vitest';
import { createHandler } from '../server/src/worker';
import type { Env } from '../server/src/env';
import { Guard, RULES } from '../server/src/auth/guard';
import { TERMS_VERSION } from '../server/src/auth/store';
import { checkProof, ownershipProof } from '../server/src/auth/admin';
import { CLOSE, SUBPROTOCOL } from '../src/net/protocol';
import { WsTransport, type NetStatus, type WsLike } from '../src/net/transport';
import type { NetSession } from '../src/net/session';
import { SqliteD1, legacyAccountFixture } from './helpers/d1-sqlite';
import { AdmissionGate } from '../server/src/room/gate';
import { DatabaseSync } from 'node:sqlite';

/**
 * Dublê do RoomDO: rotas internas e upgrade como no RoomDO.ts, com o portão REAL (room/gate.ts)
 * sobre node:sqlite. Injeta falhas de comunicação e segura upgrades (corrida com a moderação).
 */
class FakeRoom {
  readonly sql = new DatabaseSync(':memory:');
  // como o ctx.storage.sql.exec: executa na hora; leitura devolve as linhas
  readonly gate = new AdmissionGate({ exec: (q, ...a) => {
    const st = this.sql.prepare(q);
    const rows = /^\s*SELECT/i.test(q) ? st.all(...(a as never[])) : (st.run(...(a as never[])), []);
    return { toArray: () => rows };
  } });
  /** conexões abertas por usuário */
  readonly open = new Map<string, number>();
  readonly calls: Array<{ path: string; headers: Headers }> = [];
  fail: null | 'throw' | 500 | 'garbage' = null;
  /** upgrades seguram aqui até `release()` (admissão já aprovada pelo Worker, a caminho da sala) */
  private hold: { p: Promise<void>; release: () => void } | null = null;
  holdUpgrades() { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); this.hold = { p, release }; }
  release() { this.hold?.release(); this.hold = null; }
  arrived = 0;
  async fetch(r: Request | string): Promise<Response> {
    const q = typeof r === 'string' ? new Request(r) : r;
    const path = new URL(q.url).pathname;
    this.calls.push({ path, headers: q.headers });
    const raw = q.headers.get('X-Vz-Identity');
    if (raw) {
      this.arrived++;
      if (this.hold) await this.hold.p;
      const who = JSON.parse(raw) as { id: string };
      const v = this.gate.check(who.id);
      if (v === 'budget_closed') return Response.json({ error: 'budget_closed' }, { status: 503 });
      if (v === 'denied') return Response.json({ error: 'unauthorized' }, { status: 403 });
      this.open.set(who.id, (this.open.get(who.id) ?? 0) + 1);
      return new Response('aceito'); // 101 no runtime real
    }
    if (this.fail === 'throw') throw new Error('DO indisponível');
    if (this.fail === 500) return new Response('erro', { status: 500 });
    if (this.fail === 'garbage') return Response.json({ fechado: 'talvez' });
    const user = q.headers.get('X-Vz-Revoke') ?? '';
    if (path === '/revoke') {
      if (q.headers.get('X-Vz-Revoke-Reason') === 'suspended') this.gate.deny(user, 0);
      const closed = this.open.get(user) ?? 0; this.open.delete(user);
      return Response.json({ closed });
    }
    if (path === '/allow') { this.gate.allow(user); return Response.json({ closed: 0 }); }
    if (path === '/close-all') { this.gate.close(0); let closed = 0; for (const n of this.open.values()) closed += n; this.open.clear(); return Response.json({ closed }); }
    if (path === '/open') { this.gate.open(); return Response.json({ closed: 0 }); }
    return new Response('?', { status: 404 });
  }
  get total() { let n = 0; for (const v of this.open.values()) n += v; return n; }
}

const ORIGIN = 'https://colai.vizin.workers.dev';
const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
const ADMIN = 'segredo-administrativo-de-teste-com-32+';
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
const DAY = 86400_000;

function rig(over: Partial<Env> = {}) {
  const db = new SqliteD1();
  const room = new FakeRoom();
  const doCalls = room.calls;
  let seed = 1;
  const clock = { t: T0 };
  const guard = new Guard();
  const h = createHandler({
    guard, now: () => clock.t,
    rand: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; b[i] = seed >>> 24; } return b; },
    fetch: async () => Response.json({ success: false }),
  });
  const env = {
    ALLOWED_ORIGINS: '', MP_ENABLED: '1', DEV_PROBES: '0', AUTH_MODE: 'session', AUTH_SECRET: SECRET,
    SIGNUP_ENABLED: '1', DB: db, ADMIN_SECRET: ADMIN,
    ROOM: {
      idFromName: (n: string) => n,
      get: () => ({ fetch: (r: Request | string) => room.fetch(r) }),
    },
    ASSETS: { fetch: async () => new Response('asset') },
    ...over,
  } as unknown as Env;
  const call = (req: Request) => h.fetch(req, env);
  return { db, env, call, clock, guard, doCalls, room };
}

const ip = '203.0.113.9';
const signup = async (r: ReturnType<typeof rig>, nickname: string, net = ip) => {
  const response = await r.call(new Request(`${ORIGIN}/api/session`, {
  method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': net },
  body: JSON.stringify({ nickname, adult: true, terms: TERMS_VERSION }),
  }));
  await legacyAccountFixture(r.db, response);
  return response;
};
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const me = (r: ReturnType<typeof rig>, cookie: string) => r.call(new Request(`${ORIGIN}/api/session`, { headers: { Cookie: cookie, 'CF-Connecting-IP': ip } }));
const wsUp = (r: ReturnType<typeof rig>, cookie: string) => r.call(new Request(`${ORIGIN}/ws/room`, {
  headers: { Cookie: cookie, Origin: ORIGIN, Upgrade: 'websocket', 'Sec-WebSocket-Protocol': SUBPROTOCOL, 'CF-Connecting-IP': ip },
}));
const health = async (r: ReturnType<typeof rig>) => (await (await r.call(new Request(`${ORIGIN}/api/health`))).json()) as { mp: boolean };
function admin(r: ReturnType<typeof rig>, body: unknown, o: { secret?: string | null; origin?: string; method?: string; net?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'CF-Connecting-IP': o.net ?? '192.0.2.50' };
  if (o.secret !== null) headers.Authorization = `Bearer ${o.secret ?? ADMIN}`;
  if (o.origin) headers.Origin = o.origin;
  const method = o.method ?? 'POST';
  return r.call(new Request(`${ORIGIN}/api/admin`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }));
}
const proof = async (r: ReturnType<typeof rig>, cookie: string) =>
  (await (await r.call(new Request(`${ORIGIN}/api/account/proof`, { headers: { Cookie: cookie, 'CF-Connecting-IP': ip } }))).json()) as { code: string; nickname: string; validUntil: string };
const rows = (r: ReturnType<typeof rig>, sql: string) => (r.db as unknown as { db: { prepare(s: string): { get(): Record<string, number> } } }).db.prepare(sql).get();

describe('autorização restrita de /api/admin', () => {
  it('sem ADMIN_SECRET (ou curto demais) a rota não existe', async () => {
    expect((await admin(rig({ ADMIN_SECRET: undefined }), { action: 'mp-close' })).status).toBe(404);
    expect((await admin(rig({ ADMIN_SECRET: 'curto' }), { action: 'mp-close' }, { secret: 'curto' })).status).toBe(404);
  });
  it('segredo errado ou ausente: 401 e nada muda; navegador (Origin) é recusado mesmo com o segredo certo; só POST', async () => {
    const r = rig();
    expect((await admin(r, { action: 'mp-close' }, { secret: 'x'.repeat(40) })).status).toBe(401);
    expect((await admin(r, { action: 'mp-close' }, { secret: null })).status).toBe(401);
    expect((await admin(r, { action: 'mp-close' }, { origin: ORIGIN })).status).toBe(403);
    expect((await admin(r, null, { method: 'GET' })).status).toBe(405);
    expect((await health(r)).mp).toBe(true);
    expect(r.doCalls).toEqual([]);
  });
  it('tentativas de adivinhar o segredo são limitadas por rede e bloqueiam a rede', async () => {
    const r = rig();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await admin(r, { action: 'status', nickname: 'x' }, { secret: `errado-${i}`.padEnd(40, 'z'), net: '192.0.2.99' })).status);
    expect(codes.slice(0, 5).every((c) => c === 401)).toBe(true);
    expect(codes.at(-1)).toBe(429);
    // nem o segredo certo passa dessa rede enquanto o bloqueio dura; outra rede segue normal
    expect((await admin(r, { action: 'mp-open' }, { net: '192.0.2.99' })).status).toBe(429);
    expect((await admin(r, { action: 'mp-open' }, { net: '192.0.2.100' })).status).toBe(200);
    expect(RULES.adminFail.burst).toBeLessThanOrEqual(5);
  });
  it('ação desconhecida, corpo inválido ou nickname inexistente: recusa sem efeito', async () => {
    const r = rig();
    expect((await admin(r, { action: 'drop-table' })).status).toBe(400);
    expect((await admin(r, [1, 2])).status).toBe(400);
    expect((await admin(r, { action: 'suspend', nickname: 'ninguem' })).status).toBe(404);
    expect(r.doCalls).toEqual([]);
  });
});

describe('suspensão e expulsão manual (revogação da sala, sem deploy)', () => {
  it('suspender expulsa na hora (4007 pela rota /revoke) e a mesma sessão não volta; reativar devolve o acesso', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Encrenca'));
    expect((await wsUp(r, cookie)).status).toBe(200); // chegou à sala (o DO falso responde 200)
    r.doCalls.length = 0;

    const s = await admin(r, { action: 'suspend', nickname: 'ENCRENCA' }); // nickname normalizado
    expect(s.status).toBe(200);
    expect(await s.json()).toMatchObject({ ok: true, status: 'suspended', room: { ok: true, closed: 1 } });
    expect(r.doCalls).toHaveLength(1);
    expect(r.doCalls[0].path).toBe('/revoke');
    expect(r.doCalls[0].headers.get('X-Vz-Revoke-Reason')).toBe('suspended');
    const uid = r.doCalls[0].headers.get('X-Vz-Revoke');
    expect(uid).toMatch(/^u_/);

    r.doCalls.length = 0;
    expect((await me(r, cookie)).status).toBe(401);
    expect((await wsUp(r, cookie)).status).toBe(401);
    expect(r.doCalls).toEqual([]); // a reconexão é recusada no Worker, sem acordar a sala

    expect((await admin(r, { action: 'unsuspend', nickname: 'encrenca' })).status).toBe(200);
    r.clock.t += 6 * 60_000; // cache negativo do cookie (5 min) expira
    expect((await me(r, cookie)).status).toBe(200);
  });
  it('expulsar sem suspender: fecha com 4006 e a conta continua válida', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Barulhento'));
    expect((await wsUp(r, cookie)).status).toBe(200);
    expect(await (await admin(r, { action: 'kick', nickname: 'barulhento' })).json()).toMatchObject({ ok: true, room: { ok: true, closed: 1 } });
    expect(r.doCalls.at(-1)?.headers.get('X-Vz-Revoke-Reason')).toBe('kicked');
    expect((await me(r, cookie)).status).toBe(200);
  });
  it('a rota interna da sala traduz o motivo no código de fechamento certo', async () => {
    const src = (await import('../server/src/room/RoomDO.ts?raw')).default as string;
    expect(src).toMatch(/reason === 'suspended' \? \[CLOSE\.banned, 'suspended'\] : reason === 'kicked' \? \[CLOSE\.kicked, 'kicked'\] : \[CLOSE\.unauthorized, 'revoked'\]/);
    expect(src).toMatch(/'\/close-all'[\s\S]{0,200}CLOSE\.budget_closed/);
    expect([CLOSE.banned, CLOSE.kicked, CLOSE.budget_closed]).toEqual([4007, 4006, 4005]);
  });
});

describe('desligamento emergencial do multiplayer', () => {
  it('mp-close: grava a flag, fecha a sala inteira, o health anuncia mp:false e novas conexões recebem budget_closed; mp-open reabre', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Jogadora'));
    expect((await wsUp(r, cookie)).status).toBe(200);
    r.doCalls.length = 0;
    const c = await admin(r, { action: 'mp-close' });
    expect(await c.json()).toMatchObject({ ok: true, mpClosed: true, room: { ok: true, closed: 1 } });
    expect(r.doCalls.map((d) => d.path)).toEqual(['/close-all']);
    expect((await health(r)).mp).toBe(false);
    r.doCalls.length = 0;
    const w = await wsUp(r, cookie);
    expect(w.status).toBe(503);
    expect(await w.json()).toMatchObject({ error: 'budget_closed' });
    expect(r.doCalls).toEqual([]);
    expect((await me(r, cookie)).status).toBe(200); // a conta segue; só o multiplayer fechou

    expect(r.doCalls.map((d) => d.path)).toEqual([]);
    expect((await admin(r, { action: 'mp-open' })).status).toBe(200);
    expect(r.doCalls.map((d) => d.path)).toEqual(['/open']); // a sala reabre antes do D1
    expect((await health(r)).mp).toBe(true);
    expect((await wsUp(r, cookie)).status).toBe(200);
  });
  it('MP_ENABLED=0 (deploy) continua valendo e o health não depende do D1 para responder', async () => {
    expect((await health(rig({ MP_ENABLED: '0' }))).mp).toBe(false);
    const broken = { prepare: () => { throw new Error('d1 fora'); }, batch: async () => { throw new Error('d1 fora'); } };
    const res = await rig({ DB: broken as never }).call(new Request(`${ORIGIN}/api/health`));
    expect(res.status).toBe(200);
  });
  it('pausar e retomar cadastros sem SQL manual', async () => {
    const r = rig();
    expect((await admin(r, { action: 'signup-pause' })).status).toBe(200);
    const res = await signup(r, 'Atrasada');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'signup_closed' });
    expect((await admin(r, { action: 'signup-resume' })).status).toBe(200);
    expect((await signup(r, 'Atrasada')).status).toBe(201);
  });
});

describe('titularidade antes de exportar ou excluir', () => {
  it('o código só sai com a sessão; exportar e excluir exigem o código certo', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Titular'));
    const intrusa = cookieOf(await signup(r, 'Intrusa', '203.0.113.10'));
    expect((await r.call(new Request(`${ORIGIN}/api/account/proof`, { headers: { 'CF-Connecting-IP': ip } }))).status).toBe(401);
    const p = await proof(r, cookie);
    expect(p.nickname).toBe('Titular');
    expect(p.code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    const other = await proof(r, intrusa);

    // código de outra conta, código inventado ou ausente: nada é exportado nem apagado
    for (const code of [other.code, '0000-0000-0000', undefined, 'x'.repeat(100)]) {
      expect((await admin(r, { action: 'delete', nickname: 'titular', ...(code ? { code } : {}) })).status).toBe(403);
      expect((await admin(r, { action: 'export', nickname: 'titular', ...(code ? { code } : {}) })).status).toBe(403);
    }
    expect(rows(r, "SELECT count(*) AS n FROM users WHERE nickname_norm = 'titular'").n).toBe(1);

    expect(await (await admin(r, { action: 'proof-check', nickname: 'titular', code: p.code.toLowerCase() })).json()).toMatchObject({ valid: true });
    const ex = (await (await admin(r, { action: 'export', nickname: 'titular', code: p.code })).json()) as { data: Record<string, unknown> };
    expect(ex.data).toMatchObject({ nickname: 'Titular', status: 'active', termsVersion: TERMS_VERSION, sessions: 1 });

    r.doCalls.length = 0;
    const del = await admin(r, { action: 'delete', nickname: 'titular', code: p.code });
    expect(await del.json()).toMatchObject({ ok: true, deleted: true, room: { ok: true } });
    expect(r.doCalls.map((d) => d.path)).toEqual(['/revoke']); // sai da sala antes de sumir
    const left = rows(r, `SELECT (SELECT count(*) FROM users WHERE nickname_norm = 'titular') AS u,
      (SELECT count(*) FROM sessions s WHERE NOT EXISTS (SELECT 1 FROM users x WHERE x.id = s.user_id)) AS orphanSessions,
      (SELECT count(*) FROM looks l WHERE NOT EXISTS (SELECT 1 FROM users x WHERE x.id = l.user_id)) AS orphanLooks`);
    expect(left).toEqual({ u: 0, orphanSessions: 0, orphanLooks: 0 });
    expect((await me(r, cookie)).status).toBe(401);
    expect((await me(r, intrusa)).status).toBe(200); // a outra conta não foi tocada
  });
  it('o código vale no dia e no seguinte (UTC) e depois expira', async () => {
    const p = await ownershipProof(SECRET, 'u_teste', T0);
    expect(await checkProof(SECRET, 'u_teste', p.code, T0)).toBe(true);
    expect(await checkProof(SECRET, 'u_teste', p.code, T0 + DAY)).toBe(true);
    expect(await checkProof(SECRET, 'u_teste', p.code, T0 + 2 * DAY)).toBe(false);
    expect(await checkProof(SECRET, 'u_outro', p.code, T0)).toBe(false);
    expect(await checkProof('outro-segredo-com-mais-de-32-caracteres', 'u_teste', p.code, T0)).toBe(false);
    expect(new Date(p.validUntil).getTime()).toBeGreaterThan(T0 + DAY);
  });
});

describe('falha de comunicação com a sala não vira "0 conexões fechadas"', () => {
  for (const fail of ['throw', 500, 'garbage'] as const) {
    it(`sala ${fail === 'throw' ? 'inalcançável' : fail === 500 ? 'com erro 500' : 'com resposta inválida'}: suspend responde 502 parcial, e a conta fica suspensa`, async () => {
      const r = rig();
      const cookie = cookieOf(await signup(r, 'Parcial'));
      r.room.fail = fail;
      const res = await admin(r, { action: 'suspend', nickname: 'parcial' });
      expect(res.status).toBe(502);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ ok: false, partial: true, status: 'suspended', room: { ok: false, error: fail === 'throw' ? 'room_unreachable' : 'room_error' } });
      expect(body).not.toHaveProperty('closed');
      expect((body.room as Record<string, unknown>).closed).toBeUndefined();
      expect((await me(r, cookie)).status).toBe(401); // o D1 já bloqueia
    });
  }
  it('kick com a sala fora: 502 explícito', async () => {
    const r = rig();
    await signup(r, 'Fora');
    r.room.fail = 'throw';
    const res = await admin(r, { action: 'kick', nickname: 'fora' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, room: { ok: false } });
  });
  it('suspend repetido depois que a sala volta: expulsa e confirma (idempotente)', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Repete'));
    expect((await wsUp(r, cookie)).status).toBe(200);
    r.room.fail = 'throw';
    expect((await admin(r, { action: 'suspend', nickname: 'repete' })).status).toBe(502);
    expect(r.room.total).toBe(1); // a conexão ainda está aberta: a falha não foi escondida
    r.room.fail = null;
    expect(await (await admin(r, { action: 'suspend', nickname: 'repete' })).json()).toMatchObject({ ok: true, room: { ok: true, closed: 1 } });
    expect(r.room.total).toBe(0);
  });
  it('unsuspend com a sala fora: nada é reaberto (a conta segue suspensa)', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Reabre'));
    expect((await admin(r, { action: 'suspend', nickname: 'reabre' })).status).toBe(200);
    r.room.fail = 500;
    const res = await admin(r, { action: 'unsuspend', nickname: 'reabre' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, status: 'suspended' });
    r.clock.t += 6 * 60_000;
    expect((await me(r, cookie)).status).toBe(401);
  });
});

describe('fechamento emergencial com a sala falhando', () => {
  it('mp-close: 502 parcial, mas o bloqueio de novas admissões fica no D1; repetir fecha as conexões', async () => {
    const r = rig();
    const c1 = cookieOf(await signup(r, 'Aberta_Um'));
    expect((await wsUp(r, c1)).status).toBe(200);
    r.room.fail = 'throw';
    const res = await admin(r, { action: 'mp-close' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, partial: true, mpClosed: true, room: { ok: false } });
    expect((await health(r)).mp).toBe(false);
    const w = await wsUp(r, c1);
    expect(w.status).toBe(503); // recusado no Worker, sem depender da sala
    r.room.fail = null;
    expect(await (await admin(r, { action: 'mp-close' })).json()).toMatchObject({ ok: true, room: { ok: true, closed: 1 } });
    expect(r.room.total).toBe(0);
  });
  it('mp-open com a sala fora: 502 e o multiplayer continua fechado (D1 e sala)', async () => {
    const r = rig();
    expect((await admin(r, { action: 'mp-close' })).status).toBe(200);
    r.room.fail = 500;
    expect((await admin(r, { action: 'mp-open' })).status).toBe(502);
    expect((await health(r)).mp).toBe(false);
    r.room.fail = null;
    expect((await admin(r, { action: 'mp-open' })).status).toBe(200);
    expect((await health(r)).mp).toBe(true);
  });
});

describe('exclusão: bloqueia antes de fechar e não apaga se a sala falhar', () => {
  it('sala fora: 502, conta suspensa (sem novas admissões) e NÃO apagada; repetir com a sala de volta apaga', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Apaga_Depois'));
    expect((await wsUp(r, cookie)).status).toBe(200);
    const p = await proof(r, cookie);
    r.room.fail = 'throw';
    const res = await admin(r, { action: 'delete', nickname: 'apaga_depois', code: p.code });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, partial: true, deleted: false, status: 'suspended' });
    expect(rows(r, "SELECT count(*) AS n FROM users WHERE nickname_norm = 'apaga_depois' AND status = 'suspended'").n).toBe(1);
    expect((await wsUp(r, cookie)).status).toBe(401);
    r.room.fail = null;
    expect(await (await admin(r, { action: 'delete', nickname: 'apaga_depois', code: p.code })).json()).toMatchObject({ ok: true, deleted: true, room: { closed: 1 } });
    expect(rows(r, "SELECT count(*) AS n FROM users WHERE nickname_norm = 'apaga_depois'").n).toBe(0);
  });
  it('ordem: a conta é suspensa no D1 antes de a sala fechar as conexões', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Ordem'));
    const p = await proof(r, cookie);
    let statusWhenRoomCalled = '';
    const orig = r.room.fetch.bind(r.room);
    r.room.fetch = async (q) => {
      const req = typeof q === 'string' ? new Request(q) : q;
      if (new URL(req.url).pathname === '/revoke') statusWhenRoomCalled = String(rows(r, "SELECT status AS n FROM users WHERE nickname_norm = 'ordem'").n);
      return orig(q);
    };
    expect((await admin(r, { action: 'delete', nickname: 'ordem', code: p.code })).status).toBe(200);
    expect(statusWhenRoomCalled).toBe('suspended');
  });
});

describe('corrida: admissão já aprovada pelo Worker, a caminho da sala, durante a moderação', () => {
  async function inFlight(r: ReturnType<typeof rig>, cookie: string) {
    r.room.holdUpgrades();
    const before = r.room.arrived;
    const pending = wsUp(r, cookie); // o Worker leu o D1 (ativo, aberto) e encaminhou
    for (let i = 0; i < 50 && r.room.arrived === before; i++) await new Promise((x) => setTimeout(x, 0));
    expect(r.room.arrived).toBe(before + 1);
    return { pending }; // embrulhado: um async não pode devolver a promessa sem esperá-la
  }
  it('suspensão: o upgrade que chega depois é recusado pela sala (403) e ninguém fica conectado', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Atrasado'));
    const { pending } = await inFlight(r, cookie);
    expect(await (await admin(r, { action: 'suspend', nickname: 'atrasado' })).json()).toMatchObject({ ok: true, room: { closed: 0 } });
    r.room.release();
    expect((await pending).status).toBe(403);
    expect(r.room.total).toBe(0);
  });
  it('fechamento emergencial: o upgrade atrasado é recusado com 503 (budget_closed)', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Atrasada_Mp'));
    const { pending } = await inFlight(r, cookie);
    expect((await admin(r, { action: 'mp-close' })).status).toBe(200);
    r.room.release();
    const res = await pending;
    expect(res.status).toBe(503);
    expect(r.room.total).toBe(0);
  });
  it('exclusão: o upgrade atrasado é recusado e a conta é apagada', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Atrasada_Del'));
    const p = await proof(r, cookie);
    const { pending } = await inFlight(r, cookie);
    expect((await admin(r, { action: 'delete', nickname: 'atrasada_del', code: p.code })).status).toBe(200);
    r.room.release();
    expect((await pending).status).toBe(403);
    expect(r.room.total).toBe(0);
  });
  it('reativar libera a sala antes do D1; a admissão seguinte entra', async () => {
    const r = rig();
    const cookie = cookieOf(await signup(r, 'Volta'));
    expect((await admin(r, { action: 'suspend', nickname: 'volta' })).status).toBe(200);
    expect((await admin(r, { action: 'unsuspend', nickname: 'volta' })).status).toBe(200);
    r.clock.t += 6 * 60_000;
    expect((await wsUp(r, cookie)).status).toBe(200);
  });
});

describe('cliente: multiplayer fechado não vira "acesso negado"', () => {
  function transport(probe: () => Promise<boolean | 'closed'>) {
    const timers: Array<() => void> = [];
    const statuses: NetStatus[] = [];
    const socks: WsLike[] = [];
    const session = { onOpen() {}, onClose() {}, onText() {} } as unknown as NetSession;
    const t = new WsTransport({
      url: 'wss://x/ws/room', token: null, session, now: () => 0, random: () => 0.5,
      setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
      onStatus: (s) => statuses.push(s), probe,
      create: () => {
        const s = { readyState: 0, protocol: '', send() {}, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null } as WsLike;
        socks.push(s);
        return s;
      },
    });
    // handshake recusado (503/401 aparecem como 1006 sem abrir)
    const refuse = () => socks.at(-1)!.onclose!({ code: 1006, reason: '' });
    return { t, timers, statuses, refuse };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('sonda com mp:false → estado "closed" (com saída offline), nova tentativa adiada', async () => {
    const x = transport(async () => 'closed');
    x.t.start();
    for (let i = 0; i < 4; i++) { x.refuse(); await settle(); if (x.t.status === 'closed') break; x.timers.shift()!(); }
    expect(x.t.status).toBe('closed');
    expect(x.statuses).not.toContain('denied');
  });
  it('sonda com o servidor no ar e multiplayer aberto → continua sendo recusa ("denied")', async () => {
    const x = transport(async () => true);
    x.t.start();
    for (let i = 0; i < 4; i++) { x.refuse(); await settle(); if (x.t.status === 'denied') break; x.timers.shift()!(); }
    expect(x.t.status).toBe('denied');
  });
});
