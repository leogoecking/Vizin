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

  it('saturação: gravando a cada 0,5 s por 10 min (150 ± 100 ms): ≤ 12/min, nenhuma recusa do servidor, termina na última', () => {
    const { sim, a, b, frames } = pair({ base: 150, jitter: 100 });
    const T = 10 * 60_000;
    frames(T + 15_000);
    // heartbeat por auto-resposta (a simulação não tem): mantém o observador parado vivo, como o input-sim
    for (let t = 0; t < T + 15_000; t += 30_000) sim.at(t, () => { for (const c of sim.room.conns) if (!c.closed) c.ping = sim.t; });
    let i = 0;
    for (let t = 2000; t < 2000 + T; t += 500) { const k = i++; sim.at(t, () => a.session.setLook(LOOKS[k % LOOKS.length])); }
    sim.run(T + 15_000);
    const st = a.session.lookStats;
    expect(st.limited).toBe(0);
    expect(st.sent).toBeLessThanOrEqual(4 + Math.ceil(0.2 * T / 1000)); // rajada + 0,2/s
    expect(st.sent).toBeGreaterThan(100); // e não para de enviar
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[(i - 1) % LOOKS.length]).look);
    expect(a.closes).toEqual([]);
    LAT['saturação 10 min'] = { gravações: i, enviadas: st.sent, porMinuto: +(st.sent / 10).toFixed(1), fundidas: st.coalesced, recusas: st.limited };
  }, 120_000);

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

});

/** Sessão isolada, relógio manual: só o cliente, com respostas do servidor injetadas à mão. */
function lone() {
  let now = 5000;
  const sent: Array<Record<string, unknown>> = [];
  const s = new NetSession({ map: scene.map, now: () => now, send: (t) => sent.push(JSON.parse(t)), build: 'x', contentHash: CONTENT_HASH, cs: 'csxxxxxxxxxxxxxx' });
  s.onOpen();
  s.onText(encode({ t: 'welcome', you: 'ana', ep: 'e', rs: 0, now, lastQ: null, room: { id: 'a-resenha', version: 1 }, avatars: [{ id: 'ana', name: 'ana', look: defaultLook(), dir: 'SE', m: { k: 'i', p: [1.5, 8.5], t0: now } }], cap: 25 }));
  const looks = () => sent.filter((m) => m.t === 'look') as Array<{ q: number; look: unknown }>;
  /** avança o relógio em passos de 100 ms, chamando tick() como o quadro faria */
  const run = (ms: number) => { for (let t = 0; t < ms; t += 100) { now += 100; s.tick(); } };
  const reply = (m: ServerMsg) => s.onText(encode(m));
  return { s, looks, run, reply, now: () => now };
}

