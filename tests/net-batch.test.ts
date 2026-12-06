// Revisão da movimentação multiplayer (pós-PR #8): resposta local imediata + agrupamento de
// comandos com reaplicação no servidor (protocolo v2), clique sem recuo ao centro, observadores
// que reproduzem os trechos agrupados. RoomCore + NetSession reais. Resultado LOCAL (simulação).
import { describe, expect, it } from 'vitest';
import { feelRun } from '../tools/net/feel';
import { Sim, SimClient } from '../tools/net/sim';
import { WASD } from '../tools/net/input-sim';
import { collides } from '../src/core/collision';
import { tileCenter, type Vec2 } from '../src/core/iso';
import { CREDIT_MAX, evaluate, KEY_NONE, keyCode, planPath, segmentClear, type Motion } from '../src/core/motion';
import { AVATAR_RADIUS } from '../src/core/world';
import { TileMap } from '../src/core/map';
import { CONTENT_HASH } from '../src/net/content';
import {
  CLOSE, encode, MAX_BATCH, MAX_REPLAY_MS, motionFromWire, parseClient, parseServer, PROTO, type ServerMsg,
} from '../src/net/protocol';
import { RemoteAvatar } from '../src/net/remote';
import { MemoryRoom } from '../server/src/room/memory';
import { scene } from '../server/src/room/factory';
import { LIMITS } from '../server/src/room/core';

const RIGHT = keyCode(1, 0);

/** Sala real com relógio controlado e um cliente "cru" (mensagens escritas à mão). */
function rawRoom() {
  let t = 1000;
  const room = new MemoryRoom(() => t, { probes: true, seed: 3 });
  const inbox: ServerMsg[] = [];
  let closed: number | null = null;
  const c = room.connect('mallory', (text) => inbox.push(JSON.parse(text) as ServerMsg), (code) => { closed = code; });
  room.message(c, encode({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs: 'malloryxxxxxxxxx' }));
  const motion = (): Motion => motionFromWire(c.att.m!);
  const pos = (at = t): Vec2 => evaluate(scene.map, motion(), at).p;
  return {
    room, c, inbox, motion, pos,
    get closed() { return closed; },
    get t() { return t; },
    set t(v: number) { t = v; },
    send: (m: object) => room.message(c, JSON.stringify(m)),
  };
}

describe('protocolo v2: agrupamento validado', () => {
  const ok = (m: object) => parseClient(JSON.stringify(m)).ok;
  it('aceita um lote bem formado; recusa janela, tamanho, ordem, tipos e campos fora do contrato', () => {
    const base = { t: 'move.key', d: 4, p: [1.5, 8.5] };
    expect(ok({ ...base, a: 20, h: [[300, 1.5, 8.5, RIGHT], [100, 1.6, 8.5, 2, 3]] })).toBe(true);
    expect(ok({ ...base, a: MAX_REPLAY_MS + 1 })).toBe(false); // além da janela
    expect(ok({ ...base, h: Array.from({ length: MAX_BATCH }, () => [10, 1.5, 8.5, 4]) })).toBe(false); // > MAX_BATCH − 1
    expect(ok({ ...base, h: [[100, 1.5, 8.5, 4], [200, 1.5, 8.5, 4]] })).toBe(false); // instantes crescentes
    expect(ok({ ...base, a: 150, h: [[100, 1.5, 8.5, 4]] })).toBe(false); // anterior mais nova que a principal
    expect(ok({ ...base, h: [[10.5, 1.5, 8.5, 4]] })).toBe(false); // ms não inteiro
    expect(ok({ ...base, h: [[10, 1.5, 8.5, 9]] })).toBe(false); // código de tecla inválido
    expect(ok({ ...base, h: [[10, 1.5, 8.5]] })).toBe(false); // entrada incompleta
    expect(ok({ ...base, h: [] })).toBe(false); // lote vazio não existe
    expect(ok({ t: 'move.to', to: [3, 3], p: [1.5, 8.5], a: 5, h: [[10, 1.5, 8.5, 4]] })).toBe(true);
  });

  it('cliente v1 é recusado com proto_unsupported (prediria cliques com o caminho antigo)', () => {
    const room = new MemoryRoom(() => 0, {});
    let code: number | null = null;
    const c = room.connect('old', () => {}, (k) => { code = k; });
    room.message(c, encode({ t: 'hello', proto: 1, build: 'x', catalog: CONTENT_HASH, cs: 'oldxxxxxxxxxxxxx' }));
    expect(code).toBe(CLOSE.proto_unsupported);
  });
});

