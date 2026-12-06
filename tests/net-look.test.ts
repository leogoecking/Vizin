// P1.1 — sincronização de aparência: protocolo `look`, saneamento no servidor, idempotência por
// cs/q, caixa de saída, controle de frequência, e preservação em reconexão, hibernação e resync.
import { afterAll, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Sim, SimClient, type LinkSpec } from '../tools/net/sim';
import { World } from '../src/core/world';
import { defaultLook, randomLook } from '../src/avatar/looks';
import { sanitizeLook } from '../src/avatar/persistence';
import { CONTENT_HASH } from '../src/net/content';
import { WorldSync } from '../src/net/world-sync';
import { NetSession } from '../src/net/session';
import { encode, parseClient, parseServer, PROTO, type ServerMsg } from '../src/net/protocol';
import { MemoryRoom } from '../server/src/room/memory';
import { scene } from '../server/src/room/factory';
import { LIMITS } from '../server/src/room/core';

const seeded = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const LOOKS = Array.from({ length: 12 }, (_, i) => randomLook(seeded(100 + i)));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Aparência adulterada à mão: corpo, paleta, slot, item e campos fora do contrato. */
const EVIL = {
  body: 'admin', skin: '#000000', hairColor: 'javascript:alert(1)', expression: '<img src=x onerror=alert(1)>',
  items: { hat: { id: '<script>alert(1)</script>' }, top: { id: 'top.nao-existe', colors: { primary: 'url(evil)' } } },
  __proto__x: 1, extra: 'x'.repeat(200),
};

/** Sala real + clientes crus (mensagens escritas à mão). */
function raw() {
  let t = 1000;
  const room = new MemoryRoom(() => t, { probes: true, seed: 5 });
  const mk = (id: string) => {
    const inbox: ServerMsg[] = [];
    const c = room.connect(id, (text) => inbox.push(JSON.parse(text) as ServerMsg));
    room.message(c, encode({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs: `${id}xxxxxxxxxxxxxxxx`.slice(0, 16) }));
    return { c, inbox, send: (m: object) => room.message(c, JSON.stringify(m)), of: (k: string) => inbox.filter((m) => m.t === k) };
  };
  return { room, mk, get t() { return t; }, set t(v) { t = v; } };
}

/** alice e bob conectados por enlaces simulados; bob desenha num World pela WorldSync (N1). */
function pair(link: LinkSpec, seed = 3) {
  const sim = new Sim(seed);
  const a = new SimClient(sim, 'alice', link, seed * 7 + 1);
  const b = new SimClient(sim, 'bob', link, seed * 7 + 2);
  const world = new World(scene.map);
  const sync = new WorldSync(world, b.session);
  sim.at(0, () => a.connect());
  sim.at(0, () => b.connect());
  const frames = (until: number, each?: () => void) => {
    for (let t = 0; t < until; t += 1000 / 60) sim.at(t, () => { a.frame(); b.frame(); sync.update(); each?.(); });
  };
  return { sim, a, b, world, sync, frames };
}

describe('protocolo: look', () => {
  it('C→S: aparência + q; recusa q ausente/zero, campos extras, aparência que não é objeto ou grande demais', () => {
    const ok = (m: object) => parseClient(JSON.stringify(m)).ok;
    expect(ok({ t: 'look', look: LOOKS[0], q: 1 })).toBe(true);
    expect(ok({ t: 'look', look: LOOKS[0] })).toBe(false);
    expect(ok({ t: 'look', look: LOOKS[0], q: 0 })).toBe(false);
    expect(ok({ t: 'look', look: LOOKS[0], q: 1, x: 1 })).toBe(false);
    expect(ok({ t: 'look', look: 'urban', q: 1 })).toBe(false);
    expect(ok({ t: 'look', look: { pad: 'x'.repeat(1300) }, q: 1 })).toBe(false);
  });
  it('S→C: evento de estado sequenciado (ep, rs, id, look)', () => {
    const ok = (m: object) => parseServer(JSON.stringify(m)).ok;
    expect(ok({ t: 'look', ep: 'e', rs: 3, id: 'ana', look: LOOKS[0] })).toBe(true);
    expect(ok({ t: 'look', ep: 'e', id: 'ana', look: LOOKS[0] })).toBe(false);
    expect(ok({ t: 'look', ep: 'e', rs: 3, id: 'ana', look: 'x' })).toBe(false);
  });
});

