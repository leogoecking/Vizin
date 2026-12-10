// CR.1.5/CR.1.6 — trava dos comandos remotos: confere a configuração LOCAL do alvo ANTES de chamar
// o Wrangler (`npm run deploy:staging|test`, `db:migrate:*`, `secret:*`). Recusa (código 1) se:
// - a cópia local do alvo (wrangler.<alvo>.local.jsonc, fora do git) não existe ou é inválida;
// - staging: o arquivo não é o da alpha `colai` (nome, Durable Object, D1 real, sondas, segredos)
//   ou divide recurso com o `test`;
// - test: o comando não foi confirmado (VZ_CONFIRM=vizin-test), o arquivo não é o ambiente isolado
//   esperado ou divide recurso com a alpha (comparando com a cópia local REAL da alpha);
// - CLOUDFLARE_ENV aponta outro ambiente.
// `--config` (testes, CI) confere só os modelos versionados; `--init` cria as cópias locais. Só lê arquivos de configuração do
// Wrangler; nunca .dev.vars, secrets ou credenciais, e nunca imprime ids de recursos. Roda com
// `node` (tipos removidos nativamente), sem dependências.
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TEST_NAME = 'vizin-test';
export const TEST_DB = 'vizin-test';
/** Prefixo dos ids-marcadores (não são de conta nenhuma): o deploy exige o id real. */
export const PLACEHOLDER = '00000000-0000-4000-8000-';
/** Worker da alpha pública: nunca alvo do `test`. */
export const ALPHA = 'colai';
export const DEV_FILE = 'wrangler.jsonc';

/** Alvos remotos: modelo versionado e cópia local (no .gitignore) com os ids reais. */
export const TARGETS = {
  staging: { env: 'staging', name: ALPHA, model: 'wrangler.staging.jsonc', local: 'wrangler.staging.local.jsonc' },
  test: { env: 'test', name: 'vizin-test', model: 'wrangler.test.jsonc', local: 'wrangler.test.local.jsonc' },
} as const;
export type Target = keyof typeof TARGETS;
export const REQUIRED_SECRETS = ['AUTH_SECRET', 'STAGING_ADMISSION_SECRET'];
/** Nunca em `vars` (ficariam no repositório e no painel em claro). */
const SECRET_NAMES = ['AUTH_SECRET', 'ADMIN_SECRET', 'TURNSTILE_SECRET', 'STAGING_ADMISSION_SECRET', 'CHAT_FILTER_TERMS'];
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
  /** configuração do `test` já interpretada (modelo ou cópia local) */
  test: unknown;
  /** configurações da alpha e do desenvolvimento já interpretadas (uma ou várias) */
  alpha?: unknown;
  /** variáveis de ambiente do processo (só as que a trava consulta) */
  env?: Record<string, string | undefined>;
  /** 'config' (testes, CI): aceita o id-marcador e dispensa a confirmação; 'deploy': tudo. */
  mode: Mode;
}

/** Recursos (nome de Worker e D1) de todos os ambientes de um ou mais arquivos. */
function resources(cfgs: unknown): { names: Set<string>; dbs: Set<string> } {
  const names = new Set<string>();
  const dbs = new Set<string>();
  const list = (Array.isArray(cfgs) ? cfgs : [cfgs]).filter((c): c is Obj => !!c && typeof c === 'object');
  const scopes: Obj[] = list.flatMap((cfg) => [cfg, ...Object.values((cfg.env ?? {}) as Obj)]);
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
  if (s.workers_dev !== true) bad('workers_dev deve ser true (o ambiente vive só em vizin-test.<subdomínio>.workers.dev)');
  if (s.preview_urls !== false) bad('preview_urls deve ser false');
  for (const k of ['route', 'routes']) if (s[k] !== undefined) bad(`"${k}" não é permitido (só o hostname workers.dev)`);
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
  const want: Record<string, string> = { AUTH_MODE: 'session', TEST_ACCESS: '1', DEV_PROBES: '0', ALLOWED_ORIGINS: '', MP_ENABLED: '1' };
  for (const [k, val] of Object.entries(want)) if (v[k] !== val) bad(`vars.${k} deve ser "${val}"`);
  const signupOk = v.SIGNUP_ENABLED === '0' || (v.SIGNUP_ENABLED === '1' && input.env?.VZ_TEST_SIGNUP === 'autorizado');
  if (!signupOk) bad('vars.SIGNUP_ENABLED deve ser "0" (abrir exige VZ_TEST_SIGNUP=autorizado, decisão do proprietário)');
  for (const k of SECRET_NAMES) if (k in v) bad(`${k} não pode estar em vars: use \`wrangler secret put ${k}\``);
  const cap = Number(v.ROOM_CAPACITY ?? '25');
  if (!Number.isInteger(cap) || cap < 1 || cap > 30) bad('vars.ROOM_CAPACITY deve ficar entre 1 e 30');
  const req = (s.secrets?.required ?? []) as string[];
  for (const k of REQUIRED_SECRETS) if (!req.includes(k)) bad(`secrets.required deve incluir ${k}`);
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
  if (!cfg || typeof cfg !== 'object') return [...errs, 'configuração do test ausente ou inválida'];
  const alpha = resources(input.alpha);
  // o arquivo só pode ter o ambiente `test`
  const envs = Object.keys((cfg.env ?? {}) as Obj);
  if (envs.length !== 1 || envs[0] !== 'test') errs.push('a configuração do test deve ter só o ambiente "test"');
  errs.push(...checkScope('env.test', cfg.env?.test, input, alpha));
  errs.push(...checkScope('nível de cima', cfg, input, alpha));
  for (const k of SCOPE_KEYS) if (!same(cfg[k], cfg.env?.test?.[k])) errs.push(`o nível de cima e env.test divergem em "${k}"`);
  if (cfg.assets?.run_worker_first !== true) errs.push('assets.run_worker_first deve ser true (o convite vale para a página)');
  if (cfg.main !== 'server/src/index.ts') errs.push('main deve ser server/src/index.ts (a mesma entrada da alpha)');
  // a alpha nunca pode ter um ambiente `test` (um `--env test` sem -c iria para lá)
  const alphas = (Array.isArray(input.alpha) ? input.alpha : [input.alpha]) as Obj[];
  if (alphas.some((a) => a?.env?.test !== undefined)) errs.push('a configuração da alpha não pode ter env.test');
  return errs;
}

