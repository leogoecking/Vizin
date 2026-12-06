// Fluidez e movimento legítimo com RoomCore + NetSession reais sobre rede simulada (P1.0).
// Critérios: ADR-0004 rev. 1.2 §"Critérios de validação na P1.0". Resultado LOCAL (simulação
// determinística); a medição em staging fica no relatório docs/p1.0-multiplayer-poc.md.
//
// "Latência de ida" do critério de atraso = latência origem→observador (A→servidor→B): nenhum
// observador pode desenhar um movimento antes de ele chegar. Aqui cada enlace tem `base` ms de
// ida (± jitter), então a latência origem→observador p50 é 2·base.
import { describe, expect, it } from 'vitest';
import { keyboardScript, mixedScript, twoClients } from '../tools/net/sim';
import { TileMap } from '../src/core/map';
import { keyCode } from '../src/core/motion';
import { BLEND_MS, blendMs } from '../src/net/predict';
import { RemoteAvatar } from '../src/net/remote';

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

  it('pico isolado de +200 ms (F1, opção A): cortes pequenos e suavizados, sem recusa nem salto', () => {
    // Opção A do proprietário: "0 cortes" é inviável no pior caso com Cmax 0,75 e 0,32 tile/s (o
    // pico pede uma correção na entrada e outra na saída; ver tests/motion.test.ts). Aceitam-se
    // até 2 cortes por pico (entrada e saída), cada um ≤ 0,25 tile, misturados sem salto
    // (≥ 120 ms, ≤ 2,4 tiles/s além da caminhada). Os parâmetros de segurança não mudam.
    let cuts = 0;
    for (const base of LATENCIES) for (let k = 0; k < 24; k++) {
      const r = twoClients({ seconds: 30, link: { base, jitter: JITTER, spike: { at: 15_000 + k * 137, extra: 200, dur: 300 + (k % 4) * 150 } }, script: keyboardScript, seed: 9 + k });
      const tag = { base, k };
      expect({ ...tag, cuts: r.cuts <= 2 }).toEqual({ ...tag, cuts: true });
      expect({ ...tag, rejects: r.rejects - r.cuts }).toEqual({ ...tag, rejects: 0 }); // move.reject só por corte
      expect({ ...tag, small: r.selfCorrections!.maxCorrection <= 0.25 }).toEqual({ ...tag, small: true });
      expect({ ...tag, jumps: r.fluidity.jumpsPerMin }).toEqual({ ...tag, jumps: 0 });
      cuts += r.cuts;
    }
    expect(cuts).toBeGreaterThan(0); // a varredura exercita o caso cortado (não só picos inócuos)
  }, 120_000);

  it('várias sementes: teclado e clique alternados nunca são cortados (150 ms ± 50)', () => {
    for (let seed = 100; seed < 106; seed++) {
      const r = twoClients({ seconds: 30, link: { base: 150, jitter: JITTER }, script: mixedScript, seed });
      expect({ seed, cuts: r.cuts, rejects: r.rejects }).toEqual({ seed, cuts: 0, rejects: 0 });
    }
  }, 60_000);
});

describe('suavização de correções (F1, opção A)', () => {
  it('correção de até 2 tiles nunca produz quadro acima de 2× a caminhada', () => {
    expect(blendMs(0.1)).toBe(BLEND_MS);
    expect(blendMs(0.64)).toBeCloseTo(266.7, 0);
    const map = new TileMap(40, 40);
    const d = keyCode(1, 0);
    for (const c of [0.05, 0.21, 0.25, 0.64, 0.9, 1.5, 1.99]) {
      // anda; chega uma troca "atrasada" que desloca a posição desenhada em c (contra o movimento)
      const r = new RemoteAvatar(map, { kind: 'key', p: { x: 10, y: 20 }, t0: 0, d }, 'SE');
      let prev = r.pos(1000);
      const at = 1000;
      const now = r.pos(at);
      r.set({ kind: 'key', p: { x: now.x - c / Math.SQRT2, y: now.y + c / Math.SQRT2 }, t0: at - 1, d }, 'SE', at);
      let maxStep = 0;
      for (let t = at; t <= at + 1500; t += 1000 / 60) {
        const p = r.pos(t);
        maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.y - prev.y));
        prev = p;
      }
      expect({ c, ok: maxStep <= (2 * 3.2) / 60 + 1e-9 }).toEqual({ c, ok: true });
    }
  });
});
