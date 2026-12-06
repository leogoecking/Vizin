// Hardening P1.0 pós-staging: movimentação repetitiva derrubava o jogador (4008). Causa raiz:
// o cliente enviava uma mensagem por mudança de tecla/clique, acima do bucket `move` do servidor
// (3/s, rajada 6); cada `rate_limited` somava suspeita (> 30/min → 4008) e a predição já tinha
// aplicado a intenção descartada (divergência → cortes e recusas). Ver docs/p1.0-multiplayer-poc.md §8.
// RoomCore + NetSession reais, rede simulada. Resultado LOCAL (simulação).
import { describe, expect, it } from 'vitest';
import { inputRun, WASD, type InputKind } from '../tools/net/input-sim';
import { Sim, SimClient } from '../tools/net/sim';
import { keyCode, KEY_NONE } from '../src/core/motion';
import { CLOSE, encode, PROTO, type ClientMsg } from '../src/net/protocol';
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

describe('controle de frequência do movimento (cliente)', () => {
  it('espelho conservador do bucket do servidor, sem afrouxar o servidor', () => {
    expect(MOVE_RATE).toBeLessThan(LIMITS.move.rate);
    expect(MOVE_BURST).toBeLessThan(LIMITS.move.burst);
  });

  it('rajada: 4 mudanças saem na hora; a 5ª espera; parar usa a ficha reservada e sai na hora', () => {
    const { sim, c, sent } = oneClient();
    sim.at(1000, () => { for (const d of [WASD[0], WASD[1], WASD[2], WASD[3], keyCode(1, 1)]) c.session.key(d); });
    sim.run(1001);
    expect(c.session.stats.moveImmediate).toBe(4);
    expect(c.session.queuedIntent).toMatchObject({ kind: 'key', d: keyCode(1, 1) });
    sim.at(1002, () => c.session.key(KEY_NONE)); // substitui a 5ª e sai pela reserva
    sim.run(1100);
    expect(c.session.queuedIntent).toBeNull();
    expect(sent.map((s) => (s.m as { d: number }).d)).toEqual([WASD[0], WASD[1], WASD[2], WASD[3], KEY_NONE]);
  });

  it('a intenção mais recente vence; a de parar nunca se perde nem é sobrescrita por uma antiga', () => {
    const { sim, c, moves } = oneClient();
    // 40 trocas em 2 s terminando em soltar: só a última importa
    for (let i = 0; i < 40; i++) sim.at(1000 + i * 50, () => c.session.key(i === 39 ? KEY_NONE : WASD[i % 4]));
    sim.run(6000);
    const ms = moves();
    expect(ms.length).toBeLessThanOrEqual(5 + 2.5 * 5 + 1);
    expect(ms[ms.length - 1]).toMatchObject({ t: 'move.key', d: KEY_NONE });
    expect(c.session.self!.predictor.eval(sim.t).moving).toBe(false);
    expect(c.session.stats.moveCoalesced).toBeGreaterThan(20);
  });

  it('voltar ao estado atual antes de sair esvazia a fila (nenhuma mensagem inútil)', () => {
    const { sim, c, moves } = oneClient();
    sim.at(1000, () => { for (let i = 0; i < 4; i++) c.session.key(WASD[i]); }); // gasta a folga
    sim.run(1001);
    const before = 4; // as 4 trocas (chegam ao servidor 40 ms depois)
    sim.at(1002, () => { c.session.key(WASD[0]); c.session.key(WASD[3]); }); // fila: W, depois volta a D (atual)
    sim.run(1003);
    expect(c.session.queuedIntent).toBeNull();
    sim.run(3000);
    // só reancoragens (≥ 1 s) depois, nenhuma troca
    const later = moves().slice(before);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((m) => m.t === 'move.key' && m.d === WASD[3])).toBe(true);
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