export interface StagingInput {
  /** configuração da alpha já interpretada (modelo ou cópia local) */
  staging: unknown;
  /** configurações do `test` já interpretadas: nada delas pode coincidir com a alpha */
  others?: unknown[];
  env?: Record<string, string | undefined>;
  mode: Mode;
}

/**
 * Alpha pública (`colai`): só confere o que impede publicar a coisa errada (ambiente, Worker,
 * Durable Object, D1 real, sondas, segredos, recurso do test). Os valores de operação
 * (cadastro, Turnstile, capacidade) são decisão do proprietário na cópia local.
 */
export function checkStagingEnv(input: StagingInput): string[] {
  const errs: string[] = [];
  const bad = (m: string) => errs.push(`env.staging: ${m}`);
  if (input.mode === 'deploy' && input.env?.CLOUDFLARE_ENV !== undefined && input.env.CLOUDFLARE_ENV !== 'staging') errs.push('CLOUDFLARE_ENV aponta outro ambiente: remova-o ou use "staging"');
  const cfg = input.staging as Obj;
  if (!cfg || typeof cfg !== 'object') return [...errs, 'configuração da alpha ausente ou inválida'];
  const envs = Object.keys((cfg.env ?? {}) as Obj);
  if (envs.length !== 1 || envs[0] !== 'staging') errs.push('a configuração da alpha deve ter só o ambiente "staging"');
  if (cfg.main !== 'server/src/index.ts') errs.push('main deve ser server/src/index.ts');
  const test = resources(input.others ?? []);
  const s = cfg.env?.staging as Obj | undefined;
  if (!s || typeof s !== 'object') return [...errs, 'env.staging ausente'];
  if (s.name !== ALPHA) bad(`o Worker deve se chamar "${ALPHA}"`);
  for (const n of [cfg.name, s.name]) if (typeof n === 'string' && test.names.has(n)) errs.push('o nome do Worker coincide com o do test');
  const dos = (s.durable_objects?.bindings ?? []) as Obj[];
  if (dos.length !== 1 || dos[0]?.name !== 'ROOM' || dos[0]?.class_name !== 'RoomDO' || dos[0]?.script_name !== undefined) bad('durable_objects deve ter só ROOM → RoomDO deste Worker (sem script_name)');
  const v = (s.vars ?? {}) as Obj;
  if (v.DEV_PROBES !== '0') bad('vars.DEV_PROBES deve ser "0"');
  if (v.TEST_ACCESS !== undefined) bad('TEST_ACCESS é só do ambiente test');
  for (const k of SECRET_NAMES) if (k in v) bad(`${k} não pode estar em vars: use \`npm run secret:staging -- ${k}\``);
  const cap = Number(v.ROOM_CAPACITY ?? '25');
  if (!Number.isInteger(cap) || cap < 1 || cap > 30) bad('vars.ROOM_CAPACITY deve ficar entre 1 e 30');
  const d1 = (s.d1_databases ?? []) as Obj[];
  if (v.AUTH_MODE === 'session' && !d1.some((d) => d?.binding === 'DB')) bad('AUTH_MODE "session" exige o D1 (binding DB)');
  for (const d of d1) {
    const id = typeof d?.database_id === 'string' ? d.database_id.toLowerCase() : '';
    if (!UUID.test(id)) bad('database_id ausente ou fora do formato UUID');
    else if (id.startsWith(PLACEHOLDER) && input.mode === 'deploy') bad('database_id ainda é o marcador: ponha o id real na cópia local');
    if (test.dbs.has(`name:${d?.database_name}`) || (id && test.dbs.has(`id:${id}`))) bad('um D1 coincide com o do test');
  }
  return errs;
}

