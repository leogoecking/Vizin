// Roteamento e admissão do Worker (P1.0), sem o runtime: o Durable Object é um dublê que conta
// chamadas. Garante que nenhuma recusa toca no DO e que o DO não tem rota pública.
import { describe, expect, it } from 'vitest';
import { handler } from '../server/src/worker';
import type { Env } from '../server/src/env';
import { mint } from '../tools/net/mint-token.mjs';
import { SUBPROTOCOL, TOKEN_PREFIX } from '../src/net/protocol';

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
const ORIGIN = 'https://colai.vizin.workers.dev';

function env(over: Partial<Env> = {}) {
  const calls: Request[] = [];
  const e = {
    ALLOWED_ORIGINS: '', STAGING_ADMISSION_SECRET: SECRET, MP_ENABLED: '1', DEV_PROBES: '0',
    ROOM: {
      idFromName: (n: string) => n,
      get: () => ({ fetch: async (r: Request | string) => { calls.push(typeof r === 'string' ? new Request(r) : r); return new Response('do'); } }),
    },
    ASSETS: { fetch: async () => new Response('asset') },
    ...over,
  } as unknown as Env;
  return { e, calls };
}
const ws = (headers: Record<string, string>, path = '/ws/room') => new Request(`${ORIGIN}${path}`, { headers: { Upgrade: 'websocket', ...headers } });
const good = () => `${SUBPROTOCOL}, ${TOKEN_PREFIX}${mint(SECRET, 'ana', Date.now() / 1000 + 600)}`;

describe('Worker (unidade)', () => {
  it('recusas não tocam no Durable Object', async () => {
    const { e, calls } = env();
    const cases: Array<[Request, number]> = [
      [new Request(`${ORIGIN}/ws/room`), 426],
      [ws({ Origin: ORIGIN }), 400],
      [ws({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': SUBPROTOCOL }), 401],
      [ws({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}${mint(SECRET, 'ana', 1)}` }), 401],
      [ws({ Origin: 'https://evil.example', 'Sec-WebSocket-Protocol': good() }), 403],
      [ws({ 'Sec-WebSocket-Protocol': good() }), 403],
      [ws({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': SUBPROTOCOL, 'X-Vz-Identity': '{"id":"admin"}' }), 401],
    ];
    for (const [req, status] of cases) expect((await handler.fetch(req, e)).status).toBe(status);
    expect(calls).toHaveLength(0);
  });

  it('o Durable Object não tem rota pública: estatísticas só com DEV_PROBES=1; demais /api e /ws dão 404', async () => {
    const { e, calls } = env();
    expect((await handler.fetch(new Request(`${ORIGIN}/api/room/stats`), e)).status).toBe(404);
    expect((await handler.fetch(new Request(`${ORIGIN}/ws/outra`), e)).status).toBe(404);
    expect((await handler.fetch(new Request(`${ORIGIN}/api/qualquer`), e)).status).toBe(404);
    expect(calls).toHaveLength(0);
    expect(await (await handler.fetch(new Request(`${ORIGIN}/`), e)).text()).toBe('asset');
  });

  it('admitido: a identidade do token é injetada e o X-Vz-* do cliente descartado; o token não segue para o DO', async () => {
    const { e, calls } = env();
    const res = await handler.fetch(ws({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': good(), 'X-Vz-Identity': '{"id":"admin","name":"x"}', 'X-Vz-Role': 'mod', 'Cf-Access-Jwt-Assertion': 'jwt.com.email' }), e);
    expect(await res.text()).toBe('do');
    expect(calls).toHaveLength(1);
    const fwd = calls[0];
    expect(JSON.parse(fwd.headers.get('X-Vz-Identity')!)).toEqual({ id: 'ana', name: 'ana' });
    expect(fwd.headers.get('X-Vz-Role')).toBeNull();
    expect(fwd.headers.get('Sec-WebSocket-Protocol')).toBeNull();
    expect(fwd.headers.get('Cf-Access-Jwt-Assertion')).toBeNull(); // CR.1.5: o e-mail do Access não chega à sala
  });

  it('interruptor de orçamento: MP_ENABLED=0 → 503 antes do DO; segredo ausente → ninguém entra', async () => {
    const off = env({ MP_ENABLED: '0' });
    expect((await handler.fetch(ws({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': good() }), off.e)).status).toBe(503);
    expect(off.calls).toHaveLength(0);
    const nosecret = env({ STAGING_ADMISSION_SECRET: undefined });
    expect((await handler.fetch(ws({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': good() }), nosecret.e)).status).toBe(401);
    expect(nosecret.calls).toHaveLength(0);
  });
});

describe('capacidade configurável da sala', () => {
  it('padrão 25; aceita 1–30; qualquer outro valor volta ao padrão', async () => {
    const { roomCapacity } = await import('../server/src/room/factory');
    expect(roomCapacity(undefined)).toBe(25);
    expect(roomCapacity('30')).toBe(30);
    expect(roomCapacity('10')).toBe(10);
    for (const bad of ['31', '0', '-1', '2.5', 'abc', '']) expect(roomCapacity(bad)).toBe(25);
  });
});
