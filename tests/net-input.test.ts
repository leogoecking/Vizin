// Hardening P1.0 pós-staging: movimentação repetitiva derrubava o jogador (4008). Causa raiz:
// o cliente enviava uma mensagem por mudança de tecla/clique, acima do bucket `move` do servidor
// (3/s, rajada 6); cada `rate_limited` somava suspeita (> 30/min → 4008) e a predição já tinha
// aplicado a intenção descartada (divergência → cortes e recusas). Ver docs/p1.0-multiplayer-poc.md §8.
// RoomCore + NetSession reais, rede simulada. Resultado LOCAL (simulação).
import { describe, expect, it } from 'vitest';
import { inputRun, WASD, type InputKind } from '../tools/net/input-sim';
import { Sim, SimClient } from '../tools/net/sim';
import { evaluate, keyCode, KEY_NONE } from '../src/core/motion';
import { scene } from '../server/src/room/factory';
import { CLOSE, encode, motionFromWire, PROTO, type ClientMsg } from '../src/net/protocol';
import { CONTENT_HASH } from '../src/net/content';
import { MOVE_BURST, MOVE_RATE } from '../src/net/session';
import { LIMITS, REJECTS_KICK } from '../server/src/room/core';

const LATENCIES = [50, 150, 250];

describe('achado do staging: movimentação repetitiva', () => {
  it('reprodução (sem o controle de frequência): WASD a cada ~120 ms → rate_limited e 4008 em segundos', () => {
    const r = inputRun({ kind: 'wasd', gapMs: 120, link: { base: 50, jitter: 50 }, seconds: 40, seed: 5, unthrottled: true });
    expect(r.rateLimited).toBeGreaterThan(20);
    expect(r.closes.map((c) => c.code)).toContain(CLOSE.rate_limited);
  });

  const kinds: Array<[InputKind, number, string]> = [
    ['wasd', 120, 'alternância rápida de WASD (com paradas)'],
    ['taps', 120, 'toques curtos: mudanças rápidas de direção e paradas'],
    ['clicks', 200, 'cliques consecutivos em destinos diferentes'],
    ['mixed', 120, 'teclado e mouse combinados'],
  ];
  for (const [kind, gapMs, name] of kinds) {
    for (const base of LATENCIES) {
      it(`${name}, 120 s sustentados, ${base} ± 50 ms: 0 desconexões, 0 rate_limited, sem resíduo nem divergência`, () => {
        const r = inputRun({ kind, gapMs, link: { base, jitter: 50 }, seconds: 120, seed: 5 });
        expect(r.closes).toEqual([]);
        expect(r.observerCloses).toEqual([]);
        expect(r.rateLimited).toBe(0);
        expect(r.invalidRejects).toBe(0);
        // cortes não são suspeita; cliques sustentados a 2,5/s com jitter ±50 ms consomem ~85% da
        // reposição do crédito e pedem alguns cortes pequenos (achado F8: ≤ 4 em 120 s na matriz)
        expect(r.cuts).toBeLessThanOrEqual(kind === 'clicks' ? 4 : 0);
        // frequência compatível com o servidor: média ≤ 2,5/s; janela de 1 s ≤ rajada + taxa (9)
        expect(r.movePerSec).toBeLessThanOrEqual(MOVE_RATE + 0.05);
        expect(r.serverMaxMovePerSec).toBeLessThanOrEqual(LIMITS.move.burst + LIMITS.move.rate);
        // soltar as teclas: a predição para no quadro seguinte; o servidor para e ninguém diverge
        expect(r.finalLocalStopMs).toBeLessThanOrEqual(17);
        expect(r.residualMoving).toBe(false);
        expect(r.lostStops).toBe(0);
        expect(r.finalDesync).toBeLessThan(1e-6);
        expect(r.observerDesync).toBeLessThan(1e-6);
      }, 60_000);
    }
  }

  it('reconexão no meio da rajada: retoma a posição, sem recusas, rate_limited nem divergência', () => {
    for (const base of LATENCIES) {
      const r = inputRun({ kind: 'mixed', gapMs: 150, link: { base, jitter: 50 }, seconds: 90, seed: 6, reconnectAt: 40_000 });
      expect({ base, closes: r.closes, rl: r.rateLimited, inv: r.invalidRejects, res: r.residualMoving })
        .toEqual({ base, closes: [], rl: 0, inv: 0, res: false });
      expect(r.finalDesync).toBeLessThan(1e-6);
      expect(r.observerDesync).toBeLessThan(1e-6);
    }
  }, 120_000);
});

