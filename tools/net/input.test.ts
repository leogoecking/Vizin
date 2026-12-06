// Evidência do achado do staging (movimentação repetitiva → 4008) e do controle de frequência.
// Matriz: 4 padrões de entrada × 50/150/250 ms ± 50 × 3 sementes × 120 s, ANTES (sem controle,
// reprodução) e DEPOIS; mais reconexão no meio da rajada. Resultado LOCAL (simulação).
// Uso: npm run net:input  → docs/evidence/p1.0/input-sim.json
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { inputRun, type InputKind, type InputRun } from './input-sim';
import { keyboardScript, latencySummary, mixedScript, twoClients } from './sim';

const KINDS: Array<[InputKind, number]> = [['wasd', 120], ['taps', 120], ['clicks', 200], ['mixed', 120]];

test('entrada rápida: antes × depois', () => {
  const pick = (r: InputRun) => {
    const { log: _log, observerCloses: _oc, ...rest } = r;
    return { ...rest, closes: r.closes.map((c) => `${c.code} ${c.reason}`) };
  };
  const rows: Array<ReturnType<typeof pick> & { mode: string; seed: number }> = [];
  for (const mode of ['antes', 'depois'] as const) {
    for (const [kind, gapMs] of KINDS) for (const base of [50, 150, 250]) for (const seed of [5, 6, 7]) {
      rows.push({ mode, seed, ...pick(inputRun({ kind, gapMs, link: { base, jitter: 50 }, seconds: 120, seed, unthrottled: mode === 'antes' })) });
    }
    for (const base of [50, 150, 250]) {
      rows.push({ mode, seed: 6, ...pick(inputRun({ kind: 'mixed', gapMs: 150, link: { base, jitter: 50 }, seconds: 90, seed: 6, reconnectAt: 40_000, unthrottled: mode === 'antes' })), kind: 'mixed' });
    }
  }
  const sum = (mode: string) => {
    const rs = rows.filter((r) => r.mode === mode);
    const max = (f: (r: typeof rs[number]) => number) => rs.reduce((a, r) => Math.max(a, f(r)), 0);
    return {
      runs: rs.length,
      runsDisconnected: rs.filter((r) => r.closes.length > 0).length,
      rateLimited: rs.reduce((a, r) => a + r.rateLimited, 0),
      invalidRejects: rs.reduce((a, r) => a + r.invalidRejects, 0),
      cuts: rs.reduce((a, r) => a + r.cuts, 0),
      residualMoving: rs.filter((r) => r.residualMoving).length,
      lostStops: rs.reduce((a, r) => a + r.lostStops, 0),
      maxFinalDesync: max((r) => (Number.isFinite(r.finalDesync) ? r.finalDesync : 99)),
      maxObserverDesync: max((r) => (Number.isFinite(r.observerDesync) ? r.observerDesync : 99)),
      maxMovePerSec: max((r) => r.movePerSec),
      maxServerMovePerSecWindow: max((r) => r.serverMaxMovePerSec),
      // idade da fila ≠ resposta visual: a primeira mede quanto uma intenção antiga esperou antes de
      // ser substituída; a segunda, do input MAIS RECENTE até ele aparecer na predição
      maxQueueAgeMs: max((r) => r.maxQueueAgeMs),
      visualLatency: latencySummary(rs.map((r) => r.latencyHist), rs.reduce((a, r) => a + r.immediate, 0)),
      stopMaxLatencyMs: max((r) => r.stopMaxLatencyMs),
      supersededShare: +(rs.reduce((a, r) => a + r.supersededShare * (r.immediate + r.deferred + r.coalesced), 0) / Math.max(1, rs.reduce((a, r) => a + r.immediate + r.deferred + r.coalesced, 0))).toFixed(3),
      maxFinalLocalStopMs: max((r) => r.finalLocalStopMs),
      deferredShare: +(rs.reduce((a, r) => a + r.deferred, 0) / Math.max(1, rs.reduce((a, r) => a + r.deferred + r.immediate, 0))).toFixed(3),
    };
  };
  // jogo normal (roteiros de fluidez da P1.0): a resposta visual deve continuar 100% imediata
  const normal = [];
  for (const [name, script] of [['teclado', keyboardScript], ['teclado+clique', mixedScript]] as const) for (const base of [50, 150, 250]) {
    const r = twoClients({ seconds: 60, link: { base, jitter: 50 }, script, seed: base + name.length });
    normal.push({ script: name, base, ...latencySummary([r.a.session.stats.moveLatencyHist], r.a.session.stats.moveImmediate), deferred: r.a.session.stats.moveDeferred });
  }
  const summary = { kind: 'LOCAL (simulação determinística; RoomCore + NetSession reais; rede simulada)', antes: sum('antes'), depois: sum('depois'), jogoNormal: normal };
  mkdirSync('docs/evidence/p1.0', { recursive: true });
  writeFileSync('docs/evidence/p1.0/input-sim.json', JSON.stringify({ summary, rows }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}, 600_000);
