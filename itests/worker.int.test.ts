// Integração com o runtime real (workerd via `wrangler dev`): Worker + RoomDO + SQLite +
// WebSocket Hibernation API. LOCAL: o wrangler dev não hiberna objetos (a hibernação real só é
// observável no staging — ver docs/p1.0-multiplayer-poc.md). Uso: npm run test:integration
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { randomBytes } from 'node:crypto';
import { startDevServer, type DevServer } from '../tools/net/devserver';
import { mint } from '../tools/net/mint-token.mjs';
import { CONTENT_HASH } from '../src/net/content';
import { NetSession, newClientSession } from '../src/net/session';
import { WsTransport, type NetStatus, type WsLike } from '../src/net/transport';
import { CLOSE, encode, PROTO, SUBPROTOCOL, TOKEN_PREFIX, type ServerMsg } from '../src/net/protocol';
import { keyCode, KEY_NONE, pathLength, planPath } from '../src/core/motion';
import { AVATAR_SPEED } from '../src/core/world';
import { scene } from '../server/src/room/factory';

let srv: DevServer;
const PORT = 8790 + Math.floor(Math.random() * 100);
const ORIGIN = 'http://localhost:5173';
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const tok = (id: string, e = exp()) => mint(srv.secret, id, e);
const wsUrl = () => `ws://127.0.0.1:${PORT}/ws/room`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000, what = 'condição') {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error(`tempo esgotado: ${what}`); await sleep(20); }
}

/** Handshake manual para ler o status HTTP da recusa (o WebSocket só expõe 1006). */
function handshake(headers: Record<string, string>, path = '/ws/room'): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, path, headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'), ...headers,
    } });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('upgrade', (_res, socket) => { socket.destroy(); resolve(101); });
    req.on('error', reject);
    req.end();
  });
}

/** Cliente bruto: guarda mensagens e o close. */
function raw(token: string, origin = ORIGIN) {
  const ws = new WebSocket(wsUrl(), { protocols: [SUBPROTOCOL, TOKEN_PREFIX + token], headers: { Origin: origin } } as unknown as string[]);
  const st = { ws, msgs: [] as (ServerMsg | string)[], close: null as null | { code: number; reason: string }, open: false };
  ws.onopen = () => { st.open = true; };
  ws.onmessage = (e) => { const d = String(e.data); st.msgs.push(d === 'pong' ? d : JSON.parse(d)); };
  ws.onclose = (e) => { st.close = { code: e.code, reason: e.reason }; };
  return st;
}
const helloMsg = (cs: string) => encode({ t: 'hello', proto: PROTO, build: 'itest', catalog: CONTENT_HASH, cs });

/** Cliente completo (o mesmo do navegador). */
function client(id: string, blockUntil: { t: number } = { t: 0 }) {
  const statuses: NetStatus[] = [];
  const session = new NetSession({
    map: scene.map, now: () => performance.now(), send: (t) => transport.send(t),
    build: 'itest', contentHash: CONTENT_HASH, cs: newClientSession((n) => new Uint8Array(randomBytes(n))),
  });
  const transport: WsTransport = new WsTransport({
    url: wsUrl(), token: tok(id), session,
    // durante uma "queda de rede" simulada, as tentativas vão para uma porta fechada
    create: (u, p) => new WebSocket(performance.now() < blockUntil.t ? 'ws://127.0.0.1:9/ws/room' : u, { protocols: p, headers: { Origin: ORIGIN } } as unknown as string[]) as unknown as WsLike,
    now: () => performance.now(), random: Math.random,
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onStatus: (s) => statuses.push(s),
    probe: async () => {
      if (performance.now() < blockUntil.t) return false;
      try { return (await fetch(`${srv.url}/api/health`)).ok; } catch { return false; }
    },
  });
  const timer = setInterval(() => session.tick(), 16);
  transport.start();
  return { id, session, transport, statuses, stop: () => { clearInterval(timer); transport.stop(); } };
}

beforeAll(async () => { srv = await startDevServer(PORT); }, 90_000);
afterAll(async () => { await srv?.stop(); });

