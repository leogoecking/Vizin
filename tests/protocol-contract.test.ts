// Testes de contrato do protocolo (P1.1, ADR-0005) com golden files em tests/protocol/.
// - messages.golden.json: uma mensagem canônica de cada tipo (C→S e S→C), codificada; cada uma
//   precisa ser aceita pelo validador do lado que a recebe e reencodar idêntica.
// - invalid.golden.json: mensagens que o validador PRECISA recusar (com o código de erro).
// - session.golden.jsonl: transcrição de uma sessão real e determinística contra o RoomCore
//   (hello, welcome, join, snapshot de época, move, look, ack, duplicata, resync, leave).
// Qualquer mudança de forma no fio quebra o teste. Para aceitar uma mudança intencional:
//   VZ_UPDATE_GOLDEN=1 npx vitest run tests/protocol-contract.test.ts  (e revisar o diff)
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultLook, randomLook } from '../src/avatar/looks';
import { CONTENT_HASH } from '../src/net/content';
import { CLOSE, encode, parseClient, parseServer, PROTO, PROTO_MIN, PROTO_MAX, type ClientMsg, type ServerMsg } from '../src/net/protocol';
import { MemoryRoom } from '../server/src/room/memory';
import { scene } from '../server/src/room/factory';

const DIR = join(__dirname, 'protocol');
const UPDATE = process.env.VZ_UPDATE_GOLDEN === '1';
function golden(name: string, actual: string): void {
  const file = join(DIR, name);
  if (!existsSync(file) && process.env.CI) throw new Error(`golden ausente no CI: ${name}`);
  if (UPDATE || !existsSync(file)) writeFileSync(file, actual);
  expect(actual).toBe(readFileSync(file, 'utf8'));
}

const LOOK = randomLook(((s) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; })(42));
const MOTION = { k: 'k' as const, p: [3.5, 8.5] as [number, number], t0: 1000, d: 2 };
const AV = { id: 'ana', name: 'ana', look: LOOK, dir: 'SE' as const, m: MOTION };

const CLIENT: Record<string, ClientMsg> = {
  hello: { t: 'hello', proto: PROTO, build: 'b1', catalog: 'abcd1234', cs: 'csxxxxxxxxxxxxxx', look: LOOK, resume: false },
  time: { t: 'time', c: 1234.5 },
  resync: { t: 'resync' },
  'move.to': { t: 'move.to', to: [5, 8], p: [3.5, 8.5], c: 2000 },
  'move.to (lote v2)': { t: 'move.to', to: [5, 8], p: [3.5, 8.5], c: 2000, a: 20, h: [[300, 3.4, 8.5, 2], [120, 3.45, 8.5, 6, 9]] },
  'move.key': { t: 'move.key', d: 2, p: [3.5, 8.5], c: 2000 },
  'move.key (lote v2)': { t: 'move.key', d: 0, p: [3.6, 8.5], c: 2000, h: [[200, 3.5, 8.5, 2]] },
  probe: { t: 'probe', q: 1 },
  look: { t: 'look', look: LOOK, q: 2 },
  chat: { t: 'chat', text: 'colaí na resenha 🎶 <b>texto puro</b>', q: 3 },
  sit: { t: 'sit', seat: 'sofa-lounge#1', q: 4 },
  stand: { t: 'stand', q: 5 },
};
const SERVER: Record<string, ServerMsg> = {
  welcome: { t: 'welcome', you: 'ana', ep: '0a1b2c3d', rs: 4, now: 5000, lastQ: null, room: { id: 'a-resenha', version: 1 }, avatars: [AV], cap: 25 },
  time: { t: 'time', c: 1234.5, s: 99999 },
  snapshot: { t: 'snapshot', ep: '0a1b2c3d', rs: 0, avatars: [AV] },
  'snapshot (sentado, v3)': { t: 'snapshot', ep: '0a1b2c3d', rs: 0, avatars: [{ ...AV, m: { k: 'i', p: [9.5, 6.5], t0: 1000 }, seat: { id: 'sofa-lounge#1', t0: 1000 } }] },
  seat: { t: 'seat', ep: '0a1b2c3d', rs: 10, id: 'ana', seat: 'sofa-lounge#1', t0: 1200, dir: 'NW', m: { k: 'i', p: [9.5, 6.5], t0: 1200 } },
  'seat (reserva, sem m)': { t: 'seat', ep: '0a1b2c3d', rs: 11, id: 'ana', seat: 'sofa-lounge#1', t0: 1650, dir: 'NW' },
  'seat (levantou)': { t: 'seat', ep: '0a1b2c3d', rs: 12, id: 'ana', seat: null, t0: 2000, dir: 'NW' },
  'error (assento ocupado)': { t: 'error', code: 'seat_taken', re: 'sit', q: 4 },
  join: { t: 'join', ep: '0a1b2c3d', rs: 5, avatar: AV },
  leave: { t: 'leave', ep: '0a1b2c3d', rs: 6, id: 'ana' },
  move: { t: 'move', ep: '0a1b2c3d', rs: 7, id: 'ana', dir: 'SE', m: { ...MOTION, ts: 990 } },
  'move (lote v2)': { t: 'move', ep: '0a1b2c3d', rs: 8, id: 'ana', dir: 'SE', m: { k: 'i', p: [3.6, 8.5], t0: 1100, ts: 1080, a: 40 }, h: [{ k: 'k', p: [3.5, 8.5], t0: 1000, d: 2, ts: 980 }] },
  'move.reject': { t: 'move.reject', m: MOTION, dir: 'SE', cut: true, reason: 'credit' },
  look: { t: 'look', ep: '0a1b2c3d', rs: 9, id: 'ana', look: LOOK },
  ack: { t: 'ack', q: 2 },
  error: { t: 'error', code: 'rate_limited', re: 'look' },
  notice: { t: 'notice', code: 'budget' },
  'notice (modo lento)': { t: 'notice', code: 'slow_mode', until: 70_000 },
  'error (modo lento)': { t: 'error', code: 'slow_mode', re: 'chat', q: 4, wait: 6500 },
  chat: { t: 'chat', id: '0a1b2c3d-1', from: 'ana', name: 'Ana.Teste', text: 'colaí na resenha 🎶 <b>texto puro</b>', ts: 6000 },
  'chat (eco ao autor)': { t: 'chat', id: '0a1b2c3d-1', from: 'ana', name: 'Ana.Teste', text: 'colaí na resenha 🎶 <b>texto puro</b>', ts: 6000, q: 3 },
};

