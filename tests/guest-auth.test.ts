import { describe, expect, it } from 'vitest';
import { createHandler } from '../server/src/worker';
import { Guard } from '../server/src/auth/guard';
import { TERMS_VERSION } from '../server/src/auth/store';
import { SqliteD1 } from './helpers/d1-sqlite';
import type { Env } from '../server/src/env';

const origin = 'https://example.invalid';
function setup() {
  const db = new SqliteD1();
  let now = Date.UTC(2026, 1, 1);
  let n = 0;
  let roomAvailable = true;
  const handler = createHandler({ guard: new Guard(), now: () => now,
    rand: (length) => { const bytes = new Uint8Array(length); for (let i = 0; i < length; i++) bytes[i] = (++n % 251); return bytes; },
    fetch: async () => Response.json({ success: false }) });
  const env = { AUTH_MODE: 'session', AUTH_SECRET: 'x'.repeat(40), ADMIN_SECRET: 'x'.repeat(40), SIGNUP_ENABLED: '1', DB: db,
    ROOM: { idFromName: () => 'test', get: () => ({ fetch: async () => roomAvailable ? Response.json({ closed: 1 }) : new Response('', { status: 503 }) }) },
    ASSETS: { fetch: async () => new Response('') } } as unknown as Env;
  const request = (method: string, cookie?: string) => new Request(`${origin}/api/session`, {
    method, headers: { Origin: origin, 'CF-Connecting-IP': '192.0.2.1', ...(cookie ? { Cookie: cookie } : {}), ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
    ...(method === 'POST' ? { body: JSON.stringify({ nickname: 'visitante', adult: true, terms: TERMS_VERSION }) } : {}),
  });
  const admin = (userId: string) => new Request(`${origin}/api/admin`, { method: 'POST', headers: { Authorization: `Bearer ${'x'.repeat(40)}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.2' }, body: JSON.stringify({ action: 'suspend-guest', userId }) });
  return { db, request, admin, call: (r: Request) => handler.fetch(r, env), setAvailable: (value: boolean) => { roomAvailable = value; }, advance: (ms: number) => { now += ms; } };
}

describe('sessão de visitante', () => {
  it('cria sessões distintas sem contas permanentes e mantém as cotas', async () => {
    const r = setup();
    const a = await r.call(r.request('POST'));
    const b = await r.call(r.request('POST'));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(r.db.count('users')).toBe(0);
    expect(r.db.count('guest_sessions')).toBe(2);
    expect((await a.json()).guest).toBe(true);
  });
  it('a lista de sessões ativas exige autorização administrativa', async () => {
    const r = setup();
    const request = new Request(`${origin}/api/admin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'active-users' }) });
    expect((await r.call(request)).status).toBe(401);
  });
  it('suspende somente a identidade da sessão indicada e recusa sua retomada', async () => {
    const r = setup();
    const first = await r.call(r.request('POST'));
    const second = await r.call(r.request('POST'));
    const cookieA = first.headers.get('set-cookie')!.split(';')[0];
    const cookieB = second.headers.get('set-cookie')!.split(';')[0];
    const body = await first.json() as { user: { id: string } };
    expect((await r.call(r.admin(body.user.id))).status).toBe(200);
    expect((await r.call(r.request('GET', cookieA))).status).toBe(401);
    expect((await r.call(r.request('GET', cookieB))).status).toBe(200);
    expect((await r.call(r.admin(body.user.id))).status).toBe(200);
  });
  it('revoga mesmo quando a sala falha e permite repetir a liberação', async () => {
    const r = setup();
    const a = await r.call(r.request('POST'));
    const cookie = a.headers.get('set-cookie')!.split(';')[0];
    r.setAvailable(false);
    expect((await r.call(r.request('DELETE', cookie))).status).toBe(503);
    expect((await r.call(r.request('GET', cookie))).status).toBe(401);
    r.setAvailable(true);
    r.advance(11_000);
    expect((await r.call(r.request('DELETE', cookie))).status).toBe(200);
  });
});

it('a migração local elimina as contas de teste e suas dependências', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { readFileSync } = await import('node:fs');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync('server/migrations/0001_identidade.sql', 'utf8'));
  db.exec("INSERT INTO users VALUES ('u_test', 'teste', 'teste', 'active', 1, 'test', 1, 1)");
  db.exec("INSERT INTO sessions VALUES ('hash', 'u_test', 1, 2, 1, NULL)");
  db.exec("INSERT INTO looks VALUES ('u_test', '{}', 1, 1, '', 0)");
  db.exec(readFileSync('server/migrations/0002_visitantes.sql', 'utf8'));
  expect(db.prepare('SELECT count(*) AS n FROM users').get()).toMatchObject({ n: 0 });
  expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toMatchObject({ n: 0 });
  expect(db.prepare('SELECT count(*) AS n FROM looks').get()).toMatchObject({ n: 0 });
  db.close();
});