describe('Worker: admissão (antes de tocar no Durable Object)', () => {
  it('health responde com protocolo e hash de conteúdo', async () => {
    const r = await fetch(`${srv.url}/api/health`);
    expect(await r.json()).toMatchObject({ ok: true, proto: PROTO, content: CONTENT_HASH });
  });

  it('recusas: sem upgrade 426; sem subprotocolo 400; sem token, token errado, expirado ou de outro segredo 401; origem estranha 403', async () => {
    expect((await fetch(`${srv.url}/ws/room`)).status).toBe(426);
    expect(await handshake({ Origin: ORIGIN })).toBe(400);
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': SUBPROTOCOL })).toBe(401);
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}v1.ana.9999999999.${'A'.repeat(43)}` })).toBe(401);
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}${tok('ana', 1000)}` })).toBe(401);
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}${mint('outro-segredo-qualquer-com-32-caracteres!!', 'ana', exp())}` })).toBe(401);
    expect(await handshake({ Origin: 'https://evil.example', 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}${tok('ana')}` })).toBe(403);
    expect(await handshake({ 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}${tok('ana')}` })).toBe(403);
  });

  it('token na URL é ignorado; cabeçalho de identidade forjado não dá acesso; recusas não acordaram o DO', async () => {
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': SUBPROTOCOL }, `/ws/room?token=${tok('ana')}`)).toBe(401);
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': SUBPROTOCOL, 'X-Vz-Identity': '{"id":"admin","name":"admin"}' })).toBe(401);
    // até aqui só houve recusas (aqui e no teste anterior): nenhuma chegou ao objeto
    const stats = async () => (await (await fetch(`${srv.url}/api/room/stats`)).json()) as { upgrades: number };
    expect((await stats()).upgrades).toBe(0);
    expect(await handshake({ Origin: ORIGIN, 'Sec-WebSocket-Protocol': `${SUBPROTOCOL}, ${TOKEN_PREFIX}${tok('ana')}` })).toBe(101);
    expect((await stats()).upgrades).toBe(1);
  });

  it('identidade forjada junto de token válido: vale a do token', async () => {
    const c = raw(tok('real-id'));
    await until(() => c.open, 5000, 'abrir');
    c.ws.send(helloMsg('forged-0000001'));
    await until(() => c.msgs.some((m) => typeof m !== 'string' && m.t === 'welcome'));
    const w = c.msgs.find((m) => typeof m !== 'string' && m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>;
    expect(w.you).toBe('real-id');
    c.ws.close();
  });
});

describe('RoomDO real: presença, movimento, duplicatas, reconexão', () => {
  it('dois clientes se veem uma vez cada; teclado e clique sincronizam; saída remove', async () => {
    const a = client('ana'), b = client('bia');
    await until(() => a.transport.status === 'online' && b.transport.status === 'online', 8000, 'online');
    await until(() => a.session.peers.has('bia') && b.session.peers.has('ana'), 5000, 'presença');
    expect(a.session.peers.size).toBe(1);
    // teclado
    const startB = b.session.peers.get('ana')!.remote.pos(b.session.renderT());
    a.session.key(keyCode(1, 1));
    await sleep(700);
    a.session.key(KEY_NONE);
    await sleep(600);
    const endB = b.session.peers.get('ana')!.remote.pos(b.session.renderT());
    const endA = a.session.self!.predictor.eval(performance.now()).p;
    expect(Math.hypot(endB.x - startB.x, endB.y - startB.y)).toBeGreaterThan(1);
    expect(Math.hypot(endB.x - endA.x, endB.y - endA.y)).toBeLessThan(0.05);
    // clique
    expect(a.session.click({ x: 5, y: 9 })).toBe(true);
    await sleep(3500);
    const pB = b.session.peers.get('ana')!.remote.pos(b.session.renderT());
    const pA = a.session.self!.predictor.eval(performance.now()).p;
    expect(Math.hypot(pB.x - pA.x, pB.y - pA.y)).toBeLessThan(0.05);
    expect(a.session.stats.cuts + a.session.stats.rejects).toBe(0);
    a.stop();
    await until(() => !b.session.peers.has('ana'), 5000, 'leave');
    b.stop();
  }, 30_000);

  it('mesma identidade em duas abas: a antiga recebe 4002 e não reconecta; ninguém vê duplicata', async () => {
    const obs = client('obs');
    const a1 = client('cai');
    await until(() => obs.session.peers.has('cai'), 8000, 'cai visível');
    const a2 = client('cai');
    await until(() => a1.transport.status === 'replaced', 5000, '4002');
    await until(() => a2.transport.status === 'online');
    await sleep(500);
    expect([...obs.session.peers.keys()].filter((k) => k === 'cai')).toHaveLength(1);
    expect(a1.transport.stats.closes.map((c) => c.code)).toContain(CLOSE.replaced);
    a1.stop(); a2.stop(); obs.stop();
  }, 30_000);

  it('queda de rede: reconecta sozinho, volta ao estado da sala, sem duplicata nos outros', async () => {
    const obs = client('obs2');
    const d = client('dani');
    await until(() => d.transport.status === 'online' && obs.session.peers.has('dani'), 8000, 'online');
    // derruba o socket por baixo do transporte (simula rede caindo)
    (d.transport as unknown as { ws: WsLike }).ws.close(4999, 'network');
    await until(() => d.session.stats.welcomes >= 2, 10_000, 'reconexão');
    await sleep(500);
    expect(d.transport.status).toBe('online');
    expect([...obs.session.peers.keys()].filter((k) => k === 'dani')).toHaveLength(1);
    expect(d.session.peers.has('obs2')).toBe(true);
    d.stop(); obs.stop();
  }, 30_000);
});

describe('RoomDO real: quedas longas e deploy', () => {
  it('queda de rede de 20 s: reconecta sozinho e recebe o estado correto da sala', async () => {
    const obs = client('obs3');
    const block = { t: 0 };
    const g = client('gabi', block);
    await until(() => g.transport.status === 'online' && obs.session.peers.has('gabi'), 8000, 'online');
    block.t = performance.now() + 20_000;
    (g.transport as unknown as { ws: WsLike }).ws.close(4999, 'network');
    await sleep(20_000);
    expect(g.transport.status).toBe('reconnecting');
    await until(() => g.transport.status === 'online', 45_000, 'reconexão após 20 s');
    await sleep(500);
    expect(g.session.peers.has('obs3')).toBe(true);
    expect([...obs.session.peers.keys()].filter((k) => k === 'gabi')).toHaveLength(1);
    g.stop(); obs.stop();
  }, 80_000);

  it('deploy durante a sessão (runtime reiniciado): todos reconectam em < 60 s, sem duplicatas', async () => {
    const ids = ['d1', 'd2', 'd3', 'd4', 'd5'];
    const cs = ids.map((id) => client(id));
    await until(() => cs.every((c) => c.transport.status === 'online' && c.session.peers.size === ids.length - 1), 10_000, 'todos online');
    const down = await srv.restart();
    const t = performance.now();
    try {
      await until(() => cs.every((c) => c.session.stats.welcomes >= 2 && c.transport.status === 'online'), 60_000, 'todos reconectados');
    } catch (e) {
      console.log('estados:', JSON.stringify(cs.map((c) => ({ id: c.id, status: c.transport.status, welcomes: c.session.stats.welcomes, hist: c.statuses.slice(-8) }))));
      console.log('log do servidor:', srv.log.slice(-25).join('\n'));
      throw e;
    }
    const back = performance.now() - t;
    await sleep(800);
    for (const c of cs) {
      expect(c.session.peers.size).toBe(ids.length - 1);
      expect(new Set(c.session.peers.keys()).size).toBe(c.session.peers.size);
    }
    console.log(`deploy simulado: runtime fora do ar ${down} ms; todos de volta ${Math.round(back)} ms depois`);
    expect(back).toBeLessThan(60_000);
    for (const c of cs) c.stop();
  }, 120_000);
});

describe('RoomDO real: assentos (P1.5a, RF-40, CA-03)', () => {
  type Raw = ReturnType<typeof raw>;
  const msgs = <K extends ServerMsg['t']>(c: Raw, k: K) => c.msgs.filter((m): m is Extract<ServerMsg, { t: K }> => typeof m !== 'string' && m.t === k);
  /** Assento cujo acesso fica mais perto da entrada (caminhada curta). */
  const seat = (() => {
    const sp = scene.spawn().tile;
    const from = { x: sp[0] + 0.5, y: sp[1] + 0.5 };
    return [...scene.seats].map((s) => ({ s, len: pathLength(from, planPath(scene.map, from, { x: s.access[0], y: s.access[1] }) ?? []) }))
      .sort((a, b) => a.len - b.len)[0];
  })();

  it('CA-03: dez clientes disputam o mesmo assento — exatamente um senta, nove recebem seat_taken, todos veem um só evento', async () => {
    const cs = Array.from({ length: 10 }, (_, i) => raw(tok(`ca03-${i}`)));
    const obs = raw(tok('ca03-obs'));
    const all = [...cs, obs];
    await until(() => all.every((c) => c.open), 8000, 'abrir');
    all.forEach((c, i) => c.ws.send(helloMsg(`ca03-cs-${String(i).padStart(6, '0')}`)));
    await until(() => all.every((c) => msgs(c, 'welcome').length === 1), 8000, 'welcome');
    for (const c of cs) c.ws.send(encode({ t: 'move.to', to: seat.s.access }));
    await sleep((seat.len / AVATAR_SPEED) * 1000 + 800); // todos chegam ao acesso
    for (const c of cs) c.ws.send(encode({ t: 'sit', seat: seat.s.id, q: 1 })); // na mesma volta do laço: chegam juntos
    const answered = (c: Raw) => msgs(c, 'seat').some((e) => e.id === msgs(c, 'welcome')[0].you) || msgs(c, 'error').some((e) => e.re === 'sit');
    await until(() => cs.every(answered), 8000, 'respostas');
    await sleep(300);
    const winners = cs.filter((c) => msgs(c, 'seat').some((e) => e.id === msgs(c, 'welcome')[0].you && e.seat === seat.s.id));
    const taken = cs.filter((c) => msgs(c, 'error').some((e) => e.re === 'sit' && e.code === 'seat_taken'));
    expect(winners).toHaveLength(1);
    expect(taken).toHaveLength(9);
    for (const c of all) expect(msgs(c, 'seat').filter((e) => e.seat === seat.s.id)).toHaveLength(1);
    // o estado da sala (snapshot) confirma: um único avatar sentado naquele assento
    obs.ws.send(encode({ t: 'resync' }));
    await until(() => msgs(obs, 'snapshot').length > 0, 5000, 'snapshot');
    const snap = msgs(obs, 'snapshot').at(-1)!;
    expect(snap.avatars.filter((a) => a.seat?.id === seat.s.id).map((a) => a.id)).toEqual([msgs(winners[0], 'welcome')[0].you]);
    // quem sentou sai: o assento fica livre e outro senta
    winners[0].ws.close(1000);
    await until(() => msgs(obs, 'leave').length > 0, 5000, 'leave');
    const next = taken[0];
    next.ws.send(encode({ t: 'sit', seat: seat.s.id, q: 2 }));
    await until(() => msgs(obs, 'seat').filter((e) => e.seat === seat.s.id).length === 2, 5000, 'segundo sit');
    expect(msgs(obs, 'seat').at(-1)!.id).toBe(msgs(next, 'welcome')[0].you);
    for (const c of all) c.ws.close();
  });

  it('levantar implícito no DO real: parar não levanta; andar levanta e difunde o move a partir do acesso', async () => {
    const a = raw(tok('senta-anda'));
    const o = raw(tok('senta-obs'));
    await until(() => a.open && o.open);
    a.ws.send(helloMsg('senta-anda-cs-01'));
    o.ws.send(helloMsg('senta-obs-cs-001'));
    await until(() => msgs(a, 'welcome').length === 1 && msgs(o, 'welcome').length === 1);
    a.ws.send(encode({ t: 'move.to', to: seat.s.access }));
    await sleep((seat.len / AVATAR_SPEED) * 1000 + 800);
    a.ws.send(encode({ t: 'sit', seat: seat.s.id, q: 1 }));
    await until(() => msgs(o, 'seat').some((e) => e.id === 'senta-anda'), 5000, 'sentou');
    const at: [number, number] = [seat.s.access[0] + 0.5, seat.s.access[1] + 0.5];
    const moves0 = msgs(o, 'move').length;
    a.ws.send(encode({ t: 'move.key', d: KEY_NONE, p: at }));
    await until(() => msgs(a, 'error').some((e) => e.code === 'seated'), 5000, 'seated');
    expect(msgs(o, 'move').length).toBe(moves0);
    a.ws.send(encode({ t: 'move.key', d: keyCode(0, 1), p: at }));
    await until(() => msgs(o, 'move').length > moves0, 5000, 'move');
    expect(msgs(o, 'move').at(-1)).toMatchObject({ id: 'senta-anda', m: { k: 'k', p: at } });
    o.ws.send(encode({ t: 'resync' }));
    await until(() => msgs(o, 'snapshot').length > 0, 5000, 'snapshot');
    expect(msgs(o, 'snapshot').at(-1)!.avatars.find((x) => x.id === 'senta-anda')!.seat).toBeUndefined();
    a.ws.close(); o.ws.close();
  });
});

describe('RoomDO real: protocolo e persistência', () => {
  it('heartbeat "ping" → "pong" pela auto-resposta; binário fecha com 4000', async () => {
    const c = raw(tok('eva'));
    await until(() => c.open);
    c.ws.send('ping');
    await until(() => c.msgs.includes('pong'), 3000, 'pong');
    c.ws.send(new Uint8Array([1, 2, 3]));
    await until(() => c.close !== null, 3000, 'close');
    expect(c.close!.code).toBe(CLOSE.bad_request);
  });

  it('idempotência com SQLite real: marcador sobrevive à desconexão (mesmo cs)', async () => {
    const c1 = raw(tok('fabi'));
    await until(() => c1.open);
    c1.ws.send(helloMsg('sqlite-cs-0001'));
    c1.ws.send(encode({ t: 'probe', q: 7 }));
    await until(() => c1.msgs.some((m) => typeof m !== 'string' && m.t === 'ack'));
    c1.ws.close(1000);
    await until(() => c1.close !== null);
    await sleep(300);
    const c2 = raw(tok('fabi'));
    await until(() => c2.open);
    c2.ws.send(helloMsg('sqlite-cs-0001'));
    await until(() => c2.msgs.some((m) => typeof m !== 'string' && m.t === 'welcome'));
    const w = c2.msgs.find((m) => typeof m !== 'string' && m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>;
    expect(w.lastQ).toBe(7);
    c2.ws.send(encode({ t: 'probe', q: 7 }));
    await until(() => c2.msgs.some((m) => typeof m !== 'string' && m.t === 'error'));
    c2.ws.close();
  });

  it('chat (P1.3a) no DO real: identidade da sala, eco com q, marco com chat no SQLite sobrevive à desconexão; conteúdo fora dos logs', async () => {
    const a = raw(tok('gil'));
    const b = raw(tok('hana'));
    await until(() => a.open && b.open);
    a.ws.send(helloMsg('chat-cs-gil-0001'));
    b.ws.send(helloMsg('chat-cs-hana-001'));
    await until(() => [a, b].every((c) => c.msgs.some((m) => typeof m !== 'string' && m.t === 'welcome')));
    const secret = 'segredo-do-chat-itest 🎶 <b>x</b>';
    a.ws.send(encode({ t: 'chat', text: secret, q: 3 }));
    a.ws.send(encode({ t: 'chat', text: secret, q: 3 })); // duplicada
    const chatOf = (c: typeof a) => c.msgs.filter((m): m is Extract<ServerMsg, { t: 'chat' }> => typeof m !== 'string' && m.t === 'chat');
    await until(() => chatOf(b).length === 1 && chatOf(a).length === 1, 3000, 'chat difundido');
    expect(chatOf(b)[0]).toMatchObject({ from: 'gil', text: secret });
    expect(chatOf(b)[0].q).toBeUndefined();
    expect(chatOf(a)[0].q).toBe(3);
    await until(() => a.msgs.some((m) => typeof m !== 'string' && m.t === 'error' && m.code === 'duplicate'), 3000, 'duplicate');
    await sleep(300);
    expect(chatOf(b)).toHaveLength(1);
    a.ws.close(1000);
    await until(() => a.close !== null);
    await sleep(300);
    const a2 = raw(tok('gil'));
    await until(() => a2.open);
    a2.ws.send(helloMsg('chat-cs-gil-0001'));
    await until(() => a2.msgs.some((m) => typeof m !== 'string' && m.t === 'welcome'));
    const w = a2.msgs.find((m) => typeof m !== 'string' && m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>;
    expect(w.lastQ).toBe(3); // a linha do marco (com a coluna chat) foi gravada e lida no SQLite real
    a2.ws.close(); b.ws.close();
    expect(srv.log.join('\n')).not.toContain('segredo-do-chat-itest');
  });

  it('chat (P1.3a rev.) no DO real: reconectar não recarrega as fichas; recusa + q maior não vira "entregue"; welcome lista as aceitas', async () => {
    type Err = Extract<ServerMsg, { t: 'error' }>;
    const errs = (c: ReturnType<typeof raw>) => c.msgs.filter((m): m is Err => typeof m !== 'string' && m.t === 'error');
    const welcomeOf = (c: ReturnType<typeof raw>) => c.msgs.find((m) => typeof m !== 'string' && m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }> | undefined;
    const a = raw(tok('iris'));
    await until(() => a.open);
    a.ws.send(helloMsg('chat-cs-iris-001'));
    await until(() => !!welcomeOf(a));
    for (let q = 1; q <= 4; q++) a.ws.send(encode({ t: 'chat', text: `iris ${q}`, q })); // 4ª: rate_limited
    a.ws.send(encode({ t: 'probe', q: 5 })); // operação com q maior: lastQ = 5
    await until(() => a.msgs.some((m) => typeof m !== 'string' && m.t === 'ack'), 3000, 'ack');
    expect(errs(a).map((e) => [e.code, e.q])).toEqual([['rate_limited', 4]]);
    const t0 = Date.now();
    a.ws.close(1000);
    await until(() => a.close !== null);
    // outra página (cs nova), logo em seguida (< 1,5 s, antes de repor uma ficha): fichas do SQLite real
    const b = raw(tok('iris'));
    await until(() => b.open);
    b.ws.send(helloMsg('chat-cs-iris-002'));
    await until(() => !!welcomeOf(b));
    b.ws.send(encode({ t: 'chat', text: 'furou?', q: 1 }));
    await until(() => errs(b).length > 0, 3000, 'recusa');
    expect(Date.now() - t0).toBeLessThan(1500); // senão a ficha teria sido reposta de verdade
    expect(errs(b)[0]).toMatchObject({ code: 'rate_limited', q: 1 });
    b.ws.close(1000);
    await until(() => b.close !== null);
    await sleep(300);
    // a primeira página volta: o welcome prova quais foram aceitas (a 4ª, não)
    const c = raw(tok('iris'));
    await until(() => c.open);
    c.ws.send(helloMsg('chat-cs-iris-001'));
    await until(() => !!welcomeOf(c));
    expect(welcomeOf(c)).toMatchObject({ lastQ: 5, chat: { qs: [1, 2, 3], from: 1 } });
    // reenvio da recusada (q 4 ≤ lastQ 5): `chat_stale`, nunca `duplicate`
    c.ws.send(encode({ t: 'chat', text: 'iris 4', q: 4 }));
    await until(() => errs(c).length > 0, 3000, 'chat_stale');
    expect(errs(c)[0]).toMatchObject({ code: 'chat_stale', q: 4 });
    c.ws.close();
  });

  it('v3 (P1.5a): um cliente v2 recebe proto_unsupported e o close 4001 do DO real', async () => {
    const c = raw(tok('velho'));
    await until(() => c.open);
    c.ws.send(JSON.stringify({ t: 'hello', proto: 2, build: 'itest', catalog: CONTENT_HASH, cs: 'velho-cs-000001' }));
    await until(() => c.close !== null, 5000, 'close');
    expect(c.close!.code).toBe(CLOSE.proto_unsupported);
    expect(c.msgs).toContainEqual({ t: 'notice', code: 'proto_unsupported' });
  });

  it('o segredo nunca aparece nos logs do wrangler', () => {
    expect(srv.log.join('\n')).not.toContain(srv.secret);
  });
});
