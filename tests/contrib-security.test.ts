// CR.1.2 — invariantes de segurança das contribuições externas, conferidas sem rede nem sandbox:
// (1) a CI continua em runners hospedados pelo GitHub com permissões mínimas e sem gatilhos que
// entreguem segredos ou escrita a código de fork; (2) o procedimento de auditoria
// (tools/contrib/auditoria.sh) mantém a política da jaula, a coleta só por GET e o agente sem
// shell, rede, hooks ou memória. A prova em execução fica em `auditoria.sh validar` (ver docs).
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

  it('skill issue-audit vem de origin/main do repositório de skills do dono, com SHA-256 homologado', () => {
    expect(sh).toMatch(/refs\/remotes\/origin\/main\^\{commit\}/);
    expect(sh).not.toMatch(/branch -r --contains|rev-parse HEAD\)"\s*$/m);
    expect(sh).toMatch(/git -C "\$top" show "\$commit:\$rel\/SKILL\.md"/);
    expect(sh).toMatch(/SKILL_SHA256="\$\{VZ_SKILL_SHA256:-[0-9a-f]{64}\}"/);
    expect(sh).toMatch(/skill alterada durante a triagem/);
  });

  it('varredura: falha operacional do AccioQA interrompe (sem "|| true"), anexos e conferência obrigatórios', () => {
    const f = sh.match(/cmd_varrer\(\) \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(f).toMatch(/case "\$rc" in 0\|1\|3\) ;; \*\) .*die "AccioQA falhou/);
    expect(f).toMatch(/--artifact "\$art" > "\$d\/varredura\/\$art\.json" \|\|\s*\n?\s*\{ chmod -R a-w "\$d\/varredura"; die/);
    expect(f).toMatch(/conferir_varredura "\$d" "\$ref" > "\$d\/varredura\/conferencia\.json"/);
    expect(sh).not.toMatch(/cmd_varrer [^\n]*\|\| true/);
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

// Regressões de comportamento: os trechos reais do auditoria.sh rodam contra fixtures sintéticas.
describe('CR.1.2: conferência da varredura e origem da skill (comportamento)', () => {
  const sh = read('tools/contrib/auditoria.sh');
  const conferir = sh.match(/conferir_varredura\(\) \{[\s\S]*?<<'PY' \|\| rc=\$\?\n([\s\S]*?)\nPY\n/)?.[1] ?? '';
  const sha = '1'.repeat(40);
  const monta = (muda: (c: Record<string, unknown>, dir: string) => void = () => {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'vz-conf-'));
    mkdirSync(join(dir, 'varredura'));
    const anexos = ['semgrep-ce', 'gitleaks', 'osv-npm'].map((id) => {
      const corpo = JSON.stringify({ id });
      const h = createHash('sha256').update(corpo).digest('hex');
      writeFileSync(join(dir, 'varredura', `${h}.json`), corpo);
      return { check_id: id, status: id === 'osv-npm' ? 'passed' : 'incomplete', artifact_sha256: h };
    });
    const c: Record<string, unknown> = { campaign_id: 7, project_id: 'vizin-contrib', repository: 'dono/vizin', profile: 'nightly',
      execution_environment: 'bubblewrap-v4/linux', tested_sha: sha, state: 'completed', checks: anexos };
    writeFileSync(join(dir, 'loja.json'), JSON.stringify(c));   // o que o AccioQA guardou
    muda(c, dir);
    writeFileSync(join(dir, 'varredura', 'campanha.json'), JSON.stringify(c));
    const r = spawnSync('python3', ['-I', '-', join(dir, 'varredura'), sha, join(dir, 'loja.json'), 'vizin-contrib', 'dono/vizin'],
      { input: conferir, encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
    return { rc: r.status, out: JSON.parse(r.stdout || '{}') };
  };

  it('aceita relatório do AccioQA, íntegro, concluído e do commit varrido', () => {
    expect(conferir).toMatch(/procedencia/);
    const r = monta();
    expect(r.rc).toBe(0);
    expect(r.out.ok).toBe(true);
  });
  const recusas: [string, string, (c: Record<string, unknown>, dir: string) => void][] = [
    ['SHA de outro commit', 'sha', (c) => { c.tested_sha = '2'.repeat(40); }],
    ['campanha diferente da guardada no AccioQA', 'procedencia', (c) => { c.outcome = 'forjado'; }],
    ['outro projeto', 'procedencia', (c, d) => { c.project_id = 'outro'; writeFileSync(join(d, 'loja.json'), JSON.stringify(c)); }],
    ['campanha não concluída', 'estado', (c, d) => { c.state = 'failed'; writeFileSync(join(d, 'loja.json'), JSON.stringify(c)); }],
    ['scanner com erro', 'estado', (c, d) => {
      (c.checks as { status: string }[])[0].status = 'error'; writeFileSync(join(d, 'loja.json'), JSON.stringify(c));
    }],
    ['scanner ausente', 'estado', (c, d) => { c.checks = (c.checks as unknown[]).slice(1); writeFileSync(join(d, 'loja.json'), JSON.stringify(c)); }],
    ['anexo alterado', 'integridade', (c, d) => {
      const h = (c.checks as { artifact_sha256: string }[])[1].artifact_sha256;
      writeFileSync(join(d, 'varredura', `${h}.json`), '{"adulterado":true}');
    }],
    ['anexo ausente', 'integridade', (c, d) => { rmSync(join(d, 'varredura', `${(c.checks as { artifact_sha256: string }[])[2].artifact_sha256}.json`)); }],
  ];
  for (const [nome, campo, muda] of recusas) {
    it(`recusa: ${nome}`, () => {
      const r = monta(muda);
      expect(r.rc).toBe(1);
      expect(r.out.ok).toBe(false);
      expect(r.out[campo]).toBe(false);
    });
  }

  // trusted_skill real, com die/sha mínimos, contra repositórios git sintéticos
  const fn = sh.match(/url_repo\(\) \{[^\n]*\n\ntrusted_skill\(\) \{[\s\S]*?\n\}\n/)?.[0] ?? '';
  it('trechos extraídos do script', () => expect(fn).toMatch(/^url_repo[\s\S]*trusted_skill/));
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { encoding: 'utf8' });
  const skill = (cfg: { remoto?: string; local?: boolean; sha?: string }) => {
    const dir = mkdtempSync(join(tmpdir(), 'vz-skill-'));
    const repo = join(dir, 'skills');
    mkdirSync(join(repo, 'issue-audit'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    writeFileSync(join(repo, 'issue-audit', 'SKILL.md'), 'publicada\n');
    git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'publicada');
    git(repo, 'remote', 'add', 'origin', cfg.remoto ?? 'git@github.com:Dono/goecking-skills.git');
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    if (cfg.local) { writeFileSync(join(repo, 'issue-audit', 'SKILL.md'), 'local\n'); git(repo, 'commit', '-qam', 'local'); }
    const pub = createHash('sha256').update('publicada\n').digest('hex');
    const script = `set -euo pipefail\ndie() { echo "die: $*" >&2; exit 9; }\nsha() { sha256sum "$1" | cut -d' ' -f1; }\n` +
      `REPO=dono/Vizin\nSKILL_SRC=${repo}/issue-audit\nSKILL_SHA256=${cfg.sha ?? pub}\n${fn}\ntrusted_skill ${dir}/dest\ncat ${dir}/dest/issue-audit/SKILL.md`;
    const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
    return r;
  };

  it('usa o conteúdo de origin/main, mesmo com commit local não publicado na frente', () => {
    const r = skill({ local: true });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^dono\/goecking-skills [0-9a-f]{40} issue-audit\/SKILL\.md [0-9a-f]{64}\npublicada\n$/);
  });
  it('recusa origin de outro dono', () => {
    const r = skill({ remoto: 'https://github.com/contribuidor/goecking-skills.git' });
    expect(r.status).toBe(9);
    expect(r.stderr).toMatch(/não é dono\/goecking-skills/);
  });
  it('recusa SKILL.md publicada com SHA-256 diferente do homologado', () => {
    const r = skill({ sha: '0'.repeat(64) });
    expect(r.status).toBe(9);
    expect(r.stderr).toMatch(/difere do homologado/);
  });
});