const INVALID_CLIENT: Record<string, unknown> = {
  'sem tipo': { proto: PROTO },
  'tipo desconhecido': { t: 'dm', text: 'oi' },
  'hello com campo extra': { ...CLIENT.hello, admin: true },
  'hello com cs fora do formato': { ...CLIENT.hello, cs: '<script>' },
  'move.key com direção 9': { t: 'move.key', d: 9, p: [1, 1] },
  'move.key com posição infinita': { t: 'move.key', d: 1, p: [1e9, 1] },
  'lote além da janela': { t: 'move.key', d: 1, p: [1, 1], a: 601 },
  'look sem q': { t: 'look', look: LOOK },
  'look não objeto': { t: 'look', look: [1, 2], q: 1 },
  'look gigante': { t: 'look', look: { x: 'x'.repeat(1300) }, q: 1 },
  'probe q 0': { t: 'probe', q: 0 },
  'chat sem q': { t: 'chat', text: 'oi' },
  'chat com autor falsificado': { t: 'chat', text: 'oi', q: 1, from: 'bia' },
  'chat com nickname falsificado': { t: 'chat', text: 'oi', q: 1, name: 'Moderação' },
  'chat com horário do cliente': { t: 'chat', text: 'oi', q: 1, ts: 1 },
  'chat não texto': { t: 'chat', text: { html: '<b>' }, q: 1 },
  'chat longo demais no fio': { t: 'chat', text: 'x'.repeat(601), q: 1 },
  'sit sem q': { t: 'sit', seat: 'sofa-lounge#1' },
  'sit com assento fora do formato': { t: 'sit', seat: '../admin', q: 1 },
  'sit com id numérico': { t: 'sit', seat: 3, q: 1 },
  'sit com posição do cliente': { t: 'sit', seat: 'sofa-lounge#1', q: 1, p: [9.5, 6.5] },
  'sit com instante do cliente': { t: 'sit', seat: 'sofa-lounge#1', q: 1, t0: 1 },
  'stand com campo extra': { t: 'stand', q: 1, seat: 'sofa-lounge#1' },
  'stand sem q': { t: 'stand' },
};

