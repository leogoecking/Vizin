// Sobe `wrangler dev` (workerd local) para testes de integração e carga. O segredo é gerado
// aleatoriamente a cada execução (só existe na memória deste processo e do wrangler) e o estado
// do Durable Object vai para um diretório temporário.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export interface DevServer { url: string; origin: string; secret: string; stop(): Promise<void>; restart(): Promise<number>; log: string[]; /** estado local (DO + D1) */ persistDir: string }

/** Modo sessão (P1.2a): D1 local com as migrations aplicadas e AUTH_MODE=session. */
export interface AuthOpts { signup?: boolean; dailyCap?: number; netHourlyCap?: number; /** A0: liga POST /api/admin com ADMIN_SECRET = `adm-<segredo>` */ admin?: boolean }

/**
 * CR.1.5: outra configuração (ex.: wrangler.test.jsonc, ambiente `test`) com as variáveis dela; só
 * as `vars` dadas aqui entram por `--var` (valores sintéticos). Pronto = qualquer resposta HTTP no
 * health (o ambiente pode recusar com 403/503 por desenho).
 */
export interface ConfigOpts { file: string; env: string; vars?: Record<string, string>; migrate?: boolean }

export async function startDevServer(port: number, opts: { probes?: boolean; capacity?: number; logLevel?: 'info' | 'log'; auth?: AuthOpts; config?: ConfigOpts } = {}): Promise<DevServer> {
  const secret = randomBytes(32).toString('base64url');
  const persist = mkdtempSync(join(tmpdir(), 'vizin-wrangler-'));
  const log: string[] = [];
  const cfg = opts.config;
  const target = cfg ? ['-c', cfg.file, '--env', cfg.env] : ['--env='];
  const args = cfg ? [
    'wrangler', 'dev', ...target, '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist,
    ...Object.entries(cfg.vars ?? {}).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
    '--show-interactive-dev-session=false', '--log-level', opts.logLevel ?? 'info',
  ] : [
    'wrangler', 'dev', '--env=', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist,
    '--var', `STAGING_ADMISSION_SECRET:${secret}`, '--var', `DEV_PROBES:${opts.probes === false ? '0' : '1'}`,
    ...(opts.capacity ? ['--var', `ROOM_CAPACITY:${opts.capacity}`] : []),
    ...(opts.auth ? [
      '--var', 'AUTH_MODE:session', '--var', `AUTH_SECRET:${secret}`, '--var', `SIGNUP_ENABLED:${opts.auth.signup === false ? '0' : '1'}`,
      ...(opts.auth.dailyCap !== undefined ? ['--var', `SIGNUP_DAILY_CAP:${opts.auth.dailyCap}`] : []),
      ...(opts.auth.netHourlyCap !== undefined ? ['--var', `SIGNUP_NET_HOURLY_CAP:${opts.auth.netHourlyCap}`] : []),
      ...(opts.auth.admin ? ['--var', `ADMIN_SECRET:adm-${secret}`] : []),
    ] : []),
    '--show-interactive-dev-session=false', '--log-level', opts.logLevel ?? 'info', // 'log' inclui o console.log do Worker
  ];
  const onData = (d: Buffer) => { for (const line of d.toString().split('\n')) if (line.trim()) log.push(line.replaceAll(secret, '<segredo>')); };
  const url = `http://127.0.0.1:${port}`;
  const launch = async (): Promise<ChildProcess> => {
    // grupo de processos próprio: npx → wrangler → workerd morrem juntos (SIGTERM no npx sozinho
    // não alcança o workerd em alguns ambientes, como a CI, e deixa um servidor órfão na porta)
    const child = spawn('npx', args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`wrangler dev saiu (${child.exitCode}):\n${log.slice(-20).join('\n')}`);
      try { const r = await fetch(`${url}/api/health`); if (r.ok || (cfg && r.status < 600)) break; } catch { /* ainda subindo */ }
      if (Date.now() > deadline) { try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* */ } throw new Error(`wrangler dev não respondeu:\n${log.slice(-20).join('\n')}`); }
      await new Promise((r) => setTimeout(r, 300));
    }
    return child;
  };
  const signal = (c: ChildProcess, sig: NodeJS.Signals) => {
    try { if (c.pid) process.kill(-c.pid, sig); } catch { /* grupo já encerrado */ }
  };
  const kill = async (c: ChildProcess) => {
    signal(c, 'SIGTERM');
    for (let i = 0; i < 30 && c.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    signal(c, 'SIGKILL');
    // a porta precisa ficar livre antes de subir de novo
    for (let i = 0; ; i++) {
      try { await fetch(`${url}/api/health`); } catch { break; }
      if (i >= 50) throw new Error(`porta ${port} continua ocupada após encerrar o wrangler dev`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  // a porta precisa estar livre: um servidor órfão de outra execução responderia ao health
  // com outro segredo e todos os tokens seriam recusados
  try { await fetch(`${url}/api/health`); throw new Error(`porta ${port} ocupada (servidor órfão?)`); }
  catch (e) { if ((e as Error).message.startsWith('porta')) throw e; }
  if (opts.auth || cfg?.migrate) {
    // D1 local (Miniflare) no mesmo diretório de estado: cria as tabelas pelas migrations reais
    const m = spawnSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', ...target, '--persist-to', persist],
      { encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
    if (m.status !== 0) throw new Error(`migrations do D1 local falharam:\n${m.stdout}\n${m.stderr}`);
  }
  let child = await launch();
  return {
    url, origin: 'http://localhost:5173', secret, log, persistDir: persist,
    async stop() {
      await kill(child);
      rmSync(persist, { recursive: true, force: true });
    },
    /** Simula um deploy: derruba o runtime (todas as conexões caem) e sobe de novo com o mesmo estado. Devolve ms fora do ar. */
    async restart() {
      const t = Date.now();
      await kill(child);
      child = await launch();
      return Date.now() - t;
    },
  };
}