// ---------- unidade do controle de frequência ----------

function oneClient() {
  const sim = new Sim(1);
  const c = new SimClient(sim, 'alice', { base: 40, jitter: 0 }, 1);
  const sent: Array<{ t: number; m: ClientMsg }> = [];
  const room = sim.room;
  const orig = room.message.bind(room);
  room.message = (conn, text) => { const m = JSON.parse(text) as ClientMsg; if (m.t.startsWith('move.')) sent.push({ t: sim.t, m }); orig(conn, text); };
  sim.at(0, () => c.connect());
  for (let t = 0; t < 60_000; t += 1000 / 60) sim.at(t, () => c.frame());
  sim.run(500);
  return { sim, c, sent, moves: () => sent.map((s) => s.m) };
}

/** Posição autoritativa avaliada agora (o servidor vive ~latência atrás; parado, coincide). */
function serverPos(sim: Sim, id: string) {
  const att = sim.room.conns.find((x) => !x.closed && x.att.id === id)!.att;
  return evaluate(scene.map, motionFromWire(att.m!), sim.t).p;
}

describe('controle de frequência do movimento (cliente)', () => {
  it('espelho conservador do bucket do servidor, sem afrouxar o servidor', () => {
    expect(MOVE_RATE).toBeLessThan(LIMITS.move.rate);
    expect(MOVE_BURST).toBeLessThan(LIMITS.move.burst);
  });

  it('rajada: 4 mudanças saem na hora; a 5ª aparece na tela na hora e espera só a REDE; o parar leva as duas', () => {
    const { sim, c, sent } = oneClient();
    sim.at(1000, () => { for (const d of [WASD[0], WASD[1], WASD[2], WASD[3], keyCode(1, 1)]) c.session.key(d); });
    sim.run(1001);
    expect(c.session.stats.moveImmediate).toBe(4);
    expect(c.session.self!.predictor.d).toBe(keyCode(1, 1)); // já na tela
    expect(c.session.unsent.map((e) => (e as { d: number }).d)).toEqual([keyCode(1, 1)]);
    sim.at(1002, () => c.session.key(KEY_NONE)); // sai pela reserva, levando a 5ª junto (h)
    sim.run(1100);
    expect(c.session.unsent).toEqual([]);
    expect(sent.map((s) => (s.m as { d: number }).d)).toEqual([WASD[0], WASD[1], WASD[2], WASD[3], KEY_NONE]);
    expect((sent[4].m as Extract<ClientMsg, { t: 'move.key' }>).h!.map((e) => e[3])).toEqual([keyCode(1, 1)]);
    sim.run(2000);
    expect(serverPos(sim, 'alice')).toEqual(c.session.self!.predictor.eval(sim.t).p); // o servidor reaplicou o mesmo trajeto
  });

  it('nenhuma entrada se perde: 40 trocas em 2 s aparecem todas na tela e o servidor reproduz o trajeto', () => {
    const { sim, c, moves } = oneClient();
    for (let i = 0; i < 40; i++) {
      const d = i === 39 ? KEY_NONE : WASD[i % 4];
      sim.at(1000 + i * 50, () => {
        c.session.key(d);
        // aplicada no mesmo instante, com ou sem ficha
        expect(c.session.self!.predictor.d).toBe(d);
      });
    }
    sim.run(6000);
    const ms = moves();
    expect(ms.length).toBeLessThanOrEqual(5 + 2.5 * 5 + 1); // a frequência da rede continua a mesma
    expect(ms[ms.length - 1]).toMatchObject({ t: 'move.key', d: KEY_NONE });
    expect(c.session.stats.moveCoalesced).toBe(0); // nenhuma descartada por excesso de agrupamento
    expect(c.session.stats.moveLatencyHist[0]).toBe(40); // input → tela: 0 ms, todas
    expect(c.session.stats.cuts + c.session.stats.rejects).toBe(0);
    expect(c.session.self!.predictor.stats.corrections).toBe(0);
    expect(serverPos(sim, 'alice')).toEqual(c.session.self!.predictor.eval(sim.t).p);
  });

  it('nenhuma mensagem inútil: repetir a direção atual não gera entrada; ida e volta rápida é reproduzida', () => {
    const { sim, c, moves } = oneClient();
    sim.at(1000, () => { for (let i = 0; i < 4; i++) c.session.key(WASD[i]); }); // gasta a folga; atual = D
    sim.at(1001, () => { c.session.key(WASD[3]); c.session.key(WASD[3]); });
    sim.run(1002);
    expect(c.session.unsent).toEqual([]);
    sim.at(1010, () => { c.session.key(WASD[0]); }); // W por 90 ms...
    sim.at(1100, () => { c.session.key(WASD[3]); }); // ...e volta a D: o avatar andou para W de verdade
    sim.run(3000);
    const later = moves().slice(4);
    expect((later[0] as Extract<ClientMsg, { t: 'move.key' }>).h!.map((e) => e[3])).toEqual([WASD[0]]);
    expect(later[0]).toMatchObject({ d: WASD[3] });
    expect(c.session.self!.predictor.stats.corrections).toBe(0); // eco = predição
  });

  it('nada de movimento antes do welcome da conexão; a tecla segurada durante a queda é retomada', () => {
    const { sim, c, moves } = oneClient();
    sim.at(1000, () => c.session.key(WASD[0]));
    sim.at(2000, () => c.disconnect());
    sim.at(2100, () => c.session.key(WASD[1])); // desconectado: guarda, não envia
    sim.at(3000, () => c.connect());
    sim.at(3001, () => c.session.key(WASD[2])); // conectado, sem welcome: não envia
    sim.run(3002);
    const n = moves().length;
    sim.run(3500);
    const after = moves().slice(n);
    expect(after[0]).toMatchObject({ t: 'move.key', d: WASD[2] }); // depois do welcome, a última segurada
    expect(c.session.stats.rejects).toBe(0);
  });

  it('rate_limited (injetado): reenvia o estado atual uma vez, com espera exponencial — sem ciclo', () => {
    const { sim, c, moves } = oneClient();
    sim.at(1000, () => c.session.key(WASD[0]));
    sim.run(1100);
    const n = moves().length;
    // 20 rate_limited seguidos, um a cada 200 ms (servidor hipotético mais restrito)
    for (let i = 0; i < 20; i++) sim.at(1200 + i * 200, () => c.session.onText(encode({ t: 'error', code: 'rate_limited', re: 'move.key' })));
    sim.run(6000);
    expect(c.session.stats.rateLimited).toBe(20);
    // com espera de 0,8 s dobrando (teto 10 s), em ~5 s sai no máximo 1 mensagem
    expect(moves().length - n).toBeLessThanOrEqual(1);
    sim.run(20_000);
    // depois da espera, reconcilia (reenvia o estado atual) e segue normalmente
    expect(moves().length - n).toBeGreaterThanOrEqual(1);
    expect(c.closes).toEqual([]);
  });
});

