// P1.5a — ocupação autoritativa de assentos (RF-40, CA-03): regras da sala, exclusividade dos 23
// assentos, admissão antecipada (reserva) e seu cancelamento, levantar implícito só com movimento
// válido, desconexão/reconexão/substituição/hibernação/deploy, limites, e o lado do cliente
// (sessão, linha do tempo dos remotos sem teletransporte prematuro, World e profundidade).
import { describe, expect, it } from 'vitest';
import { MemoryRoom } from '../server/src/room/memory';
import { scene } from '../server/src/room/factory';
import { LIMITS, SEAT_ARRIVE_MS, SEAT_REACH } from '../server/src/room/core';
import { CONTENT_HASH } from '../src/net/content';
import { CLOSE, encode, motionFromWire, PROTO, type MotionWire, type ServerMsg } from '../src/net/protocol';
import { evaluate, keyCode, KEY_NONE, pathLength } from '../src/core/motion';
import { tileCenter } from '../src/core/iso';
import { AVATAR_SPEED, World } from '../src/core/world';
import { WorldSync } from '../src/net/world-sync';
import { seatPose } from '../src/world/interact';
import { defaultLook } from '../src/avatar/looks';
import { rng, Sim, SimClient } from '../tools/net/sim';

type Seat = (typeof scene.seats)[number];
const SEATS = scene.seats;
const center = (t: [number, number]) => tileCenter(t[0], t[1]);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Sala real em memória + clientes crus (mensagens escritas à mão), relógio controlado. */
function harness(opts: { capacity?: number } = {}) {
  const h = { t: 1000 };
  const room = new MemoryRoom(() => h.t, { probes: true, seed: 9, capacity: opts.capacity ?? 30 });
  let n = 0;
  /** Heartbeat de todas as conexões (auto-resposta do runtime): sem ele, a sala as daria por mortas. */
  const alive = () => { for (const c of room.conns) c.ping = h.t; };
  const mk = (id: string, cs = `${id}xxxxxxxxxxxxxxxx`.slice(0, 16), resume = false) => {
    const inbox: ServerMsg[] = [];
    const closes: number[] = [];
    const c = room.connect(id, (text) => inbox.push(JSON.parse(text) as ServerMsg), (code) => closes.push(code));
    const cl = {
      id, c, inbox, closes, q: 0,
      send: (m: object) => { alive(); room.message(c, JSON.stringify(m)); },
      of: <K extends ServerMsg['t']>(k: K) => inbox.filter((m): m is Extract<ServerMsg, { t: K }> => m.t === k),
      last: <K extends ServerMsg['t']>(k: K) => cl.of(k).at(-1),
      sit: (seat: string) => { cl.send({ t: 'sit', seat, q: ++cl.q }); return cl.q; },
      stand: () => { cl.send({ t: 'stand', q: ++cl.q }); return cl.q; },
      clear: () => { inbox.length = 0; },
    };
    alive();
    room.message(c, JSON.stringify({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs, resume }));
    n++;
    return cl;
  };
  /** Anda até o tile e espera chegar (sem pressa: 20 s cobrem a sala inteira). */
  const walk = (cl: ReturnType<typeof mk>, tile: [number, number]) => { cl.send({ t: 'move.to', to: tile }); h.t += 20_000; };
  /** Assentos ocupados agora, pelos anexos vivos (a fonte da verdade da sala). */
  const occupancy = () => {
    const live = room.conns.filter((c) => !c.closed && c.att.hello && !c.att.replaced);
    const bySeat = new Map<string, string[]>();
    for (const c of live) if (c.att.seat) bySeat.set(c.att.seat.id, [...(bySeat.get(c.att.seat.id) ?? []), c.att.id]);
    return bySeat;
  };
  const snapshotOf = (cl: ReturnType<typeof mk>) => { cl.clear(); h.t += 6000; cl.send({ t: 'resync' }); return cl.last('snapshot')!; };
  return { h, room, mk, walk, occupancy, snapshotOf, get n() { return n; } };
}

/** Invariantes de exclusividade: ≤ 1 pessoa por assento e ≤ 1 assento por pessoa. */
function exclusive(occ: Map<string, string[]>): void {
  const people = [...occ.values()].flat();
  for (const [seat, who] of occ) expect({ seat, who: who.length }).toEqual({ seat, who: 1 });
  expect(new Set(people).size).toBe(people.length);
}

