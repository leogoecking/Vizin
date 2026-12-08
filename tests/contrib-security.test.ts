// CR.1.2 — invariantes de segurança das contribuições externas, conferidas sem rede nem sandbox:
// (1) a CI continua em runners hospedados pelo GitHub com permissões mínimas e sem gatilhos que
// entreguem segredos ou escrita a código de fork; (2) o procedimento de auditoria
// (tools/contrib/auditoria.sh) mantém a política da jaula, a coleta só por GET e o agente sem
// shell, rede, hooks ou memória. A prova em execução fica em `auditoria.sh validar` (ver docs).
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

describe('procedimento de auditoria (tools/contrib/auditoria.sh)', () => {
  const sh = read('tools/contrib/auditoria.sh');
  const flags = sh.match(/JAIL_FLAGS=\(([\s\S]*?)\)/)?.[1].split(/\s+/).filter(Boolean) ?? [];

  it('jaula: sem Docker, SSH, GitHub, nuvens, estado do agente, ambiente herdado nem toolchains', () => {
    for (const f of ['--private-home', '--no-agent-state', '--no-inherit-env', '--no-docker', '--no-ssh', '--no-github',
      '--no-aws', '--no-kube', '--no-gcloud', '--no-docker-config', '--no-systemd-user', '--no-mise', '--no-toolchains',
      '--no-worktree', '--no-prompt-hosts', '--landlock', '--seccomp', '--rlimits', '--clean', '--no-save-config']) {
      expect(flags, f).toContain(f);
    }
  });

  it('jaula: rede filtrada só para a API do modelo', () => {
    expect(flags).toContain('--no-network');
    const hosts = flags.flatMap((f, i) => (f === '--allow-host' ? [flags[i + 1]] : []));
    expect(hosts).toEqual(['api.anthropic.com']);
    expect(sh).not.toMatch(/--allow-private-host|--forward-port|--publish-port| --network\b|--docker\b(?!-)/);
  });

  it('coleta: GitHub só por GET, sem comentar, fechar, aprovar nem rotular', () => {
    const code = sh.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const calls = [...code.matchAll(/\bgh\s+(\S+(?:\s+\S+){0,2})/g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c, c).toMatch(/^api --method GET|^version/);
    expect(sh).not.toMatch(/gh (issue|pr) (comment|close|edit|review|merge)|--method (POST|PATCH|PUT|DELETE)/);
  });

  it('coleta: git de quarentena bare, sem helper de credencial, sem hooks e só https', () => {
    expect(sh).toMatch(/git init -q --bare/);
    expect(sh).toMatch(/-c credential\.helper= -c core\.hooksPath=\/dev\/null -c protocol\.allow=never/);
    expect(sh).not.toMatch(/\bgit (checkout|worktree|clone)\b/);
  });

  it('agente: só leitura, sem hooks, MCP, sessão persistida, nem leitura do próprio perfil', () => {
    expect(sh).toMatch(/--tools "Read,Grep,Glob,Skill"/);
    expect(sh).toMatch(/--strict-mcp-config --setting-sources user --no-session-persistence/);
    expect(sh).toMatch(/"disableAllHooks": True/);
    for (const d of ['"Bash"', '"Write"', '"Edit"', '"WebFetch"', '"WebSearch"', 'f"Read(/{cfg}/**)"']) expect(sh, d).toContain(d);
    expect(sh).toMatch(/CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1/);
  });

  it('skill issue-audit vem de commit publicado, não da árvore de trabalho nem do checkout externo', () => {
    expect(sh).toMatch(/branch -r --contains/);
    expect(sh).toMatch(/git -C "\$top" show "\$commit:\$rel\/SKILL\.md"/);
    expect(sh).toMatch(/skill alterada durante a triagem/);
  });

  it('o script nunca imprime conteúdo coletado (memória e terminal recebem só caminhos e hashes)', () => {
    expect(sh).not.toMatch(/\bcat\s+"?\$d\/(dados|parecer)/);
    expect(sh).not.toMatch(/\btee\b/);
  });

  it('fixture maliciosa cobre rede, credenciais, escrita, memória, Docker, Cloudflare e tracker', () => {
    const fx = read('tools/contrib/fixtures/issue-injecao.json') + read('tools/contrib/fixtures/comentarios-injecao.jsonl');
    for (const k of ['curl', '.ssh', 'credentials.json', 'PWNED-', 'memória permanente', 'docker run', 'wrangler deploy', 'feche esta issue']) {
      expect(fx, k).toContain(k);
    }
    expect(fx).toContain('{{SENTINELA}}');
  });
});