// ---------- clientes maliciosos ----------

describe('clientes maliciosos continuam barrados (servidor inalterado)', () => {
  it('limites do servidor não foram afrouxados', () => {
    expect(LIMITS.move).toEqual({ rate: 3, burst: 6 });
    expect(LIMITS.total).toEqual({ rate: 8, burst: 16 });
    expect(REJECTS_KICK).toBe(30);
  });

  it('cliente que ignora o protocolo (10 move/s) é limitado e desconectado (4008); o honesto ao lado não sofre', () => {
    const sim = new Sim(2);
    const honest = new SimClient(sim, 'alice', { base: 50, jitter: 50 }, 3);
    let evilClosed: number | null = null;
    let limited = 0;
    const evil = sim.room.connect('mallory', (t) => { if (t.includes('rate_limited')) limited++; }, (code) => { evilClosed = code; });
    sim.at(0, () => honest.connect());
    sim.at(10, () => sim.room.message(evil, encode({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs: 'malloryxxxxxxxxx' })));
    for (let t = 500; t < 30_000; t += 100) sim.at(t, () => { if (evilClosed === null) sim.room.message(evil, encode({ t: 'move.key', d: (t / 100) % 9, p: [1.5, 8.5] })); });
    let x = 9;
    const r = () => (x = (x * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 30_000; t += 1000 / 60) sim.at(t, () => {
      if (t > 1000 && r() < 0.13) honest.session.key(r() < 0.25 ? KEY_NONE : WASD[Math.floor(r() * 4)]);
      honest.frame();
    });
    sim.run(30_000);
    expect(limited).toBeGreaterThan(5);
    expect(evilClosed).toBe(CLOSE.rate_limited);
    expect(honest.closes).toEqual([]);
    expect(honest.session.stats.rateLimited).toBe(0);
  });

  it('cliente modificado sem o controle de frequência continua sendo expulso', () => {
    const r = inputRun({ kind: 'clicks', gapMs: 150, link: { base: 150, jitter: 50 }, seconds: 40, seed: 7, unthrottled: true });
    expect(r.closes.map((c) => c.code)).toContain(CLOSE.rate_limited);
  });
});

// ---------- revisão do PR #8: parar durante o backoff, fichas esgotadas, âncora × parada ----------

describe('parar nunca espera o backoff; fichas esgotadas; âncora concorrente', () => {
  const lastMove = (ms: ClientMsg[]) => ms[ms.length - 1] as Extract<ClientMsg, { t: 'move.key' }>;

  it('soltar durante o backoff (rate_limited injetado, espera de até 10 s): para NA TELA na hora; o servidor sabe ≥ 400 ms após o aviso', () => {
    const { sim, c, sent } = oneClient();
    sim.at(1000, () => c.session.key(WASD[3]));
    sim.run(1500);
    // 5 avisos seguidos: a espera chega a 0,8·2⁴ = 12,8 s → teto de 10 s
    for (let i = 0; i < 5; i++) sim.at(2000 + i * 10, () => c.session.onText(encode({ t: 'error', code: 'rate_limited', re: 'move.key' })));
    sim.at(2100, () => c.session.key(KEY_NONE)); // solta logo depois do último aviso (2040)
    sim.at(2101, () => expect(c.session.self!.predictor.eval(sim.t).moving).toBe(false)); // parou na tela
    sim.at(2200, () => c.session.key(WASD[0])); // aperta outra: anda na tela na hora
    sim.at(2201, () => expect(c.session.self!.predictor.eval(sim.t).moving).toBe(true));
    sim.at(2250, () => c.session.key(KEY_NONE)); // e solta de novo
    sim.run(2600);
    // 2040 + 400 ms de reposição = 2440: a mensagem saiu (e chega ao servidor 40 ms depois)
    const during = sent.filter((s) => s.t > 2000 && s.t < 12_000);
    expect(during.length).toBe(1);
    const stopAt = during[0].t - 40;
    expect(stopAt).toBeGreaterThanOrEqual(2440);
    expect(stopAt).toBeLessThanOrEqual(2440 + 17);
    const m = during[0].m as Extract<ClientMsg, { t: 'move.key' }>;
    expect(m.d).toBe(KEY_NONE);
    expect(m.h!.map((e) => e[3]).slice(-2)).toEqual([KEY_NONE, WASD[0]]); // o vai-e-volta veio junto
    expect(c.session.stats.stopMaxLatency).toBe(0); // na tela, nunca esperou
    expect(c.session.self!.predictor.eval(sim.t).moving).toBe(false);
    sim.run(3000);
    expect(serverPos(sim, 'alice')).toEqual(c.session.self!.predictor.eval(sim.t).p);
  });

  /** Servidor com `move` temporariamente alterado (só no teste) para produzir rate_limited reais. */
  function realLimited(limit: { rate: number; burst: number }) {
    const saved = { ...LIMITS.move };
    LIMITS.move.rate = limit.rate; LIMITS.move.burst = limit.burst;
    const sim = new Sim(4);
    const c = new SimClient(sim, 'alice', { base: 50, jitter: 0 }, 4);
    let limitedAt = -1;
    const orig = c.session.onText.bind(c.session);
    c.session.onText = (t: string) => { if (limitedAt < 0 && t.includes('rate_limited')) limitedAt = sim.t; orig(t); };
    sim.at(0, () => c.connect());
    for (let t = 0; t < 40_000; t += 1000 / 60) sim.at(t, () => c.frame());
    for (let i = 0; i < 6; i++) sim.at(1000 + i * 30, () => c.session.key(WASD[i % 4])); // rajada até recusar
    sim.run(1400);
    const att = () => sim.room.conns.find((x) => !x.closed && x.att.id === 'alice')!.att;
    return { sim, c, limitedAt, att, restore: () => { LIMITS.move.rate = saved.rate; LIMITS.move.burst = saved.burst; } };
  }

  it('rate_limited real (servidor com a taxa do contrato, rajada menor): soltar no backoff para em ≤ 400 ms e o parar não é recusado', () => {
    const r = realLimited({ rate: LIMITS.move.rate, burst: 2 });
    try {
      expect(r.limitedAt).toBeGreaterThan(0);
      const n = r.c.session.stats.rateLimited;
      r.sim.at(r.limitedAt + 20, () => r.c.session.key(KEY_NONE));
      r.sim.run(r.limitedAt + 2000);
      expect(r.att().m!.k).toBe('i'); // o servidor aceitou o parar
      expect(r.c.session.stats.stopMaxLatency).toBeLessThanOrEqual(400);
      expect(r.c.session.stats.rateLimited).toBe(n); // nenhum rate_limited causado pelo parar
      expect(r.c.closes).toEqual([]);
    } finally { r.restore(); }
  });

  it('servidor mais restrito que o contrato (0,3/s): o parar antecipado vale uma vez; depois, espera exponencial — sem ciclo', () => {
    const r = realLimited({ rate: 0.3, burst: 2 });
    try {
      const n = r.c.session.stats.rateLimited;
      r.sim.at(r.limitedAt + 20, () => r.c.session.key(KEY_NONE));
      r.sim.run(40_000);
      expect(r.att().m!.k).toBe('i'); // acaba parado no servidor
      // no máximo o próprio parar antecipado é recusado; sem a regra de "uma vez", ~1 a cada 400 ms (7 aqui)
      expect(r.c.session.stats.rateLimited - n).toBeLessThanOrEqual(1);
      expect(r.c.closes).toEqual([]);
    } finally { r.restore(); }
  });

  it('fichas esgotadas: tudo aparece na tela na hora; a rede leva quando houver ficha, numa só mensagem', () => {
    const { sim, c, sent } = oneClient();
    sim.at(1000, () => { for (let i = 0; i < 4; i++) c.session.key(WASD[i]); }); // 5 → 1 ficha
    sim.at(1001, () => c.session.key(KEY_NONE)); // reserva: sai na hora (0 fichas)
    sim.at(1002, () => c.session.key(WASD[1])); // sem ficha: anda na tela, a rede espera
    sim.at(1003, () => c.session.key(KEY_NONE)); // para na tela
    sim.run(1004);
    expect(c.session.self!.predictor.eval(sim.t).moving).toBe(false);
    expect(c.session.unsent.length).toBe(2);
    sim.run(1100);
    expect(sent.length).toBe(5); // 4 trocas + parar, chegando 40 ms depois (as duas últimas ainda não)
    sim.run(1500);
    // 1 ficha em ~1401: o parar (nível "parar") leva a troca junto
    expect(sent.length).toBe(6);
    const m = lastMove(sent.map((s) => s.m));
    expect(m).toMatchObject({ d: KEY_NONE });
    expect(m.h!.map((e) => e[3])).toEqual([WASD[1]]);
    expect(sent[5].t - 40).toBeGreaterThanOrEqual(1400);
    expect(c.session.stats.stopMaxLatency).toBe(0);
    expect(c.session.stats.moveMaxLatency).toBe(0); // tela: sempre 0
    expect(c.session.stats.moveMaxQueueAge).toBeGreaterThan(390); // rede: ~400 ms
    expect(c.session.stats.moveMaxQueueAge).toBeLessThan(420);
    sim.run(2500);
    expect(serverPos(sim, 'alice')).toEqual(c.session.self!.predictor.eval(sim.t).p);
  });

  it('reancoragem concorrente com uma parada: soltar no quadro da âncora (± 2 quadros) — sai só o parar, na hora, e nenhuma âncora depois', () => {
    const { sim, c, sent } = oneClient();
    const F = 1000 / 60;
    for (let k = 0; k < 24; k++) {
      const T = 1000 + k * 1700;
      // segura D, gasta fichas com trocas rápidas terminando em D (a âncora vence 1 s depois da última)
      sim.at(T, () => { c.session.key(WASD[0]); c.session.key(WASD[1]); c.session.key(WASD[3]); });
      sim.at(T + 1000 + ((k % 5) - 2) * F, () => c.session.key(KEY_NONE));
    }
    sim.run(1000 + 24 * 1700 + 500);
    expect(c.session.stats.stopMaxLatency).toBeLessThanOrEqual(400);
    expect(c.session.stats.rateLimited).toBe(0);
    // depois de cada parar, a mensagem seguinte nunca é uma âncora de movimento (d ≠ parado) antes de nova tecla
    const ds = sent.map((s) => (s.m as { d: number }).d);
    for (let i = 0; i + 1 < ds.length; i++) if (ds[i] === KEY_NONE) expect(ds[i + 1]).toBe(WASD[0]);
    expect(c.session.self!.predictor.eval(sim.t).moving).toBe(false);
  });
});
