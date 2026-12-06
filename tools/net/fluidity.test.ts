// Varredura de fluidez em simulação determinística (RoomCore + NetSession reais, rede simulada).
// 30 sementes × 3 latências × 2 roteiros, 10 s de aquecimento + 60 s medidos, critérios da
// ADR-0004 rev. 1.2. Resultado LOCAL (simulação). Uso: npm run net:fluidity
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { keyboardScript, mixedScript, twoClients } from './sim';

const OUT = 'docs/evidence/p1.0';
const SEEDS = Number(process.env.VZ_SEEDS ?? 30);
const JITTER = 50;

test('varredura de fluidez', () => {
  type Row = { script: string; seed: number; base: number; pass: boolean; fails: string[]; m: Record<string, number> };
  const rows: Row[] = [];
  for (const [script, mk] of [['teclado', keyboardScript], ['teclado+clique', mixedScript]] as const) {
    for (const base of [50, 150, 250]) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const r = twoClients({ seconds: 60, link: { base, jitter: JITTER }, script: mk, seed: 1000 + seed });
        const f = r.fluidity;
        const lim = 2 * base + 130;
        const fails: string[] = [];
        if (f.delta > lim) fails.push(`δ* ${f.delta} > ${lim}`);
        if (f.deltaStd > 30) fails.push(`dp(δ*) ${f.deltaStd.toFixed(1)} > 30`);
        if (f.errP95 > 0.15) fails.push(`p95 ${f.errP95.toFixed(3)} > 0,15`);
        if (f.errMax > 0.4) fails.push(`máx ${f.errMax.toFixed(3)} > 0,40`);
        if (f.falseStops > 0) fails.push(`paradas falsas ${f.falseStops}`);
        if (f.jumpsPerMin > 1) fails.push(`saltos/min ${f.jumpsPerMin.toFixed(2)}`);
        if (f.convergenceMax > 300) fails.push(`convergência ${Math.round(f.convergenceMax)} ms`);
        if (r.cuts || r.rejects) fails.push(`cortes ${r.cuts} recusas ${r.rejects}`);
        if (r.msgsPerMin > 90) fails.push(`msg/min ${r.msgsPerMin.toFixed(0)}`);
        rows.push({
          script, seed, base, pass: fails.length === 0, fails,
          m: {
            delta: f.delta, deltaStd: +f.deltaStd.toFixed(1), errP95: +f.errP95.toFixed(4), errMax: +f.errMax.toFixed(4),
            falseStops: f.falseStops, jumpsPerMin: +f.jumpsPerMin.toFixed(2), convergenceMax: Math.round(f.convergenceMax),
            cuts: r.cuts, rejects: r.rejects, msgsPerMin: +r.msgsPerMin.toFixed(1),
            warmErrMax: r.warmup ? +r.warmup.errMax.toFixed(3) : 0,
          },
        });
      }
    }
  }
  // F1, opção A: picos isolados de +200 ms (300–750 ms de duração) em 40 instantes por latência.
  // Meta: ≤ 2 cortes por pico, cada ≤ 0,25 tile, 0 recusas, 0 saltos. Erro remoto e convergência
  // durante o pico são registrados (não são metas: o atraso físico de 200 ms já vale 0,64 tile).
  const spikes = [50, 150, 250].map((base) => {
    const acc = { base, runs: 0, cuts: 0, maxCutsPerSpike: 0, rejects: 0, maxSelfCorrection: 0, jumpsPerMin: 0, errMax: 0, convergenceMax: 0 };
    for (let k = 0; k < 40; k++) {
      const r = twoClients({ seconds: 30, link: { base, jitter: JITTER, spike: { at: 15_000 + k * 137, extra: 200, dur: 300 + (k % 4) * 150 } }, script: keyboardScript, seed: 9 + k });
      acc.runs++; acc.cuts += r.cuts; acc.maxCutsPerSpike = Math.max(acc.maxCutsPerSpike, r.cuts); acc.rejects += r.rejects - r.cuts;
      acc.maxSelfCorrection = Math.max(acc.maxSelfCorrection, +(r.selfCorrections?.maxCorrection ?? 0).toFixed(3));
      acc.jumpsPerMin = Math.max(acc.jumpsPerMin, +r.fluidity.jumpsPerMin.toFixed(2));
      acc.errMax = Math.max(acc.errMax, +r.fluidity.errMax.toFixed(3));
      acc.convergenceMax = Math.max(acc.convergenceMax, Math.round(r.fluidity.convergenceMax));
    }
    return { ...acc, pass: acc.maxCutsPerSpike <= 2 && acc.rejects === 0 && acc.maxSelfCorrection <= 0.25 && acc.jumpsPerMin === 0 };
  });
  const by = (k: (r: Row) => string) => {
    const g: Record<string, { pass: number; total: number }> = {};
    for (const r of rows) { const key = k(r); (g[key] ??= { pass: 0, total: 0 }).total++; if (r.pass) g[key].pass++; }
    return g;
  };
  const max = (f: (r: Row) => number) => Math.max(...rows.map(f));
  const summary = {
    kind: 'LOCAL (simulação determinística; RoomCore + NetSession reais; rede simulada com ordem preservada)',
    scenarios: rows.length, passed: rows.filter((r) => r.pass).length,
    byScript: by((r) => r.script), byLatency: by((r) => `${r.base} ms`),
    worst: {
      errP95: max((r) => r.m.errP95), errMax: max((r) => r.m.errMax), deltaStd: max((r) => r.m.deltaStd),
      falseStops: max((r) => r.m.falseStops), jumpsPerMin: max((r) => r.m.jumpsPerMin), cuts: max((r) => r.m.cuts), rejects: max((r) => r.m.rejects),
      msgsPerMin: max((r) => r.m.msgsPerMin), warmupErrMax: max((r) => r.m.warmErrMax),
    },
    failures: rows.filter((r) => !r.pass).map((r) => ({ script: r.script, seed: r.seed, base: r.base, fails: r.fails })),
    spikes,
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/fluidity-sim.json`, JSON.stringify({ summary, rows }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}, 600_000);
