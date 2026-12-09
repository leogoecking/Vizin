// CR.1.5 — trava do ambiente `test`: confere o isolamento ANTES de qualquer comando remoto
// (`npm run deploy:test`, `npm run db:migrate:test`). Recusa (código 1) se:
// - o comando não foi confirmado (VZ_CONFIRM=vizin-test) ou CLOUDFLARE_ENV aponta outro ambiente;
// - wrangler.test.jsonc não é o ambiente isolado esperado (nome, D1, DO, Access, cadastro, URLs);
// - qualquer recurso coincide com o da alpha (wrangler.jsonc local, inclusive a configuração privada).
// Só lê os dois arquivos de configuração; nunca .dev.vars, secrets ou credenciais, e nunca imprime
// ids de recursos. Roda com `node` (tipos removidos nativamente), sem dependências.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TEST_NAME = 'vizin-test';
export const TEST_DB = 'vizin-test';
/** Prefixo dos ids-marcadores (não são de conta nenhuma): o deploy exige o id real. */
export const PLACEHOLDER = '00000000-0000-4000-8000-';
/** Worker da alpha pública: nunca alvo deste ambiente. */
export const ALPHA = 'colai';
export const REQUIRED_SECRETS = ['AUTH_SECRET', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD'];
/** Nunca em `vars` (ficariam no repositório e no painel em claro). */
const SECRET_NAMES = ['AUTH_SECRET', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'ADMIN_SECRET', 'TURNSTILE_SECRET', 'STAGING_ADMISSION_SECRET', 'CHAT_FILTER_TERMS'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** JSON com comentários (// e /* *\/) e vírgulas finais, como o Wrangler aceita. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

type Obj = Record<string, any>;
export type Mode = 'config' | 'deploy';
export interface GuardInput {
  /** wrangler.test.jsonc já interpretado */
  test: unknown;
  /** wrangler.jsonc (alpha) já interpretado, se existir */
  alpha?: unknown;
  /** variáveis de ambiente do processo (só as que a trava consulta) */
  env?: Record<string, string | undefined>;
  /** 'config' (testes, CI): aceita o id-marcador e dispensa a confirmação; 'deploy': tudo. */
  mode: Mode;
}

/** Recursos (nome de Worker e D1) de todos os ambientes de um arquivo. */
function resources(cfg: Obj | undefined): { names: Set<string>; dbs: Set<string> } {
  const names = new Set<string>();
  const dbs = new Set<string>();
  if (!cfg || typeof cfg !== 'object') return { names, dbs };
  const scopes: Obj[] = [cfg, ...Object.values((cfg.env ?? {}) as Obj)];
  for (const s of scopes) {
    if (typeof s?.name === 'string') names.add(s.name);
    for (const d of (s?.d1_databases ?? []) as Obj[]) {
      if (typeof d?.database_name === 'string') dbs.add(`name:${d.database_name}`);
      if (typeof d?.database_id === 'string') dbs.add(`id:${d.database_id.toLowerCase()}`);
      if (typeof d?.preview_database_id === 'string') dbs.add(`id:${d.preview_database_id.toLowerCase()}`);
    }
  }
  return { names, dbs };
}

/** Confere um escopo (nível de cima ou env.test) do arquivo do ambiente. */
function checkScope(where: string, s: Obj | undefined, input: GuardInput, alpha: ReturnType<typeof resources>): string[] {
  const e: string[] = [];
  const bad = (m: string) => e.push(`${where}: ${m}`);
  if (!s || typeof s !== 'object') { bad('ausente'); return e; }
  if (s.name !== TEST_NAME) bad(`o Worker deve se chamar "${TEST_NAME}"`);
  if (typeof s.name === 'string' && (s.name === ALPHA || alpha.names.has(s.name))) bad('o nome do Worker coincide com um Worker da alpha');
  if (s.workers_dev !== true) bad('workers_dev deve ser true (a aplicação do Access protege o hostname *.workers.dev)');
  if (s.preview_urls !== false) bad('preview_urls deve ser false (prévias têm outro hostname, fora do Access)');
  for (const k of ['route', 'routes']) if (s[k] !== undefined) bad(`"${k}" não é permitido (só o hostname workers.dev, protegido pelo Access)`);
  // Durable Object: o namespace é do Worker; basta o binding e a migration próprios
  const dos = (s.durable_objects?.bindings ?? []) as Obj[];
  if (dos.length !== 1 || dos[0]?.name !== 'ROOM' || dos[0]?.class_name !== 'RoomDO' || dos[0]?.script_name !== undefined) bad('durable_objects deve ter só ROOM → RoomDO deste Worker (sem script_name)');
  const mig = (s.migrations ?? []) as Obj[];
  if (!mig.some((m) => (m?.new_sqlite_classes ?? []).includes('RoomDO'))) bad('migrations deve criar RoomDO com SQLite (plano gratuito)');
  // D1 exclusivo
  const d1 = (s.d1_databases ?? []) as Obj[];
  if (d1.length !== 1) bad('d1_databases deve ter exatamente um banco (DB)');
  const db = d1[0] ?? {};
  if (db.binding !== 'DB') bad('o binding do D1 deve ser DB');
  if (db.database_name !== TEST_DB) bad(`o D1 deve se chamar "${TEST_DB}"`);
  if (db.migrations_dir !== 'server/migrations') bad('migrations_dir deve ser server/migrations (as mesmas da alpha)');
  if (db.preview_database_id !== undefined) bad('preview_database_id não é permitido');
  const id = typeof db.database_id === 'string' ? db.database_id.toLowerCase() : '';
  if (!UUID.test(id)) bad('database_id ausente ou fora do formato UUID');
  else if (id.startsWith(PLACEHOLDER) && input.mode === 'deploy') bad('database_id ainda é o marcador: crie o D1 (procedimento §3) e troque o id');
  if (alpha.dbs.has(`name:${db.database_name}`)) bad('o nome do D1 coincide com um banco da alpha');
  if (id && alpha.dbs.has(`id:${id}`)) bad('o database_id coincide com um banco da alpha');
  // variáveis
  const v = (s.vars ?? {}) as Obj;
  const want: Record<string, string> = { AUTH_MODE: 'session', ACCESS_REQUIRED: '1', DEV_PROBES: '0', ALLOWED_ORIGINS: '', MP_ENABLED: '1' };
  for (const [k, val] of Object.entries(want)) if (v[k] !== val) bad(`vars.${k} deve ser "${val}"`);
  const signupOk = v.SIGNUP_ENABLED === '0' || (v.SIGNUP_ENABLED === '1' && input.env?.VZ_TEST_SIGNUP === 'autorizado');
  if (!signupOk) bad('vars.SIGNUP_ENABLED deve ser "0" (abrir exige VZ_TEST_SIGNUP=autorizado, decisão do proprietário)');
  for (const k of SECRET_NAMES) if (k in v) bad(`${k} não pode estar em vars: use \`wrangler secret put ${k}\``);
  const cap = Number(v.ROOM_CAPACITY ?? '25');
  if (!Number.isInteger(cap) || cap < 1 || cap > 30) bad('vars.ROOM_CAPACITY deve ficar entre 1 e 30');
  const req = (s.secrets?.required ?? []) as string[];
  for (const k of REQUIRED_SECRETS) if (!req.includes(k)) bad(`secrets.required deve incluir ${k}`);
  // conta: o ambiente pode morar noutra conta (recomendado), mas nunca com o mesmo nome da alpha
  return e;
}

/** Igualdade estrutural (o nível de cima deve repetir o env.test). */
function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
const SCOPE_KEYS = ['name', 'workers_dev', 'preview_urls', 'durable_objects', 'migrations', 'd1_databases', 'vars', 'secrets', 'route', 'routes', 'account_id'];

/** Lista de erros (vazia = isolado). Mensagens nunca contêm ids. */
export function checkTestEnv(input: GuardInput): string[] {
  const errs: string[] = [];
  const env = input.env ?? {};
  if (input.mode === 'deploy') {
    if (env.VZ_CONFIRM !== TEST_NAME) errs.push(`confirmação ausente: rode com VZ_CONFIRM=${TEST_NAME} (alvo explícito)`);
    if (env.CLOUDFLARE_ENV !== undefined && env.CLOUDFLARE_ENV !== 'test') errs.push('CLOUDFLARE_ENV aponta outro ambiente: remova-o ou use "test"');
  }
  const cfg = input.test as Obj;
  if (!cfg || typeof cfg !== 'object') return [...errs, 'wrangler.test.jsonc inválido'];
  const alpha = resources(input.alpha as Obj | undefined);
  // o arquivo só pode ter o ambiente `test`
  const envs = Object.keys((cfg.env ?? {}) as Obj);
  if (envs.length !== 1 || envs[0] !== 'test') errs.push('wrangler.test.jsonc deve ter só o ambiente "test"');
  errs.push(...checkScope('env.test', cfg.env?.test, input, alpha));
  errs.push(...checkScope('nível de cima', cfg, input, alpha));
  for (const k of SCOPE_KEYS) if (!same(cfg[k], cfg.env?.test?.[k])) errs.push(`o nível de cima e env.test divergem em "${k}"`);
  if (cfg.assets?.run_worker_first !== true) errs.push('assets.run_worker_first deve ser true (a barreira do Access vale para a página)');
  if (cfg.main !== 'server/src/index.ts') errs.push('main deve ser server/src/index.ts (a mesma entrada da alpha)');
  // a alpha nunca pode ter um ambiente `test` (um `--env test` sem -c iria para lá)
  if ((input.alpha as Obj)?.env?.test !== undefined) errs.push('wrangler.jsonc (alpha) não pode ter env.test');
  return errs;
}

export type Command = 'deploy' | 'migrate' | 'secret';
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const TARGET = ['-c', 'wrangler.test.jsonc', '--env', 'test'];

/**
 * Argumentos do Wrangler para cada comando, com alvo FIXO (arquivo e ambiente do `test`). Os extras
 * vindos de `npm run … -- <extras>` passam por uma lista fechada: nada de `-c`, `--env`, `--name`,
 * rotas ou outra conta (um `--name colai` publicaria por cima da alpha). Erro = string.
 */
export function wranglerArgs(cmd: string, extra: string[]): string[] | string {
  if (cmd === 'deploy') {
    const out: string[] = [];
    for (let i = 0; i < extra.length; i++) {
      const a = extra[i];
      const [flag, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
      if (flag === '--dry-run' && inline === undefined) { out.push(a); continue; }
      if (flag === '--secrets-file' || flag === '--outdir') {
        const v = inline ?? extra[++i];
        if (!v || v.startsWith('-')) return `${flag} exige um caminho`;
        out.push(flag, v);
        continue;
      }
      return `argumento não permitido em deploy:test: ${flag} (só --dry-run, --secrets-file e --outdir)`;
    }
    return ['deploy', ...TARGET, ...out];
  }
  if (cmd === 'migrate') return extra.length ? 'db:migrate:test não aceita argumentos' : ['d1', 'migrations', 'apply', 'DB', ...TARGET, '--remote'];
  if (cmd === 'secret') {
    if (extra.length !== 1 || !SECRET_NAME.test(extra[0])) return 'secret:test exige só o NOME do secret (ex.: AUTH_SECRET); o valor é pedido pelo Wrangler';
    return ['secret', 'put', extra[0], ...TARGET];
  }
  return `comando desconhecido: ${cmd}`;
}

function main(argv: string[]): number {
  const cmd = ['deploy', 'migrate', 'secret'].includes(argv[0]) ? argv[0] : null;
  // conferência sem alvo só com `--config` sozinho: qualquer comando exige a confirmação
  const mode: Mode = argv.length === 1 && argv[0] === '--config' ? 'config' : 'deploy';
  const root = fileURLToPath(new URL('../../', import.meta.url));
  let test: unknown;
  let alpha: unknown;
  try { test = parseJsonc(readFileSync(`${root}wrangler.test.jsonc`, 'utf8')); } catch { test = null; }
  try { alpha = parseJsonc(readFileSync(`${root}wrangler.jsonc`, 'utf8')); } catch { alpha = undefined; }
  if (mode === 'deploy' && alpha === undefined) { console.error('✘ test-guard: wrangler.jsonc ausente ou inválido; sem ele não há como conferir o isolamento.'); return 1; }
  const errs = checkTestEnv({ test, alpha, env: process.env, mode });
  if (errs.length) {
    console.error(`✘ test-guard: o ambiente "${TEST_NAME}" não está isolado ou o comando não foi confirmado:`);
    for (const e of errs) console.error(`  - ${e}`);
    return 1;
  }
  console.log(`✓ test-guard: ${TEST_NAME} isolado da alpha (${mode === 'deploy' ? 'alvo confirmado' : 'conferência da configuração'}).`);
  if (!cmd) return 0;
  const args = wranglerArgs(cmd, argv.slice(1));
  if (typeof args === 'string') { console.error(`✘ test-guard: ${args}`); return 1; }
  // o Wrangler do projeto, com o alvo fixo; herda o terminal (login, perguntas, valor do secret)
  const r = spawnSync(`${root}node_modules/.bin/wrangler`, args, { cwd: root, stdio: 'inherit' });
  return r.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
