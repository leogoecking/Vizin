import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('migra D1 local com contas de teste e apaga as dependências em cascata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vizin-guest-migration-'));
  const run = (args: string[]) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--env=', '--persist-to', dir, '--json', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' },
  });
  try {
    run(['--file', 'server/migrations/0001_identidade.sql']);
    run(['--command', "INSERT INTO users VALUES ('u_test', 'teste', 'teste', 'active', 1, 'test', 1, 1); INSERT INTO sessions VALUES ('hash', 'u_test', 1, 2, 1, NULL); INSERT INTO looks VALUES ('u_test', '{}', 1, 1, '', 0)"]);
    run(['--file', 'server/migrations/0002_visitantes.sql']);
    const result = JSON.parse(run(['--command', 'SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM sessions) AS sessions, (SELECT COUNT(*) FROM looks) AS looks'])) as Array<{ results: Array<Record<string, number>> }>;
    expect(result[0].results[0]).toEqual({ users: 0, sessions: 0, looks: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