describe('servidor: saneamento, idempotência e frequência', () => {
  it('aparência adulterada é saneada antes de ser guardada e difundida (nada do texto malicioso passa)', () => {
    const r = raw();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    ana.send({ t: 'look', look: LOOKS[0], q: 1 }); // parte de uma aparência diferente da saneada
    ana.send({ t: 'look', look: EVIL, q: 2 });
    const ev = bia.of('look').at(-1) as Extract<ServerMsg, { t: 'look' }>;
    expect(ev.id).toBe('ana');
    expect(ev.look).toEqual(sanitizeLook(EVIL).look);
    expect(JSON.stringify(ev.look)).not.toMatch(/script|onerror|javascript|admin|url\(|nao-existe|extra/);
    expect(ana.of('ack')).toEqual([{ t: 'ack', q: 1 }, { t: 'ack', q: 2 }]);
    expect(ana.c.closed).toBeNull();
    // e é a que vale para quem chega depois (snapshot)
    const cris = r.mk('cris');
    const w = cris.of('welcome')[0] as Extract<ServerMsg, { t: 'welcome' }>;
    expect(w.avatars.find((x) => x.id === 'ana')!.look).toEqual(sanitizeLook(EVIL).look);
  });

  it('duplicada (q ≤ lastQ) só é confirmada de novo, sem efeito; aparência igual não é difundida', () => {
    const r = raw();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    ana.send({ t: 'look', look: LOOKS[1], q: 1 });
    ana.send({ t: 'look', look: LOOKS[2], q: 1 }); // mesmo q: duplicada (reenvio) — não muda nada
    ana.send({ t: 'look', look: LOOKS[1], q: 2 }); // q novo, mesma aparência: confirma sem difundir
    expect(bia.of('look')).toHaveLength(1);
    expect((bia.of('look')[0] as Extract<ServerMsg, { t: 'look' }>).look).toEqual(sanitizeLook(LOOKS[1]).look);
    expect(ana.of('ack')).toEqual([{ t: 'ack', q: 1 }, { t: 'ack', q: 1 }, { t: 'ack', q: 2 }]);
    expect(ana.c.att.lastQ).toBe(2);
  });

  it('o balde `look` limita quem ignora o cliente: além da rajada, rate_limited (e conta suspeita)', () => {
    const r = raw();
    const ana = r.mk('ana');
    for (let q = 1; q <= LIMITS.look.burst + 3; q++) ana.send({ t: 'look', look: LOOKS[q % LOOKS.length], q });
    expect(ana.of('ack')).toHaveLength(LIMITS.look.burst);
    expect(ana.of('error').filter((e) => (e as { code: string }).code === 'rate_limited')).toHaveLength(3);
  });
});

// VZ_LOOK_OUT=<arquivo>: grava as latências medidas (evidência da fase; SIMULAÇÃO em tempo virtual)
const LAT: Record<string, unknown> = {};
afterAll(() => {
  if (process.env.VZ_LOOK_OUT) writeFileSync(process.env.VZ_LOOK_OUT, `${JSON.stringify({ kind: 'SIMULAÇÃO (tempo virtual; RoomCore real + NetSession + WorldSync; 8 trocas por enlace, 1 a cada 3 s; amostragem a 60 Hz)', links: LAT }, null, 2)}\n`);
});

describe('cliente: propagação, caixa de saída e frequência', () => {
  for (const link of [{ base: 30, jitter: 10 }, { base: 100, jitter: 30 }, { base: 200, jitter: 60 }]) {
    it(`${link.base} ± ${link.jitter} ms por sentido: a aparência nova aparece para o outro em < 1 s, no avatar que já existe`, () => {
      const { sim, a, world, sync, frames } = pair(link);
      frames(30_000);
      const lat: number[] = [];
      let want: unknown = null, since = 0;
      LOOKS.slice(0, 8).forEach((look, i) => sim.at(2000 + i * 3000, () => { a.session.setLook(look); want = sanitizeLook(look).look; since = sim.t; }));
      for (let t = 2000; t < 30_000; t += 1000 / 60) sim.at(t + 1, () => {
        const av = world.avatars.get('net:alice');
        if (want && av && same(av.look, want)) { lat.push(sim.t - since); want = null; }
      });
      sim.run(30_000);
      expect(lat).toHaveLength(8);
      expect(Math.max(...lat)).toBeLessThan(1000);
      expect(sync.stats.lookUpdates).toBe(8); // atualizou o avatar existente, sem recriar
      expect([...world.avatars.keys()].filter((k) => k.startsWith('net:'))).toEqual(['net:alice']);
      expect(a.session.lookStats).toMatchObject({ sent: 8, acked: 8, resent: 0 });
      expect(a.session.lookPending).toBe(false);
      expect(a.closes).toEqual([]);
      LAT[`${link.base}±${link.jitter} ms`] = { latencyMs: lat.map((x) => Math.round(x)), maxMs: Math.round(Math.max(...lat)), stats: { ...a.session.lookStats, maxAckMs: Math.round(a.session.lookStats.maxAckMs) } };
    }, 60_000);
  }

  it('salvar em sequência rápida (editor): a mais nova vence, nada é recusado e o outro termina na última', () => {
    const { sim, a, b, frames } = pair({ base: 100, jitter: 30 });
    frames(20_000);
    LOOKS.forEach((look, i) => sim.at(2000 + i * 150, () => a.session.setLook(look))); // 12 em 1,8 s
    sim.run(20_000);
    expect(sanitizeLook(b.session.peers.get('alice')!.look).look).toEqual(sanitizeLook(LOOKS.at(-1)).look);
    expect(a.session.lookStats.coalesced).toBeGreaterThan(0);
    expect(a.session.lookStats.sent).toBeLessThanOrEqual(LIMITS.look.burst);
    expect(a.session.stats.rateLimited).toBe(0);
    expect(a.closes).toEqual([]);
  });

  it('eco saneado: quem enviou uma aparência adulterada recebe a versão do servidor', () => {
    const { sim, a, b, frames } = pair({ base: 50, jitter: 10 });
    frames(6000);
    sim.at(1000, () => a.session.setLook(LOOKS[0]));
    sim.at(2000, () => a.session.setLook(EVIL));
    sim.run(6000);
    expect(a.session.selfLook).toEqual(sanitizeLook(EVIL).look);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(EVIL).look);
  });
});

