// npm run net:feel — sensação do movimento: referência offline × multiplayer (simulação local).
// VZ_FEEL_OUT: arquivo de saída (padrão docs/evidence/p1.0/movement-feel.json).
import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { FEEL_KINDS, FEEL_LINKS, feelRun, feelSummary, type FeelRun } from './feel';

test('sensação: offline × multiplayer', () => {
  const rows: FeelRun[] = [];
  for (const kind of FEEL_KINDS) for (const link of FEEL_LINKS) for (const seed of [1, 2]) rows.push(feelRun(kind, link, seed));
  const out = process.env.VZ_FEEL_OUT ?? 'docs/evidence/p1.0/movement-feel.json';
  writeFileSync(out, JSON.stringify({
    kind: 'LOCAL (simulação determinística; World offline × NetSession + RoomCore reais; rede simulada)',
    links: FEEL_LINKS, seconds: 40, summary: feelSummary(rows), rows,
  }, null, 2) + '\n');
}, 600_000);
