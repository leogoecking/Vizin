// CR.1.6 — o próprio Wrangler (não só a trava) recusa publicar um ambiente remoto a partir dos
// arquivos versionados: o wrangler.jsonc (só desenvolvimento, `"env": {}`) não tem `staging` nem
// `test`, e o erro sai no processamento da configuração, antes de qualquer acesso à rede. Não usa
// conta nem credencial; `--dry-run` e `--outdir` temporário por segurança.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url);
const wrangler = (args: string[]) => {
  const out = mkdtempSync(join(tmpdir(), 'vz-wr-'));
  try {
    return spawnSync(`${root.pathname}node_modules/.bin/wrangler`, [...args, '--dry-run', '--outdir', out], {
      cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', WRANGLER_SEND_METRICS: 'false', CI: '1' },
    });
  } finally { rmSync(out, { recursive: true, force: true }); }
};

describe('CR.1.6: Wrangler sem a cópia local', () => {
  for (const env of ['staging', 'test']) {
    it(`\`wrangler deploy --env ${env}\` contra o wrangler.jsonc é recusado na configuração`, () => {
      const r = wrangler(['deploy', '--env', env]);
      expect(r.status).toBe(1);
      expect(r.stdout + r.stderr).toContain(`No environment found in configuration with name "${env}"`);
      expect(r.stdout + r.stderr).not.toContain('Total Upload');
    });
  }
});
