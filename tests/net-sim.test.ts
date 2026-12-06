// Fluidez e movimento legítimo com RoomCore + NetSession reais sobre rede simulada (P1.0).
// Critérios: ADR-0004 rev. 1.2 §"Critérios de validação na P1.0". Resultado LOCAL (simulação
// determinística); a medição em staging fica no relatório docs/p1.0-multiplayer-poc.md.
//
// "Latência de ida" do critério de atraso = latência origem→observador (A→servidor→B): nenhum
// observador pode desenhar um movimento antes de ele chegar. Aqui cada enlace tem `base` ms de
// ida (± jitter), então a latência origem→observador p50 é 2·base.
import { describe, expect, it } from 'vitest';
import { keyboardScript, mixedScript, twoClients } from '../tools/net/sim';

const LATENCIES = [50, 150, 250];
const JITTER = 50;

describe('fluidez (trajetórias alinhadas no tempo)', () => {
  for (const [name, script] of [['teclado contínuo', keyboardScript], ['teclado + clique', mixedScript]] as const) {
    for (const base of LATENCIES) {
      it(`${name}, ${base} ms ± ${JITTER} ms: 60 s dentro dos critérios`, () => {
        const r = twoClients({ seconds: 60, link: { base, jitter: JITTER }, script, seed: base + name.length });
        const f = r.fluidity;
        const relayP50 = 2 * base;
        expect(f.delta).toBeLessThanOrEqual(relayP50 + 130);
        expect(f.deltaStd).toBeLessThanOrEqual(30);
        expect(f.errP95).toBeLessThanOrEqual(0.15);
        expect(f.errMax).toBeLessThanOrEqual(0.4);
        expect(f.falseStops).toBe(0);
        expect(f.jumpsPerMin).toBeLessThanOrEqual(1);
        expect(f.convergenceMax).toBeLessThanOrEqual(300);
        // movimento legítimo: nenhum corte nem recusa
        expect(r.cuts).toBe(0);
        expect(r.rejects).toBe(0);
        // orçamento: ≤ 90 mensagens recebidas pelo servidor por minuto de teclado contínuo
        expect(r.msgsPerMin).toBeLessThanOrEqual(90);
        // nenhum evento fora de ordem ou perdido
        expect(r.b.session.seq.stats.gaps).toBe(0);
      }, 60_000);
    }
  }

  it('pico isolado de +200 ms (achado F1): no máximo 1 corte pequeno, sem recusa nem salto', () => {
    // Meta da ADR ("0 cortes") é inviável com Cmax 0,75 e 0,32 tile/s: o pico pede uma correção
    // na entrada e outra na saída (ver tests/motion.test.ts e docs/p1.0-multiplayer-poc.md §F1).
    for (const base of LATENCIES) {
      const r = twoClients({ seconds: 30, link: { base, jitter: JITTER, spike: { at: 25_000, extra: 200, dur: 400 } }, script: keyboardScript, seed: 9 });
      expect(r.cuts).toBeLessThanOrEqual(1);
      expect(r.rejects - r.cuts).toBe(0); // move.reject só por corte, nenhuma recusa
      expect(r.selfCorrections!.maxCorrection).toBeLessThanOrEqual(0.4);
      expect(r.fluidity.errMax).toBeLessThanOrEqual(0.4);
    }
  }, 60_000);

  it('várias sementes: teclado e clique alternados nunca são cortados (150 ms ± 50)', () => {
    for (let seed = 100; seed < 106; seed++) {
      const r = twoClients({ seconds: 30, link: { base: 150, jitter: JITTER }, script: mixedScript, seed });
      expect({ seed, cuts: r.cuts, rejects: r.rejects }).toEqual({ seed, cuts: 0, rejects: 0 });
    }
  }, 60_000);
});