describe('P1.5a: regras da sala (RF-40)', () => {
  it('a sala tem 23 assentos com ids no formato do protocolo e acessos andáveis', () => {
    expect(SEATS).toHaveLength(23);
    for (const s of SEATS) {
      expect(s.id).toMatch(/^[A-Za-z0-9_.:-]{1,48}#[0-9]{1,2}$/);
      expect(scene.map.isWalkable(s.access[0], s.access[1])).toBe(true);
      expect(scene.map.isWalkable(s.tile[0], s.tile[1])).toBe(false); // o assento fica no móvel
    }
  });

  it('senta no acesso: evento de estado para todos, movimento parado no centro do ACESSO (andável), snapshot com o assento', () => {
    const { h, mk, walk, snapshotOf } = harness();
    const seat = SEATS.find((s) => s.id.startsWith('sofa-lounge'))!;
    const ana = mk('ana');
    const bia = mk('bia');
    walk(ana, seat.access);
    bia.clear();
    ana.sit(seat.id);
    const ev = bia.last('seat')!;
    expect(ev).toMatchObject({ id: 'ana', seat: seat.id, t0: h.t, dir: seat.facing });
    expect(ev.m).toEqual({ k: 'i', p: [center(seat.access).x, center(seat.access).y], t0: h.t });
    expect(ana.last('seat')).toEqual(ev); // o autor recebe o mesmo evento (confirmação pelo eco)
    const snap = snapshotOf(bia);
    expect(snap.avatars.find((a) => a.id === 'ana')!.seat).toEqual({ id: seat.id, t0: ev.t0 });
    // levantar: em pé no acesso, sem deslocar
    bia.clear();
    ana.stand();
    expect(bia.last('seat')).toMatchObject({ id: 'ana', seat: null, m: { k: 'i', p: ev.m!.p } });
    expect(snapshotOf(bia).avatars.find((a) => a.id === 'ana')!.seat).toBeUndefined();
  });

  it('recusas: longe (too_far), assento inexistente (no_seat, suspeita), duplicata por q e estado idempotente', () => {
    const { h, room, mk, walk } = harness();
    const seat = SEATS[3];
    const ana = mk('ana');
    const bia = mk('bia');
    bia.clear();
    ana.sit(seat.id); // no spawn, longe do acesso
    expect(ana.last('error')).toMatchObject({ code: 'too_far', re: 'sit', q: 1 });
    ana.send({ t: 'sit', seat: 'nao-existe#0', q: ++ana.q });
    expect(ana.last('error')).toMatchObject({ code: 'no_seat', re: 'sit' });
    expect(room.conns.find((c) => c.att.id === 'ana')!.att.rejects.n).toBe(1);
    walk(ana, seat.access);
    const q = ana.sit(seat.id);
    expect(bia.of('seat')).toHaveLength(1);
    ana.send({ t: 'sit', seat: seat.id, q }); // reenvio (q repetida): só confirma
    ana.sit(seat.id); // mesmo assento de novo, q nova: só confirma
    expect(ana.of('ack').map((a) => a.q)).toEqual([q, q + 1]);
    expect(bia.of('seat')).toHaveLength(1); // nenhuma difusão a mais
    ana.stand();
    ana.stand(); // em pé: idempotente
    expect(bia.of('seat')).toHaveLength(2);
    void h;
  });

  it('exclusividade dos 23 assentos: ocupado recusa (seat_taken) e libera ao levantar; um assento por pessoa', () => {
    const { mk, walk, occupancy } = harness();
    const ana = mk('ana');
    const bia = mk('bia');
    let prev: Seat | null = null;
    for (const s of SEATS) {
      walk(ana, s.access);
      if (prev) expect(occupancy().has(prev.id)).toBe(false); // andar até outro assento levantou do anterior
      ana.sit(s.id);
      walk(bia, s.access);
      bia.sit(s.id);
      expect(bia.last('error')).toMatchObject({ code: 'seat_taken', re: 'sit', q: bia.q });
      expect(occupancy().get(s.id)).toEqual(['ana']);
      exclusive(occupancy());
      ana.stand();
      bia.sit(s.id);
      expect(occupancy().get(s.id)).toEqual(['bia']);
      bia.stand();
      prev = s;
    }
    exclusive(occupancy());
  });

  it('limite: sit/stand usam o bucket interact (2/s, rajada 4) e o excesso é recusado', () => {
    expect(LIMITS.interact).toEqual({ rate: 2, burst: 4 });
    const { mk } = harness();
    const ana = mk('ana');
    for (let i = 0; i < 5; i++) ana.stand();
    expect(ana.of('ack')).toHaveLength(4);
    expect(ana.last('error')).toMatchObject({ code: 'rate_limited', re: 'stand' });
  });

  it('sentar não é teletransporte: vai só ao centro do acesso (≤ SEAT_REACH) e cobra o crédito de correção', () => {
    const { h, room, mk, walk } = harness();
    const seat = SEATS.find((s) => s.id.startsWith('poltrona'))!;
    const ana = mk('ana');
    walk(ana, seat.access);
    // um passo de teclado para sair do centro, ainda ao alcance
    const a = center(seat.access);
    ana.send({ t: 'move.key', d: keyCode(1, 0), p: [a.x, a.y] });
    h.t += 100;
    ana.send({ t: 'move.key', d: KEY_NONE, p: [a.x + 0.32, a.y] });
    const before = room.conns[0].att;
    const p0 = { x: before.m!.p[0], y: before.m!.p[1] };
    expect(dist(p0, a)).toBeGreaterThan(0.1);
    expect(dist(p0, a)).toBeLessThanOrEqual(SEAT_REACH);
    const c0 = before.credit!.value;
    h.t += 1;
    ana.sit(seat.id);
    const after = room.conns[0].att;
    expect(after.m!.p).toEqual([a.x, a.y]);
    expect(after.credit!.value).toBeLessThan(c0); // o deslocamento até o centro saiu do crédito
  });
});

describe('P1.5a (revisão): sentar ao alcance respeita a ADR-0004 (crédito e rota livre)', () => {
  /** Ana parada a ~0,3 tile do centro do acesso (ao alcance), crédito ainda cheio. */
  function nearAccess() {
    const hz = harness();
    const seat = SEATS.find((s) => s.id.startsWith('poltrona'))!;
    const ana = hz.mk('ana');
    hz.walk(ana, seat.access);
    const a = center(seat.access);
    ana.send({ t: 'move.key', d: keyCode(1, 0), p: [a.x, a.y] });
    hz.h.t += 100;
    ana.send({ t: 'move.key', d: KEY_NONE, p: [a.x + 0.32, a.y] });
    const conn = hz.room.conns.find((c) => c.att.id === 'ana')!;
    return { ...hz, seat, ana, a, conn };
  }

  it('sem crédito para o deslocamento até o centro: recusa (too_far) e não move nem senta', () => {
    const { h, seat, ana, a, conn, occupancy } = nearAccess();
    const p0 = conn.att.m!.p;
    expect(dist({ x: p0[0], y: p0[1] }, a)).toBeGreaterThan(0.1);
    conn.att = { ...conn.att, credit: { value: 0, at: h.t } }; // crédito gasto em correções anteriores
    h.t += 1;
    ana.sit(seat.id);
    expect(ana.last('error')).toMatchObject({ code: 'too_far', re: 'sit', q: ana.q });
    expect(conn.att.m!.p).toEqual(p0); // nenhum deslocamento
    expect(conn.att.credit!.value).toBeGreaterThanOrEqual(0);
    expect(occupancy().has(seat.id)).toBe(false);
    // o crédito volta (0,32/s): o mesmo pedido passa depois e cobra só o que foi usado
    h.t += 2000;
    ana.sit(seat.id);
    expect(occupancy().get(seat.id)).toEqual(['ana']);
    expect(conn.att.m!.p).toEqual([a.x, a.y]);
  });

  it('o deslocamento até o centro nunca passa de colisão: posição avaliada fora da área livre é recusada', () => {
    const { h, seat, ana, a, conn, occupancy } = nearAccess();
    // estado sintético (anexo de outra versão, por exemplo): parado encostado DENTRO do móvel,
    // ao alcance do acesso; a rota até o centro não é livre, então não há sentar
    const toward = { x: seat.tile[0] + 0.5 - a.x, y: seat.tile[1] + 0.5 - a.y };
    const p = { x: a.x + toward.x * 0.45, y: a.y + toward.y * 0.45 };
    expect(dist(p, a)).toBeLessThanOrEqual(SEAT_REACH);
    conn.att = { ...conn.att, m: { k: 'i', p: [p.x, p.y], t0: h.t } };
    h.t += 1;
    ana.sit(seat.id);
    expect(ana.last('error')).toMatchObject({ code: 'too_far', re: 'sit' });
    expect(conn.att.m!.p).toEqual([p.x, p.y]);
    expect(occupancy().has(seat.id)).toBe(false);
  });
});

describe('P1.5a: CA-03 — dez clientes disputam o mesmo assento', () => {
  it('exatamente um senta; os nove outros recebem seat_taken; todos veem um único evento', () => {
    const { mk, walk, occupancy } = harness();
    const seat = SEATS.find((s) => s.id.startsWith('sofa-telao'))!;
    const cs = Array.from({ length: 10 }, (_, i) => mk(`p${i}`));
    const obs = mk('obs');
    for (const c of cs) walk(c, seat.access);
    obs.clear();
    for (const c of cs) c.clear();
    for (const c of cs) c.sit(seat.id); // mesma janela de tempo: a sala processa um por vez
    const winners = cs.filter((c) => c.of('seat').some((e) => e.id === c.id && e.seat === seat.id));
    expect(winners.map((w) => w.id)).toEqual(['p0']);
    const losers = cs.filter((c) => c.of('error').some((e) => e.code === 'seat_taken' && e.re === 'sit'));
    expect(losers).toHaveLength(9);
    expect(obs.of('seat')).toHaveLength(1);
    for (const c of cs) expect(c.of('seat')).toHaveLength(1); // todos veem o mesmo único evento
    exclusive(occupancy());
  });

  it('propriedade: 10 clientes e 300 ações aleatórias (andar, sentar, levantar, cair, voltar) nunca violam a exclusividade', () => {
    for (const seed of [1, 2, 3, 4]) {
      const r = rng(seed);
      const { h, room, mk, walk, occupancy } = harness();
      const targets = SEATS.slice(0, 3);
      const cs = Array.from({ length: 10 }, (_, i) => mk(`s${seed}p${i}`));
      const decided = new Map<string, number>();
      for (let step = 0; step < 300; step++) {
        const c = cs[Math.floor(r() * cs.length)];
        const seat = targets[Math.floor(r() * targets.length)];
        const x = r();
        if (x < 0.3) { c.send({ t: 'move.to', to: seat.access }); h.t += Math.floor(r() * 1500); }
        else if (x < 0.65) {
          if (c.c.closed) continue;
          const before = c.inbox.length;
          const q = c.sit(seat.id);
          // toda resposta a um sit é uma: o evento (para todos), ack, ou erro com a mesma q
          const got = c.inbox.slice(before);
          const answered = got.some((m) => (m.t === 'seat' && m.id === c.id) || (m.t === 'ack' && m.q === q) || (m.t === 'error' && m.q === q) || (m.t === 'error' && m.code === 'rate_limited'));
          expect(answered).toBe(true);
          decided.set(c.id, (decided.get(c.id) ?? 0) + 1);
        } else if (x < 0.8) c.stand();
        else if (x < 0.9) { c.send({ t: 'move.key', d: keyCode(r() < 0.5 ? 1 : -1, 0), p: c.c.att.m!.p }); h.t += 200; c.send({ t: 'move.key', d: KEY_NONE }); }
        else if (x < 0.95 && !c.c.closed) room.clientClose(c.c);
        else if (c.c.closed) { const i = cs.indexOf(c); cs[i] = mk(c.id, `${c.id}rexxxxxxxxxxxxxx`.slice(0, 16), true); }
        h.t += Math.floor(r() * 300);
        exclusive(occupancy());
      }
      void walk;
      expect([...decided.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(50);
    }
  });
});

describe('P1.5a: admissão antecipada (reserva) e cancelamento', () => {
  /** Ana a caminho do acesso; devolve o instante de chegada pelo relógio do servidor. */
  function walking(hs: ReturnType<typeof harness>, seat: Seat) {
    const ana = hs.mk('ana');
    ana.clear();
    ana.send({ t: 'move.to', to: seat.access });
    const mv = ana.last('move')!.m as Extract<MotionWire, { k: 'p' }>;
    const arrival = mv.t0 + (pathLength({ x: mv.p[0], y: mv.p[1] }, mv.path.map(([x, y]) => ({ x, y }))) / AVATAR_SPEED) * 1000;
    return { ana, arrival };
  }
  const seat = SEATS.find((s) => s.id.startsWith('banco-terraco'))!;

  it('pedido com o caminho em curso: reserva exclusiva até a chegada (sem `m`); longe demais = too_far', () => {
    const hs = harness();
    const bia = hs.mk('bia');
    hs.walk(bia, seat.access); // bia já está no acesso, esperando
    const { ana, arrival } = walking(hs, seat);
    expect(arrival - hs.h.t).toBeGreaterThan(SEAT_ARRIVE_MS);
    ana.sit(seat.id);
    expect(ana.last('error')).toMatchObject({ code: 'too_far' });
    hs.h.t = Math.floor(arrival) - 400;
    bia.clear();
    ana.sit(seat.id);
    const ev = bia.last('seat')!;
    expect(ev).toMatchObject({ id: 'ana', seat: seat.id, t0: Math.ceil(arrival) });
    expect(ev.m).toBeUndefined(); // o caminho segue: quem observa vê a caminhada terminar
    expect(hs.room.conns.find((c) => c.att.id === 'ana')!.att.m!.k).toBe('p');
    bia.sit(seat.id); // ao alcance, mas o assento está reservado
    expect(bia.last('error')).toMatchObject({ code: 'seat_taken' });
    // depois da chegada, sem nenhum evento novo, ela está sentada
    hs.h.t = Math.ceil(arrival) + 1000;
    expect(hs.snapshotOf(bia).avatars.find((a) => a.id === 'ana')!.seat).toEqual({ id: seat.id, t0: Math.ceil(arrival) });
  });

  it('movimento válido antes da chegada cancela a reserva e libera o assento para outra pessoa', () => {
    const hs = harness();
    const bia = hs.mk('bia');
    hs.walk(bia, seat.access);
    const { ana, arrival } = walking(hs, seat);
    hs.h.t = Math.floor(arrival) - 400;
    ana.sit(seat.id);
    hs.h.t += 150;
    bia.clear();
    const p = hs.room.conns.find((c) => c.att.id === 'ana')!.att;
    ana.send({ t: 'move.key', d: keyCode(0, 1), p: p.m!.p }); // desvia (posição declarada = a avaliada aproximada)
    expect(bia.last('move')).toMatchObject({ id: 'ana' });
    expect(hs.occupancy().has(seat.id)).toBe(false);
    bia.sit(seat.id);
    expect(hs.occupancy().get(seat.id)).toEqual(['bia']);
  });

  it('levantar durante a reserva desiste dela (evento sem `m`; o caminho continua)', () => {
    const hs = harness();
    const obs = hs.mk('obs');
    const { ana, arrival } = walking(hs, seat);
    hs.h.t = Math.floor(arrival) - 300;
    ana.sit(seat.id);
    obs.clear();
    ana.stand();
    expect(obs.last('seat')).toMatchObject({ id: 'ana', seat: null });
    expect(obs.last('seat')!.m).toBeUndefined();
    expect(hs.room.conns.find((c) => c.att.id === 'ana')!.att.m!.k).toBe('p');
    expect(hs.occupancy().size).toBe(0);
  });

  it('cair com a reserva em curso libera o assento', () => {
    const hs = harness();
    const { ana, arrival } = walking(hs, seat);
    hs.h.t = Math.floor(arrival) - 300;
    ana.sit(seat.id);
    expect(hs.occupancy().size).toBe(1);
    hs.room.clientClose(ana.c);
    expect(hs.occupancy().size).toBe(0);
  });
});

describe('P1.5a: levantar implícito só após movimento válido', () => {
  function seated() {
    const hs = harness();
    const seat = SEATS.find((s) => s.id.startsWith('puff-mesas'))!;
    const ana = hs.mk('ana');
    const obs = hs.mk('obs');
    hs.walk(ana, seat.access);
    ana.sit(seat.id);
    obs.clear();
    const a = center(seat.access);
    return { ...hs, seat, ana, obs, a };
  }

  it('parar, clique no próprio acesso, mensagens malformadas e excesso de taxa NÃO levantam', () => {
    const { h, ana, obs, occupancy, seat, a } = seated();
    ana.send({ t: 'move.key', d: KEY_NONE, p: [a.x, a.y] });
    ana.send({ t: 'move.to', to: seat.access });
    ana.send({ t: 'move.key', d: 99, p: [a.x, a.y] });
    ana.send({ t: 'move.to', to: [1001, 0] }); // fora da faixa do protocolo
    expect(obs.of('move')).toHaveLength(0);
    expect(occupancy().get(seat.id)).toEqual(['ana']);
    // esgota o bucket de movimento com paradas: as recusadas por taxa também não levantam
    for (let i = 0; i < 10; i++) ana.send({ t: 'move.key', d: KEY_NONE, p: [a.x, a.y] });
    ana.send({ t: 'move.key', d: keyCode(1, 0), p: [a.x, a.y] });
    expect(ana.of('error').some((e) => e.code === 'rate_limited' && e.re === 'move.key')).toBe(true);
    expect(occupancy().get(seat.id)).toEqual(['ana']);
    expect(obs.of('move')).toHaveLength(0);
    void h;
  });

  it('movimento válido levanta: o `move` difundido parte do acesso e o assento fica livre', () => {
    const { ana, obs, occupancy, seat, a } = seated();
    ana.send({ t: 'move.key', d: keyCode(1, 0), p: [a.x, a.y] });
    const mv = obs.last('move')!;
    expect(mv).toMatchObject({ id: 'ana', m: { k: 'k', p: [a.x, a.y] } });
    expect(occupancy().has(seat.id)).toBe(false);
  });

  it('clique para longe levanta (caminho a partir do acesso)', () => {
    const { ana, obs, occupancy, seat, a } = seated();
    ana.send({ t: 'move.to', to: scene.spawn().tile });
    expect(obs.last('move')).toMatchObject({ id: 'ana', m: { k: 'p', p: [a.x, a.y] } });
    expect(occupancy().has(seat.id)).toBe(false);
  });
});

describe('P1.5a: desconexão, reconexão, substituição, hibernação e deploy', () => {
  function seatedAna() {
    const hs = harness();
    const seat = SEATS.find((s) => s.id.startsWith('poltrona'))!;
    const ana = hs.mk('ana');
    const obs = hs.mk('obs');
    hs.walk(ana, seat.access);
    ana.sit(seat.id);
    return { ...hs, seat, ana, obs };
  }

  it('desconexão libera o assento; a retomada volta EM PÉ ao acesso (andável), nunca dentro do móvel', () => {
    const { h, room, mk, seat, ana, obs, occupancy } = seatedAna();
    obs.clear();
    room.clientClose(ana.c);
    expect(obs.last('leave')).toMatchObject({ id: 'ana' });
    expect(occupancy().size).toBe(0);
    h.t += 2000;
    const back = mk('ana', 'anaxxxxxxxxxxxxx', true);
    const me = back.last('welcome')!.avatars.find((a) => a.id === 'ana')!;
    expect(me.seat).toBeUndefined();
    expect(me.m.p).toEqual([center(seat.access).x, center(seat.access).y]);
    expect(obs.last('join')!.avatar.seat).toBeUndefined();
  });

  it('substituição (4002, outra aba): a conexão nova entra em pé e o assento fica livre para os outros', () => {
    const { mk, walk, seat, ana, obs, occupancy } = seatedAna();
    obs.clear();
    const tab2 = mk('ana', 'anatab2xxxxxxxxx');
    expect(ana.closes).toContain(CLOSE.replaced);
    expect(tab2.last('welcome')!.avatars.find((a) => a.id === 'ana')!.seat).toBeUndefined();
    expect(obs.last('join')!.avatar).toMatchObject({ id: 'ana' });
    expect(obs.last('join')!.avatar.seat).toBeUndefined();
    expect(occupancy().size).toBe(0);
    walk(obs, seat.access);
    obs.sit(seat.id);
    expect(occupancy().get(seat.id)).toEqual(['obs']);
  });

  it('hibernação: o assento sobrevive no anexo (nova época, snapshot com assento) e continua exclusivo', () => {
    const { room, walk, seat, obs, occupancy, snapshotOf } = seatedAna();
    const ep0 = obs.last('welcome')!.ep;
    room.hibernate();
    const snap = snapshotOf(obs);
    expect(snap.ep).not.toBe(ep0);
    expect(snap.avatars.find((a) => a.id === 'ana')!.seat?.id).toBe(seat.id);
    walk(obs, seat.access);
    obs.sit(seat.id);
    expect(obs.last('error')).toMatchObject({ code: 'seat_taken' });
    expect(occupancy().get(seat.id)).toEqual(['ana']);
  });

  it('deploy sem hook: as conexões caem e ninguém volta sentado', () => {
    const { h, room, mk, occupancy } = seatedAna();
    room.deploy();
    h.t += 1000;
    const back = mk('ana', 'anaxxxxxxxxxxxxx', true);
    expect(back.last('welcome')!.avatars.find((a) => a.id === 'ana')!.seat).toBeUndefined();
    expect(occupancy().size).toBe(0);
  });

  it('o anexo com assento continua pequeno', () => {
    const { room } = seatedAna();
    expect(room.maxAttachment).toBeLessThan(16 * 1024);
  });
});

describe('P1.5a: cliente — sessão, remotos no tempo certo, World', () => {
  const seat = SEATS.find((s) => s.id.startsWith('sofa-lounge'))!;
  const access = center(seat.access);

  /** Duas sessões reais pela simulação de rede; bia anda e pede o assento ao chegar (como a RoomUI). */
  function scenario(latency: number) {
    const sim = new Sim(5);
    const link = { base: latency, jitter: latency / 5 };
    const ana = new SimClient(sim, 'ana', link, 1);
    const bia = new SimClient(sim, 'bia', link, 2);
    ana.connect();
    bia.connect();
    const view: Array<{ t: number; seat: string | null; p: { x: number; y: number }; moving: boolean }> = [];
    let asked = false;
    let clicked = false;
    for (let t = 0; t <= 14_000; t += 16) {
      sim.run(t);
      ana.frame();
      bia.frame();
      const me = bia.session.self;
      if (t > 1500 && me && !clicked) clicked = bia.session.click({ x: seat.access[0], y: seat.access[1] });
      if (clicked && !asked && me) {
        const ev = me.predictor.eval(t);
        if (!ev.moving && dist(ev.p, access) < 1e-6) { asked = bia.session.sit(seat.id); }
      }
      const peer = ana.session.peers.get('bia');
      if (peer) {
        const rt = ana.session.renderT();
        view.push({ t, seat: peer.remote.seatAt(rt)?.id ?? null, p: peer.remote.pos(rt), moving: peer.remote.moving(rt) });
      }
    }
    return { sim, ana, bia, view };
  }

  for (const latency of [40, 150, 250]) {
    it(`observador vê a caminhada terminar no acesso antes de o avatar sentar (latência ${latency} ms)`, () => {
      const { bia, view } = scenario(latency);
      expect(bia.session.selfSeat?.id).toBe(seat.id);
      expect(bia.session.seatStats).toMatchObject({ requested: 1, seated: 1, failed: 0 });
      const first = view.findIndex((v) => v.seat === seat.id);
      expect(first).toBeGreaterThan(0);
      const before = view[first - 1];
      expect(before.moving).toBe(false);
      expect(dist(before.p, access)).toBeLessThan(0.05);
      // nunca desenhado sentado enquanto ainda andava
      for (const v of view) if (v.seat) expect(v.moving).toBe(false);
      expect(view.at(-1)!.seat).toBe(seat.id);
    });
  }

  it('com 250 ms o pedido chega com o caminho ainda em curso no servidor: reserva', () => {
    const { sim } = scenario(250);
    const att = sim.room.conns.find((c) => c.att.id === 'bia')!.att;
    expect(att.seat?.id).toBe(seat.id);
    expect(att.m!.k).toBe('p'); // a reserva não reescreveu o movimento
  });

  it('andar logo depois de pedir: o eco do pedido é ignorado e ninguém fica sentado (sala e tela)', () => {
    const sim = new Sim(7);
    const link = { base: 120, jitter: 10 };
    const bia = new SimClient(sim, 'bia', link, 3);
    const ana = new SimClient(sim, 'ana', link, 4);
    bia.connect();
    ana.connect();
    let t = 0;
    const step = (until: number, fn?: () => void) => { for (; t <= until; t += 16) { sim.run(t); bia.frame(); ana.frame(); } fn?.(); };
    step(1500, () => bia.session.click({ x: seat.access[0], y: seat.access[1] }));
    step(12_000, () => { bia.session.sit(seat.id); bia.session.key(keyCode(0, 1)); });
    step(12_300, () => bia.session.key(KEY_NONE));
    step(15_000);
    expect(bia.session.selfSeat).toBeNull();
    expect(bia.session.pendingSit).toBeNull();
    expect(bia.session.seatStats.ignored).toBe(1);
    expect(sim.room.conns.find((c) => c.att.id === 'bia')!.att.seat).toBeUndefined();
    const peer = ana.session.peers.get('bia')!;
    expect(peer.remote.seatAt(ana.session.renderT())).toBeNull();
  });

  it('sentado, clique no próprio acesso não sai (nem desalinha a predição); a sala responde `seated` a quem enviar assim mesmo', () => {
    const { sim, bia } = scenario(40);
    const sent: string[] = [];
    const orig = sim.room.message.bind(sim.room);
    sim.room.message = (c, text) => { sent.push(text); orig(c, text); };
    expect(bia.session.click({ x: seat.access[0], y: seat.access[1] })).toBe(true);
    let t = 14_016;
    for (; t < 15_000; t += 16) { sim.run(t); bia.frame(); }
    expect(sent.filter((x) => x.includes('move.'))).toEqual([]);
    expect(bia.session.selfSeat?.id).toBe(seat.id);
    expect(bia.session.self!.predictor.pendingCount).toBe(0);
    // cliente adulterado: a sala não levanta e responde ao autor
    const raw = harness();
    const ana = raw.mk('ana');
    raw.walk(ana, seat.access);
    ana.sit(seat.id);
    ana.send({ t: 'move.to', to: seat.access });
    expect(ana.last('error')).toMatchObject({ code: 'seated', re: 'move.to' });
    expect(raw.occupancy().get(seat.id)).toEqual(['ana']);
  });

  it('o pedido de assento espera o `move.to` que aguarda ficha: a sala recebe o movimento antes do sit', () => {
    const sim = new Sim(9);
    const bia = new SimClient(sim, 'bia', { base: 30, jitter: 2 }, 7);
    bia.connect();
    const sent: string[] = [];
    const orig = sim.room.message.bind(sim.room);
    sim.room.message = (c, text) => { sent.push(JSON.parse(text).t); orig(c, text); };
    let t = 0;
    for (; t <= 1500; t += 16) { sim.run(t); bia.frame(); }
    // esgota as fichas de movimento com cliques seguidos; o último (até o acesso) fica no registro
    const sp = scene.spawn().tile;
    for (let i = 0; i < 6; i++) bia.session.click({ x: sp[0] + (i % 2), y: sp[1] });
    bia.session.click({ x: seat.access[0], y: seat.access[1] });
    expect(bia.session.unsent.length).toBeGreaterThan(0);
    bia.session.sit(seat.id);
    expect(bia.session.pendingSit?.q).toBe(0); // ainda não saiu
    for (; t <= 14_000; t += 16) { sim.run(t); bia.frame(); }
    const lastMove = sent.lastIndexOf('move.to');
    const sit = sent.indexOf('sit');
    expect(sit).toBeGreaterThan(lastMove);
  });

  it('recusa chega como seat_status failed (assento ocupado)', () => {
    const sim = new Sim(8);
    const link = { base: 30, jitter: 5 };
    const a = new SimClient(sim, 'ana', link, 5);
    const b = new SimClient(sim, 'bia', link, 6);
    a.connect();
    b.connect();
    const events: string[] = [];
    b.session.onEvent = (e) => { if (e.kind === 'seat_status') events.push(`${e.state}:${e.code ?? ''}`); };
    let t = 0;
    const step = (until: number, fn?: () => void) => { for (; t <= until; t += 16) { sim.run(t); a.frame(); b.frame(); } fn?.(); };
    step(1500, () => { a.session.click({ x: seat.access[0], y: seat.access[1] }); b.session.click({ x: seat.access[0], y: seat.access[1] }); });
    step(12_000, () => a.session.sit(seat.id));
    step(12_500, () => b.session.sit(seat.id));
    step(13_000);
    expect(a.session.selfSeat?.id).toBe(seat.id);
    expect(events).toEqual(['sitting:', 'failed:seat_taken']);
    expect(b.session.selfSeat).toBeNull();
  });

  it('WorldSync: o remoto sentado é desenhado no centro do assento, virado para o assento, sem animar caminhada', () => {
    const { ana } = scenario(40);
    const world = new World(scene.map);
    const sync = new WorldSync(world, ana.session, undefined, (id) => seatPose(scene, id));
    sync.update();
    const av = world.get('net:bia');
    expect(av.seat?.id).toBe(seat.id);
    expect(av.pos).toEqual(center(seat.tile));
    expect(av.dir).toBe(seat.facing);
    expect(av.external).toEqual({ moving: false });
  });

  it('World offline: sentar para no assento; andar (teclado ou clique com caminho) levanta no acesso', () => {
    const world = new World(scene.map);
    const s = scene.spawn();
    world.spawnAvatar('me', { x: s.tile[0], y: s.tile[1] }, defaultLook());
    const pose = seatPose(scene, seat.id)!;
    world.setSeat('me', pose);
    world.update(0.5);
    expect(world.get('me').pos).toEqual(pose.at);
    world.setIntent('me', { x: 0, y: 0 }); // parar não levanta
    expect(world.get('me').seat?.id).toBe(seat.id);
    world.setIntent('me', { x: 1, y: 0 });
    expect(world.get('me').seat).toBeUndefined();
    expect(world.get('me').pos).toEqual(pose.access);
    world.setSeat('me', pose);
    expect(world.moveTo('me', { x: s.tile[0], y: s.tile[1] })).not.toBeNull(); // clique com caminho levanta
    expect(world.get('me').seat).toBeUndefined();
  });

  it('profundidade (pose provisória): ordenado pelo lado do ACESSO — atrás do móvel quando o acesso fica no fundo (o encosto cobre quem senta de costas), na frente quando fica do lado da câmera', () => {
    let behind = 0;
    for (const s of SEATS) {
      const world = new World(scene.map);
      const sp = scene.spawn();
      world.spawnAvatar('me', { x: sp.tile[0], y: sp.tile[1] }, defaultLook());
      world.setSeat('me', seatPose(scene, s.id)!);
      const order = world.depthOrder();
      const me = order.indexOf('me');
      const f = order.indexOf(s.furniture);
      expect(f, s.id).toBeGreaterThanOrEqual(0);
      const front = s.access[0] + s.access[1] > s.tile[0] + s.tile[1];
      expect({ seat: s.id, front: me > f }).toEqual({ seat: s.id, front });
      // sofás, pufes e poltronas de costas para a câmera: atrás (o encosto cobre o corpo)
      if (/^(sofa|puff|poltrona)/.test(s.id) && (s.facing === 'NE' || s.facing === 'NW')) { expect(me < f, s.id).toBe(true); behind++; }
    }
    expect(behind).toBe(6);
  });

  it('o protocolo v3 recusa o hello v2 também pela sessão real (cliente antigo vê "desatualizado")', () => {
    const { room, mk } = harness();
    void mk;
    const inbox: ServerMsg[] = [];
    const c = room.connect('velho', (text) => inbox.push(JSON.parse(text) as ServerMsg));
    room.message(c, encode({ t: 'hello', proto: 2, build: 'x', catalog: CONTENT_HASH, cs: 'velhoxxxxxxxxxxx' }));
    expect(c.closed?.code).toBe(CLOSE.proto_unsupported);
    expect(inbox.some((m) => m.t === 'welcome')).toBe(false);
  });
});

describe('P1.5a (revisão): o assento do próprio jogador converge para o da sala', () => {
  const seat = SEATS.find((s) => s.id.startsWith('sofa-lounge'))!;
  const access = center(seat.access);

  /**
   * Bia parada no acesso (em pé) e Ana observando; `drain(pred, bucket)` zera, na SALA, o balde
   * `bucket` de bia logo antes de processar a próxima mensagem dela que satisfaça `pred` (recusa
   * por limite de taxa no ponto exato da sequência).
   */
  function atAccess(seed = 11) {
    const sim = new Sim(seed);
    const link = { base: 40, jitter: 4 };
    const bia = new SimClient(sim, 'bia', link, seed);
    const ana = new SimClient(sim, 'ana', link, seed + 1);
    bia.connect();
    ana.connect();
    let t = 0;
    const step = (until: number, fn?: () => void) => { for (; t <= until; t += 16) { sim.run(t); bia.frame(); ana.frame(); } fn?.(); };
    const traps: Array<{ pred: (m: { t: string; d?: number }) => boolean; bucket: string }> = [];
    const orig = sim.room.message.bind(sim.room);
    sim.room.message = (c, text) => {
      const m = JSON.parse(text) as { t: string; d?: number };
      const i = c.att.id === 'bia' ? traps.findIndex((x) => x.pred(m)) : -1;
      if (i >= 0) { c.att = { ...c.att, buckets: { ...c.att.buckets, [traps[i].bucket]: { tokens: 0, at: sim.t } } }; traps.splice(i, 1); }
      orig(c, text);
    };
    const drain = (pred: (m: { t: string; d?: number }) => boolean, bucket: string) => traps.push({ pred, bucket });
    let clicked = false;
    while (!clicked) step(t + 100, () => { clicked = bia.session.click({ x: seat.access[0], y: seat.access[1] }); });
    step(12_000);
    expect(dist(bia.session.self!.predictor.eval(t).p, access)).toBeLessThan(1e-6);
    const att = () => sim.room.conns.find((c) => c.att.id === 'bia' && !c.closed)!.att;
    /** Tela de bia × sala × o que Ana vê: o mesmo assento (ou nenhum) e a mesma posição. */
    const agree = () => {
      const s = att();
      const me = bia.session.self!.predictor.eval(sim.t).p;
      const srv = evaluateWire(s.m!, sim.t);
      const peer = ana.session.peers.get('bia')!;
      return {
        screen: bia.session.selfSeat?.id ?? null, room: s.seat?.id ?? null, observer: peer.remote.seatAt(ana.session.renderT())?.id ?? null,
        pending: bia.session.pendingSit, near: dist(me, srv) < 0.05,
      };
    };
    return { sim, bia, ana, step, drain, att, agree };
  }
  const evaluateWire = (w: MotionWire, t: number) => evaluate(scene.map, motionFromWire(w), t).p;
  const isMove = (m: { t: string; d?: number }) => m.t === 'move.key' && m.d !== KEY_NONE;

  it('sentado, o movimento recusado pela sala (limite) não deixa a tela em pé com o assento ocupado na sala', () => {
    const { bia, step, drain, att, agree } = atAccess();
    step(12_100, () => bia.session.sit(seat.id));
    step(13_000);
    expect(att().seat?.id).toBe(seat.id);
    drain(isMove, 'move');
    // anda e solta logo: as duas mensagens chegam à sala sem ficha; o reenvio do estado atual
    // (parado) não desloca, e a sala responde `seated`
    step(13_100, () => bia.session.key(keyCode(1, 0)));
    step(13_132, () => bia.session.key(KEY_NONE));
    step(16_000);
    expect(att().seat?.id).toBe(seat.id); // a sala nunca levantou (o movimento foi recusado)
    expect(agree()).toEqual({ screen: seat.id, room: seat.id, observer: seat.id, pending: null, near: true });
  });

  it('pedido em voo cancelado por movimento que a sala recusa: a tela adota o assento concedido', () => {
    const { bia, step, drain, att, agree } = atAccess(12);
    drain(isMove, 'move');
    step(12_100, () => { bia.session.sit(seat.id); bia.session.key(keyCode(1, 0)); });
    step(12_132, () => bia.session.key(KEY_NONE));
    step(16_000);
    expect(att().seat?.id).toBe(seat.id); // concedido, e o movimento seguinte recusado
    expect(bia.session.seatStats.ignored).toBe(1);
    expect(agree()).toEqual({ screen: seat.id, room: seat.id, observer: seat.id, pending: null, near: true });
  });

  it('levantar recusado (limite) depois de um pedido em voo: a tela adota o assento concedido', () => {
    const { bia, step, drain, att, agree } = atAccess(13);
    drain((m) => m.t === 'stand', 'interact');
    step(12_100, () => { bia.session.sit(seat.id); bia.session.stand(); });
    step(14_000);
    expect(att().seat?.id).toBe(seat.id);
    expect(agree()).toEqual({ screen: seat.id, room: seat.id, observer: seat.id, pending: null, near: true });
    // e o levantar seguinte funciona
    step(14_100, () => bia.session.stand());
    step(15_000);
    expect(agree()).toMatchObject({ screen: null, room: null, observer: null, pending: null });
  });

  it('eco do assento perdido (lacuna de sequência, simulada): o snapshot da ressincronização resolve o pedido em voo', () => {
    const { sim, bia, ana, step, att, agree } = atAccess(14);
    const orig = bia.session.onText.bind(bia.session);
    let dropped = 0;
    bia.session.onText = (text) => { if (!dropped && text.includes('"t":"seat"')) { dropped++; return; } orig(text); };
    step(12_100, () => bia.session.sit(seat.id));
    step(12_600, () => ana.session.key(keyCode(0, 1))); // o próximo evento de estado revela a lacuna
    step(12_800, () => ana.session.key(KEY_NONE));
    step(16_000);
    expect(dropped).toBe(1);
    expect(att().seat?.id).toBe(seat.id);
    expect(bia.session.seq.stats.gaps).toBeGreaterThan(0);
    expect(agree()).toEqual({ screen: seat.id, room: seat.id, observer: seat.id, pending: null, near: true });
    expect(bia.session.seatStats).toMatchObject({ requested: 1, seated: 1, failed: 0 });
    void sim;
  });

  it('`ack` de um pedido (a sala já tinha a pessoa nesse assento) resolve o pedido em voo', () => {
    const { bia, step, att } = atAccess(15);
    step(12_100, () => bia.session.sit(seat.id));
    step(13_000);
    // tela divergente (simulada): em pé, sem pedido — pedir de novo recebe `ack` da sala
    bia.session.selfSeat = null;
    expect(bia.session.sit(seat.id)).toBe(true);
    step(14_000);
    expect(att().seat?.id).toBe(seat.id);
    expect(bia.session.pendingSit).toBeNull();
    expect((bia.session.selfSeat as { id: string } | null)?.id).toBe(seat.id);
  });

  it('propriedade: 3 sessões, 400 ações (andar, sentar, levantar) com recusas injetadas da sala; no repouso tela, sala e observador concordam', () => {
    // inclui as sementes que acharam o eco com ação em voo (29) e o `ack` sem alinhar a predição (54)
    let adopted = 0;
    for (const seed of [1, 7, 13, 29, 54, 77]) {
      const r = rng(seed * 97);
      const sim = new Sim(seed);
      const cs = [0, 1, 2].map((i) => new SimClient(sim, `p${i}`, { base: 30 + 60 * i, jitter: 10 }, seed * 10 + i));
      cs.forEach((c) => c.connect());
      let trap: { id: string; bucket: string } | null = null;
      const orig = sim.room.message.bind(sim.room);
      sim.room.message = (c, text) => {
        if (trap && c.att.id === trap.id) { c.att = { ...c.att, buckets: { ...c.att.buckets, [trap.bucket]: { tokens: 0, at: sim.t } } }; trap = null; }
        orig(c, text);
      };
      let t = 0;
      const run = (until: number) => { for (; t <= until; t += 16) { sim.run(t); cs.forEach((c) => c.frame()); } };
      run(1500);
      const seats = SEATS.filter((s) => s.id.startsWith('sofa-telao') || s.id.startsWith('puff-telao')).slice(0, 3);
      for (let k = 0; k < 400; k++) {
        const c = cs[Math.floor(r() * 3)];
        const s = seats[Math.floor(r() * 3)];
        const x = r();
        if (x < 0.25) c.session.click({ x: s.access[0], y: s.access[1] });
        else if (x < 0.45) c.session.sit(s.id);
        else if (x < 0.55) c.session.stand();
        else if (x < 0.7) c.session.key(keyCode(Math.floor(r() * 3) - 1, Math.floor(r() * 3) - 1));
        else if (x < 0.8) c.session.key(KEY_NONE);
        else if (x < 0.88) {
          // a próxima mensagem dela chega à sala sem ficha (movimento ou interação)
          const move = r() < 0.6;
          trap = { id: c.id, bucket: move ? 'move' : 'interact' };
          if (r() < 0.5) c.session.sit(s.id);
          if (move) { c.session.key(keyCode(1, 0)); run(t + 32); c.session.key(KEY_NONE); } else c.session.stand();
        }
        run(t + Math.floor(r() * 600));
      }
      cs.forEach((c) => c.session.key(KEY_NONE));
      run(t + 8000);
      for (const c of cs) {
        const att = sim.room.conns.find((o) => o.att.id === c.id && !o.closed)!.att;
        const me = c.session.self!.predictor.eval(sim.t).p;
        const srv = evaluate(scene.map, motionFromWire(att.m!), sim.t).p;
        const obs = cs.find((o) => o !== c)!;
        adopted += c.session.seatStats.adopted;
        expect({ seed, id: c.id, screen: c.session.selfSeat?.id ?? null, pending: c.session.pendingSit, near: dist(me, srv) < 0.05, observer: obs.session.peers.get(c.id)!.remote.seatAt(obs.session.renderT())?.id ?? null })
          .toEqual({ seed, id: c.id, screen: att.seat?.id ?? null, pending: null, near: true, observer: att.seat?.id ?? null });
        expect(c.closes).toEqual([]);
      }
      const occ = new Map<string, string[]>();
      for (const o of sim.room.conns) if (!o.closed && o.att.hello && !o.att.replaced && o.att.seat) occ.set(o.att.seat.id, [...(occ.get(o.att.seat.id) ?? []), o.att.id]);
      exclusive(occ);
    }
    expect(adopted).toBeGreaterThan(0); // o oráculo exercitou a reconciliação, não só o caminho feliz
  });
});