describe('servidor: reaplicação das entradas agrupadas', () => {
  it('honesto: as entradas são reaplicadas nos seus instantes e o resultado é o da predição', () => {
    const r = rawRoom();
    const p0 = r.pos();
    // o cliente andou para a direita de T−300 a T−100 e parou; enviou em T
    const walk: Motion = { kind: 'key', p: p0, t0: 0, d: RIGHT };
    const stop = evaluate(scene.map, walk, 200).p;
    r.t = 2000;
    r.send({ t: 'move.key', d: KEY_NONE, p: [stop.x, stop.y], a: 100, h: [[300, p0.x, p0.y, RIGHT]] });
    expect(r.motion()).toMatchObject({ kind: 'idle', t0: 1900 });
    expect(r.pos()).toEqual({ x: Math.round(stop.x * 1000) / 1000, y: Math.round(stop.y * 1000) / 1000 });
    expect(r.inbox.some((m) => m.t === 'move.reject')).toBe(false);
    // difundido: o estado final, começando 100 ms antes da chegada (a = só para a latência dos observadores)
    const mv = r.inbox.filter((m) => m.t === 'move').at(-1) as Extract<ServerMsg, { t: 'move' }>;
    expect(mv.m).toMatchObject({ k: 'i', a: 100 });
  });

  it('não reescreve o que já foi confirmado: "comecei a andar há 600 ms" não ganha tempo de caminhada', () => {
    const r = rawRoom();
    const p0 = r.pos();
    r.t = 5000;
    r.send({ t: 'move.key', d: KEY_NONE, p: [p0.x, p0.y] }); // confirmado em 5000: parado em p0
    r.t = 5050;
    // a direção com mais espaço livre, para o ganho ser visível
    const dirs = [keyCode(1, 0), keyCode(-1, 0), keyCode(0, 1), keyCode(0, -1)];
    const far = (d: number) => evaluate(scene.map, { kind: 'key', p: p0, t0: 0, d }, MAX_REPLAY_MS).p;
    const d = dirs.reduce((x, y) => (Math.hypot(far(y).x - p0.x, far(y).y - p0.y) > Math.hypot(far(x).x - p0.x, far(x).y - p0.y) ? y : x));
    const q = far(d);
    r.send({ t: 'move.key', d: KEY_NONE, p: [q.x, q.y], h: [[MAX_REPLAY_MS, p0.x, p0.y, d]] });
    const p = r.pos();
    // limitada a ≥ 5000, a caminhada declarada só teve 50 ms; o resto é correção (crédito ≤ 0,75)
    const bound = 0.05 * 3.2 + CREDIT_MAX + 1e-3;
    expect(Math.hypot(q.x - p0.x, q.y - p0.y)).toBeGreaterThan(bound + 0.3); // o teste discrimina
    expect(Math.hypot(p.x - p0.x, p.y - p0.y)).toBeLessThanOrEqual(bound);
    expect(r.motion().t0).toBeGreaterThanOrEqual(5000);
  });

  it('não ultrapassa a velocidade: âncoras falsas num lote consomem o mesmo crédito de sempre', () => {
    const r = rawRoom();
    const p0 = r.pos();
    r.t = 60_000; // crédito cheio
    // 7 entradas no mesmo instante, cada uma declarando +0,6 tile (nenhuma é "salto", todas cortadas pelo crédito)
    const h = Array.from({ length: 7 }, (_, i) => [0, p0.x + 0.6 * (i + 1), p0.y, KEY_NONE]);
    r.send({ t: 'move.key', d: KEY_NONE, p: [p0.x + 4.8, p0.y], h });
    const p = r.pos();
    expect(Math.hypot(p.x - p0.x, p.y - p0.y)).toBeLessThanOrEqual(CREDIT_MAX + 1e-3);
    expect(collides(scene.map, p.x, p.y, AVATAR_RADIUS)).toBe(false);
  });

  it('uma mensagem = uma ficha, com quantas entradas tiver: lotes não ampliam a frequência', () => {
    const r = rawRoom();
    const p0 = r.pos();
    r.t = 60_000;
    let limited = 0;
    for (let i = 0; i < LIMITS.move.burst + 1; i++) {
      const before = r.inbox.length;
      r.send({ t: 'move.key', d: KEY_NONE, p: [p0.x, p0.y], h: Array.from({ length: MAX_BATCH - 1 }, () => [0, p0.x, p0.y, KEY_NONE]) });
      if (r.inbox.slice(before).some((m) => m.t === 'error' && m.code === 'rate_limited')) limited++;
    }
    expect(limited).toBe(1); // a 7ª mensagem, como sem lote
  });
});

