// Frota de bots em TEMPO VIRTUAL (SIMULAÇÃO): RoomCore + NetSession reais, o mesmo comportamento
// dos bots de carga (tools/net/bots.ts), 15 min por semente em ~1 min de relógio. Encontrou o
// achado F6 (posição autoritativa dentro da quina → recusas de cliente honesto), invisível nos
// testes curtos. Uso: npm run net:fleet  (N, MIN, SEEDS, LAT, JIT no ambiente)
import { expect, test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Sim, SimClient, rng } from './sim';
import { keyCode, KEY_NONE } from '../../src/core/motion';
import { scene } from '../../server/src/room/factory';

const DIRS = [keyCode(1, 0), keyCode(-1, 0), keyCode(0, 1), keyCode(0, -1), keyCode(1, 1), keyCode(-1, -1), keyCode(1, -1), keyCode(-1, 1)];

test('frota virtual', () => {
  const rows: Array<{ seed: number; rejects: number; cuts: number }> = [];
  const N = Number(process.env.N ?? 30), MIN = Number(process.env.MIN ?? 15), SEEDS = Number(process.env.SEEDS ?? 3);
  const found: unknown[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const sim = new Sim(seed);
    const r = rng(seed);
    const cs: SimClient[] = [];
    const lastIn = new Map<string, string[]>();
    const msg = sim.room.message.bind(sim.room);
    sim.room.message = (c, text) => { const id = (c as unknown as { att: { id: string } }).att?.id ?? '?'; const a = lastIn.get(id) ?? []; a.push(text); if (a.length > 3) a.shift(); lastIn.set(id, a); return msg(c, text); };
    for (let i = 0; i < N; i++) {
      const c = new SimClient(sim, `bot-${i}`, { base: Number(process.env.LAT ?? 1), jitter: Number(process.env.JIT ?? 1) }, seed * 100 + i, (i * 7919) % 5000);
      const on = c.session.onText.bind(c.session);
      c.session.onText = (t: string) => {
        if (t.startsWith('{"t":"move.reject"') && !t.includes('"cut":true')) {
          found.push({ seed, id: c.id, reason: JSON.parse(t).reason, srv: JSON.parse(t).m, sent: (lastIn.get(c.id) ?? []).slice(-2) });
        }
        on(t);
      };
      cs.push(c);
      sim.at(i * 150, () => c.connect());
    }
    const plans = cs.map(() => ({ until: 4000 + r() * 3000, moving: false }));
    const end = MIN * 60_000;
    const step = (): void => {
      if (sim.t + 16 <= end) sim.at(sim.t + 16, step);
      {
        for (let i = 0; i < N; i++) {
          const b = cs[i]; const plan = plans[i];
          b.session.tick();
          if (b.session.self && sim.t >= plan.until) {
            plan.moving = !plan.moving;
            if (plan.moving) {
              plan.until = sim.t + 2000 + r() * 6000;
              if (r() < 0.4) { if (!b.session.click({ x: Math.floor(r() * scene.map.width), y: Math.floor(r() * scene.map.height) })) b.session.key(DIRS[Math.floor(r() * 8)]); }
              else b.session.key(DIRS[Math.floor(r() * 8)]);
            } else { plan.until = sim.t + 5000 * (0.4 + r() * 1.2); b.session.key(KEY_NONE); }
          } else if (plan.moving && b.session.self?.predictor.m.kind === 'key' && r() < 0.01) b.session.key(DIRS[Math.floor(r() * 8)]);
        }
      }
    };
    sim.at(0, step);
    sim.run(end);
    const rej = cs.reduce((a, c) => a + c.session.stats.rejects, 0), cuts = cs.reduce((a, c) => a + c.session.stats.cuts, 0);
    console.log(`seed ${seed}: rejects ${rej} cuts ${cuts}`);
    rows.push({ seed, rejects: rej, cuts });
  }
  for (const f of found.slice(0, 6)) console.log(JSON.stringify(f));
  mkdirSync('docs/evidence/p1.0', { recursive: true });
  writeFileSync(`docs/evidence/p1.0/fleet-sim${process.env.LAT ? `-lat${process.env.LAT}` : ''}.json`, JSON.stringify({
    kind: 'SIMULAÇÃO (tempo virtual; RoomCore + NetSession reais)', bots: N, minutesPerSeed: MIN,
    link: { base: Number(process.env.LAT ?? 1), jitter: Number(process.env.JIT ?? 1) }, rows, rejectSamples: found.slice(0, 6),
  }, null, 2) + '\n');
  expect(found).toHaveLength(0);
}, 1_800_000);
