// Invariantes da CI pública, independentes da infraestrutura privada de auditoria.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const workflows = readdirSync('.github/workflows').filter((f) => /\.ya?ml$/.test(f));
const read = (f: string) => readFileSync(f, 'utf8');

describe('CI: runners hospedados e permissões mínimas', () => {
  it('existe ao menos um workflow e todos foram examinados', () => {
    expect(workflows.length).toBeGreaterThan(0);
  });

  for (const f of workflows) {
    const src = read(`.github/workflows/${f}`);
    it(`${f}: sem gatilhos privilegiados para código de fork`, () => {
      expect(src).not.toMatch(/pull_request_target|workflow_run|issue_comment|issues:|discussion/);
    });
    it(`${f}: token só de leitura (no topo e em cada job)`, () => {
      expect(src).toMatch(/^permissions:\n {2}contents: read\n(?! )/m);
      const grants = [...src.matchAll(/^\s+(\w[\w-]*): (write|read|none)\s*$/gm)].map((m) => `${m[1]}: ${m[2]}`);
      expect(grants.filter((g) => g.endsWith('write'))).toEqual([]);
      expect(src).not.toMatch(/permissions: write-all|permissions: read-all/);
    });
    it(`${f}: só runners hospedados pelo GitHub`, () => {
      const runners = [...src.matchAll(/runs-on:\s*(.+)/g)].map((m) => m[1].trim());
      expect(runners.length).toBeGreaterThan(0);
      for (const r of runners) expect(r, r).toMatch(/^(ubuntu|windows|macos)-[\w.]+$/);
      expect(src).not.toMatch(/self-hosted/);
    });
    it(`${f}: actions fixadas por SHA e checkout sem credencial persistida`, () => {
      const uses = [...src.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
      for (const u of uses) expect(u, u).toMatch(/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/);
      if (uses.some((u) => u.startsWith('actions/checkout@'))) expect(src).toMatch(/persist-credentials: false/);
    });
    it(`${f}: nenhum segredo do repositório exposto aos passos`, () => {
      expect(src).not.toMatch(/\$\{\{\s*secrets\./);
    });
  }
});