describe('protocolo v2: trechos difundidos', () => {
  it('o servidor pode difundir até MAX_BATCH − 1 trechos válidos; nada além disso', () => {
    const seg = { k: 'k', p: [1.5, 8.5], d: 4, t0: 100 };
    const base = { t: 'move', ep: 'e', rs: 1, id: 'a', dir: 'SE', m: { k: 'k', p: [1.6, 8.5], d: 2, t0: 200, a: 40 } };
    const ok = (m: object) => parseServer(JSON.stringify(m)).ok;
    expect(ok(base)).toBe(true);
    expect(ok({ ...base, h: [seg] })).toBe(true);
    expect(ok({ ...base, h: [] })).toBe(false);
    expect(ok({ ...base, h: Array.from({ length: MAX_BATCH }, () => seg) })).toBe(false);
    expect(ok({ ...base, h: [{ ...seg, d: 11 }] })).toBe(false);
  });
});

describe('observador: reprodução dos trechos agrupados', () => {
  const key = (x: number, d: number, t0: number): Motion => ({ kind: 'key', p: { x, y: 8.5 }, d, t0 });
  it('trechos que ainda não começaram são reproduzidos exatamente; dos já começados, só o último corrige', () => {
    const r = new RemoteAvatar(scene.map, key(1.5, RIGHT, 0), 'SE');
    r.pos(1000);
    // lote: dois trechos já começados (1000 é o instante desenhado) e um futuro
    const segs = [key(1.6, RIGHT, 900), key(1.9, keyCode(-1, 0), 950), { kind: 'idle' as const, p: { x: 1.8, y: 8.5 }, t0: 1100 }];
    r.setBatch(segs.map((m) => ({ m, dir: 'SE' as const })), 1000);
    expect(r.stats.corrections).toBeLessThanOrEqual(1);
    for (let t = 1000; t <= 1600; t += 16) r.pos(t);
    expect(r.pos(1600)).toEqual({ x: 1.8, y: 8.5 }); // o trecho futuro foi aplicado no seu instante
  });

  it('atraso extra: só para movimentos com início retroativo; sobe a ≤ 20%/quadro e volta a zero', () => {
    const r = new RemoteAvatar(scene.map, key(1.5, RIGHT, 0), 'SE');
    r.set(key(1.6, RIGHT, 990), 'SE', 1000); // comum (a = 0), chegou 10 ms tarde: não mexe
    for (let t = 1000; t < 1500; t += 16) r.pos(t);
    expect(r.extraDelay).toBe(0);
    r.set(key(1.7, RIGHT, 1300), 'SE', 1500, true); // retroativo, 200 ms tarde
    let prev = 0;
    for (let t = 1516; t < 4000; t += 16) { r.pos(t); expect(r.extraDelay - prev).toBeLessThanOrEqual(0.2 * 16 + 1e-9); prev = r.extraDelay; }
    expect(r.extraDelay).toBeGreaterThan(200);
    expect(r.extraDelay).toBeLessThanOrEqual(MAX_REPLAY_MS);
    for (let t = 4000; t < 40_000; t += 16) r.pos(t);
    expect(r.extraDelay).toBe(0);
  });
});