describe('preservação: reconexão, hibernação e resync', () => {
  it('queda logo depois de enviar: o servidor recebeu; o marco (lastQ) do welcome confirma, sem reenvio', () => {
    const { sim, a, b, frames } = pair({ base: 100, jitter: 0 });
    frames(12_000);
    sim.at(2000, () => { a.session.setLook(LOOKS[3]); a.disconnect(); }); // cai antes do ack
    sim.at(4000, () => a.connect());
    sim.run(12_000);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[3]).look);
    expect(a.session.lookPending).toBe(false);
    expect(a.session.lookStats).toMatchObject({ sent: 1, resent: 0, acked: 1 });
  });

  it('mensagem perdida na rede (sem ack, marco menor): a caixa de saída reenvia uma vez, com q novo', () => {
    const { sim, a, b, frames } = pair({ base: 100, jitter: 0 });
    frames(12_000);
    let dropped = 0;
    const orig = sim.room.message.bind(sim.room);
    sim.room.message = (c, t) => { if (!dropped && t.includes('"t":"look"')) { dropped++; return; } orig(c, t); };
    sim.at(2000, () => { a.session.setLook(LOOKS[3]); a.disconnect(); });
    sim.at(4000, () => a.connect());
    sim.run(12_000);
    expect(dropped).toBe(1);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[3]).look);
    expect(a.session.lookPending).toBe(false);
    expect(a.session.lookStats).toMatchObject({ sent: 2, resent: 1, acked: 1 });
  });

  it('aparência trocada desconectado: o hello da reconexão já leva a nova', () => {
    const { sim, a, b, frames } = pair({ base: 60, jitter: 0 });
    frames(10_000);
    sim.at(2000, () => a.disconnect());
    sim.at(2500, () => a.session.setLook(LOOKS[4]));
    sim.at(4000, () => a.connect());
    sim.run(10_000);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[4]).look);
  });

  it('retomada com o mesmo cs: o contador q continua acima do marco do servidor (lastQ)', () => {
    const { sim, a, frames } = pair({ base: 60, jitter: 0 });
    frames(12_000);
    let lastQ: number | null = -1;
    const prev = a.session.onEvent;
    a.session.onEvent = (e) => { prev(e); if (e.kind === 'welcome') lastQ = e.resumedQ; };
    sim.at(1500, () => a.session.setLook(LOOKS[5]));
    sim.at(5000, () => a.session.setLook(LOOKS[6]));
    sim.at(7000, () => a.disconnect());
    sim.at(7500, () => a.connect());
    sim.at(9000, () => a.session.setLook(LOOKS[7]));
    sim.run(12_000);
    expect(lastQ).toBe(2); // marco gravado no close e devolvido no welcome
    const conn = sim.room.conns.find((c) => !c.closed && c.att.id === 'alice')!;
    expect(conn.att.lastQ).toBe(3); // a nova saiu com q = 3 > 2 e foi aceita
    expect(conn.att.look).toEqual(sanitizeLook(LOOKS[7]).look);
  });

  it('o contador q nunca fica abaixo do marco devolvido no welcome (mensagem nova não vira duplicata)', () => {
    const sent: string[] = [];
    const s = new NetSession({ map: scene.map, now: () => 5000, send: (t) => sent.push(t), build: 'x', contentHash: CONTENT_HASH, cs: 'csxxxxxxxxxxxxxx' });
    s.onOpen();
    s.onText(encode({ t: 'welcome', you: 'ana', ep: 'e', rs: 0, now: 5000, lastQ: 7, room: { id: 'a-resenha', version: 1 }, avatars: [{ id: 'ana', name: 'ana', look: defaultLook(), dir: 'SE', m: { k: 'i', p: [1.5, 8.5], t0: 5000 } }], cap: 25 }));
    s.setLook(LOOKS[0]);
    const look = sent.map((t) => JSON.parse(t)).find((m) => m.t === 'look');
    expect(look.q).toBe(8);
  });

  it('hibernação: a aparência vem dos anexos; o snapshot da época nova e os eventos seguintes a levam', () => {
    const { sim, a, b, frames } = pair({ base: 60, jitter: 0 });
    frames(12_000);
    sim.at(1500, () => a.session.setLook(LOOKS[8]));
    sim.at(4000, () => { b.session.peers.get('alice')!.look = { stale: true }; sim.room.hibernate(); });
    sim.at(4100, () => a.session.key(1)); // primeiro evento da época nova: snapshot antes dele
    sim.at(7000, () => a.session.setLook(LOOKS[9]));
    let snapLook: unknown = null;
    sim.at(4000, () => {
      const prev = b.session.onText.bind(b.session);
      b.session.onText = (t: string) => { const m = JSON.parse(t) as ServerMsg; if (m.t === 'snapshot') snapLook = m.avatars.find((x) => x.id === 'alice')?.look; prev(t); };
    });
    sim.run(12_000);
    expect(snapLook).toEqual(sanitizeLook(LOOKS[8]).look);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[9]).look);
    expect(a.closes).toEqual([]);
  });

  it('resync: o snapshot direcionado traz a aparência atual (inclusive a de quem pediu)', () => {
    const { sim, a, b, world, frames } = pair({ base: 60, jitter: 0 });
    frames(10_000);
    sim.at(1500, () => a.session.setLook(LOOKS[10]));
    sim.at(4000, () => { b.session.peers.get('alice')!.look = { stale: true }; (b.session as unknown as { requestResync(n: number): void }).requestResync(sim.t); });
    sim.at(4000, () => { a.session.selfLook = null; (a.session as unknown as { requestResync(n: number): void }).requestResync(sim.t); });
    sim.run(10_000);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[10]).look);
    expect(world.avatars.get('net:alice')!.look).toEqual(sanitizeLook(LOOKS[10]).look);
    expect(a.session.selfLook).toEqual(sanitizeLook(LOOKS[10]).look);
  });

  it('cliente v2 antigo (sem `look`) vê o evento como buraco de sequência e se recupera pelo resync', () => {
    const r = raw();
    const ana = r.mk('ana');
    const old = r.mk('old');
    ana.send({ t: 'look', look: LOOKS[11], q: 1 });
    // o cliente antigo descartaria `look` (tipo desconhecido); o próximo evento chega com rs pulado
    const evs = old.of('look');
    expect(evs).toHaveLength(1);
    old.send({ t: 'resync' });
    const snap = old.of('snapshot').at(-1) as Extract<ServerMsg, { t: 'snapshot' }>;
    expect(snap.avatars.find((x) => x.id === 'ana')!.look).toEqual(sanitizeLook(LOOKS[11]).look);
  });
});

describe('N1: modo remoto do World', () => {
  it('remotos não aceitam comandos locais; criados, movidos, atualizados e removidos só pela rede', () => {
    const w = new World(scene.map);
    const r = w.upsertRemote('net:x', { x: 3.5, y: 8.5 }, 'SE', defaultLook());
    expect(w.upsertRemote('net:x', { x: 9, y: 9 }, 'NE', defaultLook())).toBe(r); // não duplica
    expect(w.moveTo('net:x', { x: 5, y: 8 })).toBeNull();
    w.setIntent('net:x', { x: 1, y: 0 });
    w.update(0.5);
    expect(r.pos).toEqual({ x: 3.5, y: 8.5 }); // o mundo não o desloca
    w.setRemoteState('net:x', { x: 4, y: 8.5 }, 'NE', true);
    w.update(0.1);
    expect(r).toMatchObject({ pos: { x: 4, y: 8.5 }, dir: 'NE', state: 'walk' });
    w.setLook('net:x', LOOKS[0]);
    expect(r.look).toBe(LOOKS[0]);
    expect(w.removeAvatar('net:x')).toBe(true);
    expect(w.avatars.has('net:x')).toBe(false);
  });
});