describe('caixa de saída de look: erros e ausência de confirmação', () => {
  it('rate_limited não trava: a mais nova é preservada e reenviada com espera crescente e limitada', () => {
    const { s, looks, run, reply } = lone();
    s.setLook(LOOKS[0]);
    reply({ t: 'error', code: 'rate_limited', re: 'look' });
    s.setLook(LOOKS[1]); // intenção mais nova chega durante a espera
    run(900);
    expect(looks()).toHaveLength(1); // ainda esperando (1 s)
    run(200);
    expect(looks()).toHaveLength(2);
    expect(looks()[1].look).toEqual(LOOKS[1]); // a mais nova, não a recusada
    expect(looks()[1].q).toBeGreaterThan(looks()[0].q);
    reply({ t: 'ack', q: looks()[1].q });
    expect(s.lookPending).toBe(false);
    expect(s.lookStats).toMatchObject({ limited: 1, acked: 1 });
  });

  it('mais nova gravada enquanto a recusada estava em voo: a recusa não a sobrescreve', () => {
    const { s, looks, run, reply } = lone();
    s.setLook(LOOKS[0]);
    s.setLook(LOOKS[1]); // espera: só uma em voo
    reply({ t: 'error', code: 'rate_limited', re: 'look' });
    run(1100);
    expect(looks().map((m) => m.look)).toEqual([LOOKS[0], LOOKS[1]]);
  });

  it('recusas seguidas: espera dobra (1, 2, 4, 8 s) e para após 5 tentativas; nova gravação ou reconexão retomam', () => {
    const { s, looks, run, reply } = lone();
    s.setLook(LOOKS[0]);
    const gaps: number[] = [];
    for (let i = 0; i < 6; i++) {
      const n = looks().length;
      reply({ t: 'error', code: 'rate_limited', re: 'look' });
      let waited = 0;
      while (looks().length === n && waited < 30_000) { run(100); waited += 100; }
      gaps.push(looks().length > n ? waited : -1);
    }
    expect(gaps.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(gaps[4]).toBe(-1); // 5ª recusa: estacionada, sem novas tentativas sozinha
    expect(s.lookPending).toBe(true); // a intenção continua guardada (e vai no próximo hello)
    expect(s.lookStats.parked).toBe(1);
    s.setLook(LOOKS[2]); // a pessoa grava de novo: volta a tentar (respeitando a espera)
    run(20_000);
    expect(looks().at(-1)!.look).toEqual(LOOKS[2]);
  });

  it('sem confirmação nenhuma (erro sem `re`, resposta perdida): reenvia após o prazo, uma vez por espera', () => {
    const { s, looks, run, reply } = lone();
    s.setLook(LOOKS[0]);
    run(4900);
    expect(looks()).toHaveLength(1);
    run(200 + 1000);
    expect(looks()).toHaveLength(2); // prazo de 5 s + espera de 1 s
    expect(s.lookStats.timeouts).toBe(1);
    reply({ t: 'ack', q: looks()[1].q });
    run(20_000);
    expect(looks()).toHaveLength(2);
    expect(s.lookPending).toBe(false);
  });

  it('ack atrasado da tentativa anterior não confirma a nova, nem gera reenvio extra', () => {
    const { s, looks, run, reply } = lone();
    s.setLook(LOOKS[0]);
    run(6200); // prazo esgotado: reenviou
    const [first, second] = looks();
    reply({ t: 'ack', q: first.q });
    expect(s.lookPending).toBe(true);
    reply({ t: 'ack', q: second.q });
    expect(s.lookPending).toBe(false);
  });

  it('aparência que o protocolo recusaria nem entra na caixa de saída: o hello continua válido e reconecta', () => {
    const { sim, a, b, frames } = pair({ base: 50, jitter: 0 });
    frames(20_000);
    sim.at(2000, () => { a.session.setLook({ huge: 'x'.repeat(1500) }); a.session.setLook([1, 2]); });
    sim.at(3000, () => a.disconnect());
    sim.at(4000, () => a.connect());
    sim.run(20_000);
    expect(a.session.stats.welcomes).toBe(2);
    expect(a.session.lookStats).toMatchObject({ sent: 0, rejected: 2 });
    expect(b.session.peers.has('alice')).toBe(true);
  });

  it('defensivo: erro de conteúdo com `re: look` (forma inválida, não falta de ficha) descarta essa, sem laço', () => {
    const { s, looks, run, reply } = lone();
    s.setLook(LOOKS[0]);
    reply({ t: 'error', code: 'bad_fields', re: 'look' });
    run(30_000);
    expect(looks()).toHaveLength(1);
    expect(s.lookPending).toBe(false);
    expect(s.lookStats.rejected).toBe(1);
  });

  it('servidor real: balde `total` esgotado na chegada da look (rajada de outras mensagens) → recupera sozinho', () => {
    const { sim, a, b, frames } = pair({ base: 50, jitter: 0 });
    frames(40_000);
    // 17 mensagens na mesma conexão esgotam o `total` (8/s, rajada 16) logo antes da look chegar
    sim.at(2040, () => { for (let i = 0; i < 17; i++) sim.room.message(a.conn!, JSON.stringify({ t: 'time', c: i })); });
    sim.at(2100, () => a.session.setLook(LOOKS[4]));
    sim.run(40_000);
    expect(b.session.peers.get('alice')!.look).toEqual(sanitizeLook(LOOKS[4]).look);
    expect(a.session.lookPending).toBe(false);
    expect(a.session.lookStats.limited).toBeGreaterThanOrEqual(1);
    expect(a.closes).toEqual([]);
  });
});

describe('aparência: hibernação e resync', () => {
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