describe('cliente: observadores de quem envia lotes', () => {
  it('teclas rápidas de alice (lotes): bob termina exatamente onde o servidor está, sem saltos', () => {
    const sim = new Sim(5);
    const a = new SimClient(sim, 'alice', { base: 100, jitter: 30 }, 11);
    const b = new SimClient(sim, 'bob', { base: 100, jitter: 30 }, 12);
    let batches = 0;
    const orig = sim.room.message.bind(sim.room);
    sim.room.message = (c, t) => { if (t.includes('"h":[')) batches++; orig(c, t); };
    sim.at(0, () => a.connect());
    sim.at(0, () => b.connect());
    for (let t = 0; t < 20_000; t += 1000 / 60) sim.at(t, () => { a.frame(); b.frame(); });
    for (let i = 0; i < 60; i++) sim.at(2000 + i * 90, () => a.session.key(i === 59 ? KEY_NONE : WASD[i % 4]));
    sim.run(20_000);
    expect(batches).toBeGreaterThan(3);
    const att = sim.room.conns.find((x) => !x.closed && x.att.id === 'alice')!.att;
    const srv = evaluate(scene.map, motionFromWire(att.m!), sim.t).p;
    expect(b.session.peers.get('alice')!.remote.pos(b.session.renderT())).toEqual(srv);
    expect(a.session.self!.predictor.eval(sim.t).p).toEqual(srv);
    expect(b.session.peers.get('alice')!.remote.stats.snaps).toBe(0);
    expect(a.closes).toEqual([]);
  });
});

describe('clique: vai direto quando o trecho está livre (sem recuo ao centro), sem colidir', () => {
  it('fora do centro, longe de paredes: o primeiro waypoint é o vizinho, não o próprio tile', () => {
    const m = scene.map;
    let direct = 0, detour = 0;
    for (let x = 1; x < m.width - 1; x++) for (let y = 1; y < m.height - 1; y++) {
      const from = { x: x + 0.7, y: y + 0.6 };
      if (collides(m, from.x, from.y, AVATAR_RADIUS)) continue;
      const path = planPath(m, from, { x: x - 3, y: y - 2 });
      if (!path || path.length < 2) continue;
      const first = tileCenter(path[0].x, path[0].y);
      if (path[0].x === x && path[0].y === y) detour++;
      else { direct++; expect(segmentClear(m, from, first)).toBe(true); }
    }
    expect(direct).toBeGreaterThan(0);
    expect(detour).toBe(0); // no cenário real, de (0,7; 0,6) sempre vai direto
  });

  it('rede de segurança: quando a reta cortaria uma quina, ainda passa pelo centro do próprio tile', () => {
    const m = new TileMap(12, 12, [{ id: 'b', kind: 'wall', blocking: true, x: 6, y: 5, w: 1, h: 1 }]);
    let detour = 0;
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      // o tile inteiro: perto da borda a caixa já invade o vizinho (6,4) e um 1º passo diagonal
      // para sudoeste, em linha reta, rasparia a parede em (6,5)
      const from = { x: 5 + (i / 40) * 0.999, y: 4 + (j / 40) * 0.999 };
      if (collides(m, from.x, from.y, AVATAR_RADIUS)) continue;
      for (const goal of [{ x: 7, y: 6 }, { x: 2, y: 8 }, { x: 3, y: 7 }, { x: 8, y: 5 }]) {
        const path = planPath(m, from, goal);
        if (!path) continue;
        const first = tileCenter(path[0].x, path[0].y);
        if (path[0].x === 5 && path[0].y === 4) {
          if (path.length > 1 && !segmentClear(m, from, tileCenter(path[1].x, path[1].y))) detour++;
        } else expect(segmentClear(m, from, first)).toBe(true);
      }
    }
    expect(detour).toBeGreaterThan(0);
  });

  it('propriedade: de posições encostadas em paredes e móveis, o trajeto nunca colide (amostra de 5 ms)', () => {
    const m = scene.map;
    let seed = 17;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let n = 0;
    for (let i = 0; i < 4000 && n < 1500; i++) {
      // posições perto de bloqueios: até 0,05 tile da folga mínima
      const tx = 1 + Math.floor(r() * (m.width - 2)), ty = 1 + Math.floor(r() * (m.height - 2));
      const p = { x: tx + AVATAR_RADIUS + r() * 0.05 + (r() < 0.5 ? 0 : 1 - 2 * AVATAR_RADIUS - 0.05), y: ty + 0.25 + r() * 0.5 };
      if (collides(m, p.x, p.y, AVATAR_RADIUS)) continue;
      const path = planPath(m, p, { x: Math.floor(r() * m.width), y: Math.floor(r() * m.height) });
      if (!path) continue;
      n++;
      for (let t = 0; t < 4000; t += 5) {
        const e = evaluate(m, { kind: 'path', p, t0: 0, path }, t);
        expect(collides(m, e.p.x, e.p.y, AVATAR_RADIUS)).toBe(false);
        if (!e.moving) break;
      }
    }
    expect(n).toBeGreaterThan(500);
  }, 60_000); // ~5 s sozinho; mais com a suíte em paralelo
});

