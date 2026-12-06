// Estimativa LOCAL de CPU por evento do RoomCore e tamanhos de mensagem (P1.0).
// Mede a lógica pura (parse, validação, avaliação de movimento, A*, codificação e difusão para N
// conexões) no V8 do Node, nesta máquina. NÃO é a CPU medida na Cloudflare (que inclui o runtime,
// a serialização do anexo e o envio real) — serve para ver a ordem de grandeza frente aos 10 ms
// por invocação do plano gratuito. Uso: npm run net:cpu
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { MemoryRoom } from '../../server/src/room/memory';
import { buildRoom } from '../../src/world/room';
import { MP_FURNITURE, MP_ROOM, CONTENT_HASH } from '../../src/net/content';
import { encode, MAX_BATCH, motionFromWire, PROTO, type HistEntry } from '../../src/net/protocol';
import { scene } from '../../server/src/room/factory';
import { evaluate, keyCode, q3 } from '../../src/core/motion';
import { defaultLook } from '../../src/avatar/looks';
import { rng } from './sim';

const OUT = 'docs/evidence/p1.0';
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const stat = (xs: number[]) => ({ n: xs.length, p50: +pct(xs, 0.5).toFixed(4), p95: +pct(xs, 0.95).toFixed(4), p99: +pct(xs, 0.99).toFixed(4), max: +Math.max(...xs).toFixed(4) });