export type Command = 'deploy' | 'migrate' | 'secret';
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Alvo fixo de cada ambiente: a cópia local e o ambiente dela. */
export const targetArgs = (t: Target): string[] => ['-c', TARGETS[t].local, '--env', TARGETS[t].env];

/**
 * Argumentos do Wrangler para cada comando, com alvo FIXO (cópia local e ambiente). Os extras
 * vindos de `npm run … -- <extras>` passam por uma lista fechada: nada de `-c`, `--env`, `--name`,
 * rotas ou outra conta (um `--name colai` no test publicaria por cima da alpha). Erro = string.
 */
export function wranglerArgs(target: Target, cmd: string, extra: string[]): string[] | string {
  const T = targetArgs(target);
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
      return `argumento não permitido em deploy:${target}: ${flag} (só --dry-run, --secrets-file e --outdir)`;
    }
    return ['deploy', ...T, ...out];
  }
  if (cmd === 'migrate') return extra.length ? `db:migrate:${target} não aceita argumentos` : ['d1', 'migrations', 'apply', 'DB', ...T, '--remote'];
  if (cmd === 'secret') {
    if (extra.length !== 1 || !SECRET_NAME.test(extra[0])) return `secret:${target} exige só o NOME do secret (ex.: AUTH_SECRET); o valor é pedido pelo Wrangler`;
    return ['secret', 'put', extra[0], ...T];
  }
  return `comando desconhecido: ${cmd}`;
}

/** Lê um JSONC do repositório: undefined se ausente, null se inválido. */
export function readConfig(root: string, file: string): unknown {
  if (!existsSync(`${root}${file}`)) return undefined;
  try { return parseJsonc(readFileSync(`${root}${file}`, 'utf8')); } catch { return null; }
}

const missing = (file: string) => `configuração local ausente ou inválida: ${file}. Crie com \`npm run config:local\` e ponha os ids reais (docs/cr.1.6-configuracao-local.md). Sem ela, nada é publicado.`;

/** Conferência dos modelos versionados (testes e CI): nenhum dado de conta é necessário. */
export function checkModels(root: string): string[] {
  const dev = readConfig(root, DEV_FILE) as Obj | undefined | null;
  const staging = readConfig(root, TARGETS.staging.model);
  const test = readConfig(root, TARGETS.test.model);
  const errs: string[] = [];
  if (!dev) errs.push(`${DEV_FILE} ausente ou inválido`);
  // "env": {} vazio faz o Wrangler RECUSAR `--env staging|test` (sem a seção, só avisaria e publicaria o nível de cima)
  else if (!dev.env || typeof dev.env !== 'object' || Object.keys(dev.env).length) errs.push(`${DEV_FILE} é só de desenvolvimento: deve ter "env": {} vazio (o Wrangler então recusa qualquer --env)`);
  errs.push(...checkStagingEnv({ staging, others: [test], mode: 'config' }).map((e) => `${TARGETS.staging.model}: ${e}`));
  errs.push(...checkTestEnv({ test, alpha: [staging, dev], mode: 'config' }).map((e) => `${TARGETS.test.model}: ${e}`));
  return errs;
}

/** Conferência de um alvo remoto pela cópia LOCAL (o que o Wrangler vai de fato usar). */
export function checkTarget(root: string, target: Target, env: Record<string, string | undefined>): string[] {
  const own = readConfig(root, TARGETS[target].local);
  if (!own) return [missing(TARGETS[target].local)];
  if (target === 'staging') {
    const others = [readConfig(root, TARGETS.test.local), readConfig(root, TARGETS.test.model)].filter(Boolean);
    return checkStagingEnv({ staging: own, others, env, mode: 'deploy' });
  }
  // o isolamento do test só se confere contra os ids REAIS da alpha
  const alpha = readConfig(root, TARGETS.staging.local);
  if (!alpha) return [missing(TARGETS.staging.local) + ' (o test é conferido contra os recursos reais da alpha)'];
  return checkTestEnv({ test: own, alpha: [alpha, readConfig(root, TARGETS.staging.model), readConfig(root, DEV_FILE)].filter(Boolean), env, mode: 'deploy' });
}