describe('sensação: teclado como no offline, sob latência e jitter', () => {
  for (const link of [{ base: 30, jitter: 10 }, { base: 100, jitter: 30 }, { base: 200, jitter: 60 }]) {
    it(`${link.base} ± ${link.jitter} ms: resposta ≤ 1 quadro, nenhuma entrada engolida, sem correção, deslize nem desconexão`, () => {
      for (const kind of ['combo', 'turns', 'stopgo', 'walls'] as const) {
        const r = feelRun(kind, link, 1, 20);
        expect({ kind, resp: r.respP95 <= 17, missed: r.missed, slide: r.slideMax, idle: r.slideIdleTiles < 0.05 })
          .toEqual({ kind, resp: true, missed: 0, slide: 0, idle: true });
        expect({ kind, corr: r.corrections, cuts: r.cuts, rej: r.rejects, rl: r.rateLimited, closes: r.closes, desync: r.finalDesync })
          .toEqual({ kind, corr: 0, cuts: 0, rej: 0, rl: 0, closes: 0, desync: 0 });
        expect(r.divMax).toBeLessThan(0.12); // só a granularidade de integração nas paredes
        expect(r.maxMovePerSecWindow).toBeLessThanOrEqual(LIMITS.move.burst + LIMITS.move.rate);
        expect(r.observerSnaps).toBe(0);
        // quem observa: correções raras e pequenas (sem os trechos e o atraso extra: até 108 tiles/min)
        expect({ kind, obsCorr: r.observerCorrPerMin < 15, obsMax: r.observerMaxCorrection < 1.2 }).toEqual({ kind, obsCorr: true, obsMax: true });
      }
    }, 120_000);
  }
});