describe('contrato do protocolo (golden files)', () => {
  it('versão: v3 é a única aceita (P1.5a: assentos; v2 não conhece o evento `seat`)', () => {
    expect({ PROTO, PROTO_MIN, PROTO_MAX }).toEqual({ PROTO: 3, PROTO_MIN: 3, PROTO_MAX: 3 });
  });

  it('v2 → v3: um cliente v2 é recusado no hello (4001), e o v3 não aceita assento malformado', () => {
    let t = 1000;
    const room = new MemoryRoom(() => t, { probes: true, seed: 3 });
    const inbox: ServerMsg[] = [];
    const c = room.connect('velho', (text) => inbox.push(JSON.parse(text) as ServerMsg));
    room.message(c, JSON.stringify({ t: 'hello', proto: 2, build: 'b', catalog: CONTENT_HASH, cs: 'velhoxxxxxxxxxxx' }));
    expect(inbox).toEqual([{ t: 'notice', code: 'proto_unsupported' }]);
    expect(c.closed).toEqual({ code: CLOSE.proto_unsupported, reason: 'proto_unsupported' });
    // assento no avatar com campo a mais, ou id fora do formato: o cliente recusa o snapshot inteiro
    expect(parseServer(JSON.stringify({ ...SERVER['snapshot (sentado, v3)'], avatars: [{ ...AV, seat: { id: 'sofa-lounge#1', t0: 1, x: 1 } }] })).ok).toBe(false);
    expect(parseServer(JSON.stringify({ ...SERVER.seat, seat: '<b>' })).ok).toBe(false);
    t++;
  });

  it('mensagens canônicas: forma no fio estável, aceitas pelo validador do receptor e reencodadas idênticas', () => {
    const out: Record<string, Record<string, string>> = { 'C→S': {}, 'S→C': {} };
    for (const [k, m] of Object.entries(CLIENT)) {
      const text = encode(m);
      const p = parseClient(text);
      expect({ k, ok: p.ok }).toEqual({ k, ok: true });
      if (p.ok) expect(encode(p.msg)).toBe(text);
      out['C→S'][k] = text;
    }
    for (const [k, m] of Object.entries(SERVER)) {
      const text = encode(m);
      const p = parseServer(text);
      expect({ k, ok: p.ok }).toEqual({ k, ok: true });
      if (p.ok) expect(encode(p.msg)).toBe(text);
      out['S→C'][k] = text;
    }
    golden('messages.golden.json', `${JSON.stringify(out, null, 2)}\n`);
  });

  it('cobre todos os tipos do protocolo', () => {
    const types = (o: Record<string, { t: string }>) => [...new Set(Object.values(o).map((m) => m.t))].sort();
    expect(types(CLIENT)).toEqual(['chat', 'hello', 'look', 'move.key', 'move.to', 'probe', 'resync', 'sit', 'stand', 'time']);
    expect(types(SERVER)).toEqual(['ack', 'chat', 'error', 'join', 'leave', 'look', 'move', 'move.reject', 'notice', 'seat', 'snapshot', 'time', 'welcome']);
  });

  it('mensagens inválidas: recusadas, com o código estável', () => {
    const out: Record<string, string> = {};
    for (const [k, m] of Object.entries(INVALID_CLIENT)) {
      const p = parseClient(JSON.stringify(m));
      expect({ k, ok: p.ok }).toEqual({ k, ok: false });
      out[k] = p.ok ? 'ok' : p.error;
    }
    out['grande demais (> 2 KB)'] = (() => { const p = parseClient(JSON.stringify({ t: 'time', c: 1, pad: 'x'.repeat(3000) })); return p.ok ? 'ok' : p.error; })();
    out['JSON quebrado'] = (() => { const p = parseClient('{"t":'); return p.ok ? 'ok' : p.error; })();
    golden('invalid.golden.json', `${JSON.stringify(out, null, 2)}\n`);
  });

  it('sessão real contra o RoomCore: transcrição determinística', () => {
    let t = 10_000;
    const room = new MemoryRoom(() => t, { probes: true, seed: 11 });
    const lines: string[] = [];
    const mk = (id: string) => {
      const c = room.connect(id, (text) => lines.push(`${id} ← ${text}`));
      const send = (m: object) => { const text = JSON.stringify(m); lines.push(`${id} → ${text}`); room.message(c, text); };
      return { c, send };
    };
    const ana = mk('ana');
    ana.send({ t: 'hello', proto: PROTO, build: 'b', catalog: CONTENT_HASH, cs: 'anaxxxxxxxxxxxxx', look: defaultLook() });
    const bia = mk('bia');
    bia.send({ t: 'hello', proto: PROTO, build: 'b', catalog: CONTENT_HASH, cs: 'biaxxxxxxxxxxxxx' });
    t += 100;
    ana.send({ t: 'time', c: 5 });
    t += 100;
    ana.send({ t: 'move.to', to: [5, 8] });
    t += 400;
    ana.send({ t: 'look', look: LOOK, q: 1 });
    ana.send({ t: 'look', look: LOOK, q: 1 }); // duplicada
    t += 100;
    ana.send({ t: 'chat', text: ' oi\u202E <i>gente</i> 👋 ', q: 2 }); // P1.3a: limpo, eco com q, outros sem q
    ana.send({ t: 'chat', text: 'repetida', q: 2 }); // duplicada: sem difusão
    // P1.5a: bia anda até o acesso do primeiro assento da sala e senta; ana tenta o mesmo assento
    const seat = scene.seats[0];
    bia.send({ t: 'move.to', to: seat.access });
    t += 5000;
    bia.send({ t: 'sit', seat: seat.id, q: 1 });
    ana.send({ t: 'sit', seat: seat.id, q: 3 }); // ocupado (e longe)
    t += 100;
    bia.send({ t: 'stand', q: 2 });
    t += 100;
    bia.send({ t: 'resync' });
    t += 100;
    room.clientClose(bia.c);
    golden('session.golden.jsonl', `${lines.join('\n')}\n`);
    // tudo o que o servidor mandou passa no validador do cliente
    for (const l of lines.filter((x) => x.includes(' ← '))) expect(parseServer(l.split(' ← ')[1]).ok).toBe(true);
  });
});