// ---- CR.1.6: `npm run config:local` (guard.ts --init) cria as cópias locais, sem sobrescrever ----
// staging: se o wrangler.jsonc ainda tem o `env.staging` privado (formato anterior à CR.1.6), faz
// backup em .config-backup/ e o copia byte a byte (preserva tudo); senão, copia o modelo.
// test: copia o modelo. Não imprime conteúdo de configuração.
export const BACKUP_DIR = '.config-backup';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** O wrangler.jsonc ainda carrega ambientes remotos (configuração privada do formato antigo)? */
export function legacyStaging(root: string): boolean {
  try { return (parseJsonc(readFileSync(`${root}${DEV_FILE}`, 'utf8')) as { env?: { staging?: unknown } }).env?.staging !== undefined; } catch { return false; }
}

/** Cria o que falta e devolve o relato (uma linha por arquivo). `now` só nomeia o backup. */
export function initLocal(root: string, now = new Date()): string[] {
  const out: string[] = [];
  const legacy = legacyStaging(root);
  for (const t of ['staging', 'test'] as const) {
    const { local, model } = TARGETS[t];
    if (existsSync(`${root}${local}`)) { out.push(`= ${local} já existe: mantido sem mudanças`); continue; }
    if (t === 'staging' && legacy) {
      const src = readFileSync(`${root}${DEV_FILE}`);
      mkdirSync(`${root}${BACKUP_DIR}`, { recursive: true, mode: 0o700 });
      const backup = `${BACKUP_DIR}/${DEV_FILE}.${now.toISOString().replace(/[:.]/g, '-')}`;
      copyFileSync(`${root}${DEV_FILE}`, `${root}${backup}`, constants.COPYFILE_EXCL);
      copyFileSync(`${root}${DEV_FILE}`, `${root}${local}`, constants.COPYFILE_EXCL);
      for (const f of [backup, local]) chmodSync(`${root}${f}`, 0o600);
      const ok = [backup, local].every((f) => sha(readFileSync(`${root}${f}`)) === sha(src));
      if (!ok) throw new Error('cópia divergente do original: nada foi apagado; confira à mão');
      out.push(`+ ${local} criado do ${DEV_FILE} privado (idêntico; backup em ${backup})`);
      continue;
    }
    const banner = `// CÓPIA LOCAL (fora do git) criada de ${model}: troque os ids-marcadores pelos reais.\n`;
    writeFileSync(`${root}${local}`, banner + readFileSync(`${root}${model}`, 'utf8'), { flag: 'wx', mode: 0o600 });
    out.push(`+ ${local} criado do modelo ${model}: ponha os ids reais antes do deploy`);
  }
  if (legacy) out.push(`! ${DEV_FILE} ainda tem a configuração privada antiga (já copiada): restaure o modelo com \`git checkout -- ${DEV_FILE}\``);
  return out;
}

const USAGE = 'uso: guard.ts --config | guard.ts --init | guard.ts <staging|test> [deploy|migrate|secret …]';

export function main(argv: string[], root = fileURLToPath(new URL('../../', import.meta.url)), env: Record<string, string | undefined> = process.env): number {
  // conferência sem alvo só com `--config` sozinho
  if (argv.length === 1 && argv[0] === '--config') {
    const errs = checkModels(root);
    if (errs.length) { console.error('✘ guard: modelos versionados inconsistentes:'); for (const e of errs) console.error(`  - ${e}`); return 1; }
    console.log('✓ guard: modelos versionados conferidos (wrangler.jsonc sem ambientes; staging e test isolados).');
    return 0;
  }
  if (argv.length === 1 && argv[0] === '--init') {
    try { for (const line of initLocal(root)) console.log(line); } catch (e) { console.error(`✘ guard: ${(e as Error).message}`); return 1; }
    return 0;
  }
  const target = argv[0] as Target;
  if (!Object.hasOwn(TARGETS, target)) { console.error(`✘ guard: ${USAGE}`); return 1; }
  const [cmd, ...extra] = argv.slice(1);
  const args = cmd === undefined ? null : wranglerArgs(target, cmd, extra);
  if (typeof args === 'string') { console.error(`✘ guard: ${args}`); return 1; }
  const errs = checkTarget(root, target, env);
  if (errs.length) {
    console.error(`✘ guard: ${TARGETS[target].name} (${TARGETS[target].local}) recusado:`);
    for (const e of errs) console.error(`  - ${e}`);
    return 1;
  }
  console.log(`✓ guard: ${TARGETS[target].name} conferido pela cópia local ${TARGETS[target].local}.`);
  if (!args) return 0;
  // o Wrangler do projeto, com o alvo fixo; herda o terminal (login, perguntas, valor do secret)
  const r = spawnSync(`${root}node_modules/.bin/wrangler`, args, { cwd: root, stdio: 'inherit' });
  return r.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