describe('revisão do PR #9: lote com `a` = 0 e snapshot com entradas por enviar', () => {
  const link = { base: 60, jitter: 0 };
  /** alice e bob conectados; bob registra as mensagens `move` de alice que recebe. */
  function pair(seed = 7) {
    const sim = new Sim(seed);
    const a = new SimClient(sim, 'alice', link, seed * 3 + 1);
    const b = new SimClient(sim, 'bob', link, seed * 3 + 2);
    const seen: Array<Extract<ServerMsg, { t: 'move' }>> = [];
    const orig = b.session.onText.bind(b.session);
    b.session.onText = (text: string) => {
      const m = JSON.parse(text) as ServerMsg;
      if (m.t === 'move' && m.id === 'alice') seen.push(m);
      orig(text);
    };
    sim.at(0, () => a.connect());
    sim.at(0, () => b.connect());
    return { sim, a, b, seen };
  }
  const run = (sim: Sim, a: SimClient, b: SimClient, until: number, each?: () => void) => {
    for (let t = 0; t < until; t += 1000 / 60) sim.at(t, () => { a.frame(); b.frame(); each?.(); });
    sim.run(until);
  };
  const serverPos = (sim: Sim) => evaluate(scene.map, motionFromWire(sim.room.conns.find((x) => !x.closed && x.att.id === 'alice')!.att.m!), sim.t).p;

  it('parar depois de mudanças que esperavam ficha: o lote sai com `a` = 0 e o observador o trata como retroativo', () => {
    const { sim, a, b, seen } = pair();
    // 5 fichas; uma mudança só sai com ≥ 2: as 4 primeiras saem na hora (5 → 1) e a 5ª espera.
    // O parar (1 ficha) sai 300 ms depois, na hora, levando a 5ª em `h` — e sem `a`
    const keys = [keyCode(1, 0), keyCode(0, 1), keyCode(-1, 0), keyCode(0, -1), keyCode(1, 1)];
    keys.forEach((d, i) => sim.at(2000 + i * 20, () => a.session.key(d)));
    sim.at(2380, () => a.session.key(KEY_NONE));
    run(sim, a, b, 6000);
    const batch = seen.filter((m) => m.h?.length);
    expect(batch).toHaveLength(1);
    expect(batch[0].m.a).toBeUndefined(); // o cenário da revisão: trechos intermediários, `a` = 0
    const r = b.session.peers.get('alice')!.remote;
    expect(r.stats.maxExtra).toBeGreaterThan(0); // reconhecido como retroativo (antes: 0)
    expect(r.stats.snaps).toBe(0);
    expect(r.pos(b.session.renderT())).toEqual(serverPos(sim));
    expect(a.session.self!.predictor.eval(sim.t).p).toEqual(serverPos(sim));
  });

  /**
   * Entradas por enviar (registro não vazio) com nada em voo (pendingCount = 0) quando chega um
   * snapshot: a tela não pode voltar para o estado do servidor — as entradas já foram mostradas e
   * ainda vão ser reaplicadas por ele.
   */
  for (const how of ['hibernação', 'resync'] as const) {
    it(`snapshot por ${how} com entradas por enviar: a predição as preserva e o eco reconcilia sem correção`, () => {
      const { sim, a, b } = pair(9);
      const keys = [keyCode(1, 0), keyCode(0, 1), keyCode(1, 1), keyCode(-1, 0), keyCode(0, -1), keyCode(1, 0)];
      keys.forEach((d, i) => sim.at(2000 + i * 25, () => a.session.key(d)));
      sim.at(3500, () => a.session.key(KEY_NONE));
      let fired = -1, corrBefore = -1, unsentAtSnap = 0;
      let posBefore: Vec2 | null = null;
      const snaps0 = { n: 0 };
      const origOn = a.session.onText.bind(a.session);
      a.session.onText = (text: string) => {
        const m = JSON.parse(text) as ServerMsg;
        if (m.t === 'snapshot' && fired >= 0) {
          snaps0.n++;
          unsentAtSnap = a.session.unsent.length;
          posBefore = a.session.self!.predictor.drawPos(sim.t);
          corrBefore = a.session.self!.predictor.stats.corrections;
          origOn(text);
          expect(a.session.self!.predictor.drawPos(sim.t)).toEqual(posBefore);
          return;
        }
        origOn(text);
      };
      run(sim, a, b, 8000, () => {
        const s = a.session;
        if (fired < 0 && s.unsent.length > 0 && s.self!.predictor.pendingCount === 0) {
          fired = sim.t;
          if (how === 'hibernação') {
            sim.room.hibernate(); // época nova: a próxima mensagem leva o snapshot a todos
            b.session.key(keyCode(0, 1));
          } else {
            (s as unknown as { requestResync(now: number): void }).requestResync(sim.t);
          }
        }
      });
      expect(fired).toBeGreaterThan(0);
      expect(snaps0.n).toBeGreaterThan(0);
      expect(unsentAtSnap).toBeGreaterThan(0); // o snapshot chegou com entradas por enviar
      const p = a.session.self!.predictor;
      expect(p.stats.corrections).toBe(corrBefore); // nem o snapshot nem o eco corrigiram a tela
      expect(a.session.unsent).toHaveLength(0);
      expect(p.eval(sim.t).p).toEqual(serverPos(sim));
      expect(b.session.peers.get('alice')!.remote.pos(b.session.renderT())).toEqual(serverPos(sim));
      expect(a.session.stats.rejects).toBe(0);
      expect(a.closes).toEqual([]);
    });
  }
});