test('CPU estimada por evento e tamanhos', () => {
  const result: Record<string, unknown> = { kind: 'ESTIMATIVA LOCAL (Node/V8, lógica pura; não é CPU da Cloudflare)', machine: cpus()[0]?.model, node: process.version };

  // módulo da sala: construído uma vez por isolate (não a cada despertar do objeto)
  const tb: number[] = [];
  for (let i = 0; i < 30; i++) { const t = performance.now(); buildRoom(MP_ROOM, MP_FURNITURE); tb.push(performance.now() - t); }
  result.buildRoomMs = stat(tb.slice(5));

  for (const N of [10, 25, 30]) {
    let now = 1_000_000;
    const room = new MemoryRoom(() => now, { capacity: 40, probes: false });
    const r = rng(N);
    const conns = [];
    let bytesOut = 0, msgsOut = 0;
    const hello: number[] = [];
    for (let i = 0; i < N; i++) {
      const c = room.connect(`u${i}`, (t) => { bytesOut += t.length; msgsOut++; });
      const t = performance.now();
      room.message(c, encode({ t: 'hello', proto: PROTO, build: 'cpu', catalog: CONTENT_HASH, cs: `cpu-cs-${i}-000000`, look: defaultLook() }));
      hello.push(performance.now() - t);
      conns.push(c);
    }
    const key: number[] = [], click: number[] = [], time: number[] = [], resync: number[] = [];
    // aquecimento + medição: mistura de âncoras (60%), cliques (25%), time (10%), resync (5%)
    for (let i = 0; i < 6000; i++) {
      now += 1000 / (N * 1.2); // ~1,2 mensagem por jogador por segundo
      const c = conns[Math.floor(r() * N)];
      // âncora honesta: a posição avaliada agora (antes: o início do movimento, que gerava recusas
      // em série e, com a reaplicação, chegava a expulsar a conexão no meio da medição)
      const ev = evaluate(scene.map, motionFromWire(c.att.m!), now).p;
      const m = { p: [q3(ev.x), q3(ev.y)] as [number, number] };
      const x = r();
      let text: string, bucket: number[];
      if (x < 0.6) { text = encode({ t: 'move.key', d: keyCode(r() < 0.5 ? 1 : -1, r() < 0.5 ? 1 : 0), p: m.p, c: now }); bucket = key; }
      else if (x < 0.85) { text = encode({ t: 'move.to', to: [1 + Math.floor(r() * 16), 1 + Math.floor(r() * 12)], p: m.p }); bucket = click; }
      else if (x < 0.95) { text = encode({ t: 'time', c: now }); bucket = time; }
      else { text = encode({ t: 'resync' }); bucket = resync; }
      // reabastece os baldes para medir o caminho normal (não o de limite de taxa); heartbeat
      // simulado (sem ele, o relógio da medição passa de 75 s e a sala fecha as conexões, e o
      // resto mediria só o descarte — corrigido na revisão da movimentação)
      c.att.buckets = {};
      c.att.rejects = { n: 0, since: now };
      for (const o of conns) o.ping = now;
      if (c.closed || !c.att.hello) throw new Error(`conexão caiu (${JSON.stringify(c.closed)}, hello ${c.att.hello}, i ${i}, N ${N}): a medição não seria do caminho completo`);
      const t = performance.now();
      room.message(c, text);
      const dt = performance.now() - t;
      if (i >= 1000) bucket.push(dt);
    }
    // pior caso do agrupamento (v2): MAX_BATCH entradas numa mensagem (teclado; e cliques, cada um com A*)
    const batchKey: number[] = [], batchClick: number[] = [];
    for (let i = 0; i < 1500; i++) {
      now += 1000 / (N * 1.2);
      const c = conns[Math.floor(r() * N)];
      const pe = evaluate(scene.map, motionFromWire(c.att.m!), now).p;
      const p: [number, number] = [q3(pe.x), q3(pe.y)];
      const click = i % 2 === 1;
      const h: HistEntry[] = Array.from({ length: MAX_BATCH - 1 }, (_, k) => (click
        ? [400 - k * 50, p[0], p[1], 1 + Math.floor(r() * 16), 1 + Math.floor(r() * 12)]
        : [400 - k * 50, p[0], p[1], keyCode(k % 2 ? 1 : -1, k % 3 ? 1 : 0)]) as HistEntry);
      const text = click
        ? encode({ t: 'move.to', to: [1 + Math.floor(r() * 16), 1 + Math.floor(r() * 12)], p, a: 10, h, c: now })
        : encode({ t: 'move.key', d: keyCode(1, 1), p, a: 10, h, c: now });
      // âncoras sintéticas geram recusas: zera a suspeita para medir sempre o caminho completo
      c.att.buckets = {};
      c.att.rejects = { n: 0, since: now };
      for (const o of conns) o.ping = now;
      if (c.closed || !c.att.hello) throw new Error(`conexão caiu (${JSON.stringify(c.closed)}, hello ${c.att.hello}, i ${i}, N ${N}): a medição não seria do caminho completo`);
      const t = performance.now();
      room.message(c, text);
      const dt = performance.now() - t;
      if (i >= 300) (click ? batchClick : batchKey).push(dt);
    }
    const welcome = encode({ t: 'welcome', you: 'u0', ep: room.core.ep, rs: 0, now, lastQ: null, room: { id: 'a-resenha', version: 1 }, avatars: room.core.snapshotAvatars(), cap: 25 });
    const close: number[] = [];
    for (const c of conns.slice(0, Math.min(10, N))) { const t = performance.now(); room.clientClose(c); close.push(performance.now() - t); }
    result[`room${N}`] = {
      helloMs: stat(hello), moveKeyMs: stat(key), moveToMs: stat(click), batchKey8Ms: stat(batchKey), batchClick8Ms: stat(batchClick), timeMs: stat(time), resyncMs: stat(resync), closeMs: stat(close),
      snapshotBytes: welcome.length, maxAttachmentBytes: room.maxAttachment,
      avgOutBytesPerMsg: Math.round(bytesOut / msgsOut),
    };
  }
  // tamanhos de mensagens típicas
  result.sizes = {
    moveKeyClient: encode({ t: 'move.key', d: 7, p: [12.345, 8.25], c: 1733450000123 }).length,
    moveToClient: encode({ t: 'move.to', to: [14, 9], p: [12.345, 8.25], c: 1733450000123 }).length,
    moveKeyBatch3Client: encode({ t: 'move.key', d: 7, p: [12.345, 8.25], a: 37, h: [[412, 11.876, 8.25, 6], [205, 12.101, 8.25, 7]], c: 1733450000123 }).length,
    moveKeyBatch8Client: encode({ t: 'move.key', d: 7, p: [12.345, 8.25], a: 37, h: Array.from({ length: MAX_BATCH - 1 }, (_, k) => [450 - k * 50, 12.345, 8.25, k % 9] as HistEntry), c: 1733450000123 }).length,
    moveKeyEvent: encode({ t: 'move', ep: 'a1b2c3d4', rs: 12345, id: 'bot-01', dir: 'SE', m: { k: 'k', p: [12.345, 8.25], t0: 1733450000123, d: 7, ts: 1733450000050 } }).length,
    movePathEvent10: encode({ t: 'move', ep: 'a1b2c3d4', rs: 12345, id: 'bot-01', dir: 'SE', m: { k: 'p', p: [12.345, 8.25], t0: 1733450000123, path: Array.from({ length: 10 }, (_, i) => [3 + i, 8] as [number, number]), ts: 1733450000050 } }).length,
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/cpu-local.json`, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}, 120_000);
