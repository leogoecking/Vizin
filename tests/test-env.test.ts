// CR.1.5 — isolamento do ambiente de homologação `test` (wrangler.test.jsonc) em relação à alpha
// pública (wrangler.jsonc, Worker `colai`): configuração versionada, trava de deploy
// (tools/deploy/test-guard.ts) com mutações, scripts npm e segredos fora do repositório.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { checkTestEnv, parseJsonc, PLACEHOLDER, TEST_NAME, wranglerArgs } from '../tools/deploy/test-guard';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
type Obj = Record<string, any>;
const TEST = () => parseJsonc(read('wrangler.test.jsonc')) as Obj;
const ALPHA = () => parseJsonc(read('wrangler.jsonc')) as Obj;
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

/** Alpha como fica na cópia privada do proprietário (A0 §7): staging com D1 próprio (id sintético). */
const ALPHA_ID = '11111111-2222-4333-8444-555555555555';
function privateAlpha(): Obj {
  const a = ALPHA();
  a.env.staging.d1_databases = [{ binding: 'DB', database_name: 'vizin-staging', database_id: ALPHA_ID, migrations_dir: 'server/migrations' }];
  a.env.staging.vars.AUTH_MODE = 'session';
  return a;
}
const REAL_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
/** Configuração de teste pronta para deploy (id real sintético). */
function ready(): Obj {
  const t = TEST();
  for (const s of [t, t.env.test]) s.d1_databases[0].database_id = REAL_ID;
  return t;
}
/** Aplica a mesma mudança nos dois escopos (nível de cima e env.test), como uma edição consistente. */
function both(t: Obj, fn: (s: Obj) => void): Obj { fn(t); fn(t.env.test); return t; }
const confirmed = { VZ_CONFIRM: TEST_NAME };

describe('CR.1.5: configuração versionada do ambiente test', () => {
  it('passa na trava (conferência da configuração) contra a alpha versionada e a privada', () => {
    expect(checkTestEnv({ test: TEST(), alpha: ALPHA(), mode: 'config' })).toEqual([]);
    expect(checkTestEnv({ test: TEST(), alpha: privateAlpha(), mode: 'config' })).toEqual([]);
  });

  it('isolamento explícito: Worker, D1 e Durable Object próprios; nada da alpha', () => {
    const t = TEST();
    const a = ALPHA();
    const s = t.env.test;
    expect(s.name).toBe('vizin-test');
    expect([a.name, a.env.staging.name]).not.toContain(s.name);
    expect(a.env.staging.name).toBe('colai'); // a alpha continua intocada
    expect(a.env.test).toBeUndefined(); // `--env test` sem -c nunca acha um alvo
    expect(s.d1_databases).toEqual([{ binding: 'DB', database_name: 'vizin-test', database_id: expect.stringMatching(/^00000000-0000-4000-8000-/), migrations_dir: 'server/migrations' }]);
    const alphaDbs = [a, ...Object.values(a.env as Obj)].flatMap((x: Obj) => (x.d1_databases ?? []) as Obj[]);
    for (const d of alphaDbs) { expect(d.database_name).not.toBe('vizin-test'); expect(d.database_id).not.toBe(s.d1_databases[0].database_id); }
    expect(s.durable_objects.bindings).toEqual([{ name: 'ROOM', class_name: 'RoomDO' }]); // sem script_name: namespace do próprio Worker
    expect(s.migrations).toEqual([{ tag: 'v1', new_sqlite_classes: ['RoomDO'] }]);
    expect(t.main).toBe(a.main); // mesma arquitetura: mesma entrada
    expect(t.compatibility_date).toBe(a.compatibility_date);
  });

  it('mesmas funcionalidades da alpha em modo sessão; cadastro fechado; Access obrigatório; sem sondas', () => {
    const v = TEST().env.test.vars;
    expect(v).toEqual({ ALLOWED_ORIGINS: '', MP_ENABLED: '1', DEV_PROBES: '0', ROOM_CAPACITY: '25', AUTH_MODE: 'session', SIGNUP_ENABLED: '0', ACCESS_REQUIRED: '1' });
    expect(TEST().env.test.secrets).toEqual({ required: ['AUTH_SECRET', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD'] });
  });

  it('só o hostname workers.dev (sob o Access), sem prévias nem rotas; todo pedido passa pela barreira', () => {
    const t = TEST();
    for (const s of [t, t.env.test]) { expect(s.workers_dev).toBe(true); expect(s.preview_urls).toBe(false); expect(s.routes).toBeUndefined(); expect(s.route).toBeUndefined(); }
    expect(t.assets.run_worker_first).toBe(true);
    expect(Object.keys(t.env)).toEqual(['test']);
  });

  it('o nível de cima repete o env.test: deploy sem --env publica o mesmo Worker isolado e fechado', () => {
    const t = TEST();
    for (const k of ['name', 'workers_dev', 'preview_urls', 'durable_objects', 'migrations', 'd1_databases', 'vars', 'secrets']) expect(t[k], k).toEqual(t.env.test[k]);
  });

  it('nenhum segredo nem dado de conta no arquivo (só o id-marcador do D1)', () => {
    const text = read('wrangler.test.jsonc');
    expect(text).not.toMatch(/cloudflareaccess\.com"|account_id|[0-9a-f]{64}/i);
    const ids = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
    expect(ids.every((id) => id.startsWith(PLACEHOLDER))).toBe(true);
    expect(read('.gitignore')).toMatch(/^\.dev\.vars\*$/m); // .dev.vars.test fica fora do git
  });
});

describe('CR.1.5: trava de deploy (mutações)', () => {
  const deploy = (test: Obj, env: Record<string, string> = confirmed, alpha: Obj = privateAlpha()) => checkTestEnv({ test, alpha, env, mode: 'deploy' });
  const has = (errs: string[], re: RegExp) => expect(errs.some((e) => re.test(e)), errs.join('\n')).toBe(true);

  it('pronta e confirmada: passa', () => {
    expect(deploy(ready())).toEqual([]);
  });

  it('sem confirmação explícita, ou com CLOUDFLARE_ENV de outro ambiente: recusa', () => {
    has(deploy(ready(), {}), /confirmação ausente/);
    has(deploy(ready(), { VZ_CONFIRM: 'colai' }), /confirmação ausente/);
    has(deploy(ready(), { ...confirmed, CLOUDFLARE_ENV: 'staging' }), /CLOUDFLARE_ENV/);
    expect(deploy(ready(), { ...confirmed, CLOUDFLARE_ENV: 'test' })).toEqual([]);
  });

  it('D1: marcador, banco da alpha (id ou nome), mais de um banco ou id de prévia: recusa', () => {
    has(deploy(TEST()), /marcador/);
    has(deploy(both(ready(), (s) => { s.d1_databases[0].database_id = ALPHA_ID; })), /database_id coincide com um banco da alpha/);
    has(deploy(both(ready(), (s) => { s.d1_databases[0].database_id = ALPHA_ID.toUpperCase(); })), /database_id coincide/);
    has(deploy(both(ready(), (s) => { s.d1_databases[0].database_name = 'vizin-staging'; })), /D1 deve se chamar|nome do D1 coincide/);
    has(deploy(both(ready(), (s) => { s.d1_databases.push({ binding: 'DB2', database_name: 'vizin-staging', database_id: ALPHA_ID }); })), /exatamente um banco/);
    has(deploy(both(ready(), (s) => { s.d1_databases[0].preview_database_id = ALPHA_ID; })), /preview_database_id/);
  });

  it('Worker da alpha como alvo, DO de outro script, rotas, prévias ou ambiente extra: recusa', () => {
    has(deploy(both(ready(), (s) => { s.name = 'colai'; })), /coincide com um Worker da alpha/);
    has(deploy(both(ready(), (s) => { s.name = 'vizin-dev'; })), /coincide com um Worker da alpha/);
    has(deploy(both(ready(), (s) => { s.durable_objects.bindings[0].script_name = 'colai'; })), /script_name/);
    has(deploy(both(ready(), (s) => { s.routes = [{ pattern: 'colai.exemplo/*' }]; })), /routes/);
    has(deploy(both(ready(), (s) => { s.preview_urls = true; })), /preview_urls/);
    has(deploy(both(ready(), (s) => { s.workers_dev = false; })), /workers_dev/);
    const extra = ready(); extra.env.staging = { ...extra.env.test, name: 'colai' };
    has(deploy(extra), /só o ambiente "test"/);
  });

  it('Access desligado, modo token, sondas, origens extras ou segredo em vars: recusa', () => {
    has(deploy(both(ready(), (s) => { s.vars.ACCESS_REQUIRED = '0'; })), /ACCESS_REQUIRED/);
    has(deploy(both(ready(), (s) => { s.vars.AUTH_MODE = 'token'; })), /AUTH_MODE/);
    has(deploy(both(ready(), (s) => { s.vars.DEV_PROBES = '1'; })), /DEV_PROBES/);
    has(deploy(both(ready(), (s) => { s.vars.ALLOWED_ORIGINS = 'https://colai.vizin.workers.dev'; })), /ALLOWED_ORIGINS/);
    has(deploy(both(ready(), (s) => { s.vars.AUTH_SECRET = 'x'; })), /AUTH_SECRET não pode estar em vars/);
    has(deploy(both(ready(), (s) => { s.vars.ACCESS_AUD = 'x'; })), /ACCESS_AUD não pode estar em vars/);
    has(deploy(both(ready(), (s) => { s.secrets.required = ['AUTH_SECRET']; })), /secrets.required deve incluir ACCESS_TEAM_DOMAIN/);
    has(deploy(both(ready(), (s) => { s.vars.ROOM_CAPACITY = '500'; })), /ROOM_CAPACITY/);
    const open = ready(); open.assets.run_worker_first = ['/api/*'];
    has(deploy(open), /run_worker_first/);
  });

  it('cadastro aberto só com a autorização explícita do proprietário', () => {
    const open = both(ready(), (s) => { s.vars.SIGNUP_ENABLED = '1'; });
    has(deploy(open), /SIGNUP_ENABLED/);
    expect(deploy(open, { ...confirmed, VZ_TEST_SIGNUP: 'autorizado' })).toEqual([]);
    has(deploy(both(ready(), (s) => { s.vars.SIGNUP_ENABLED = 'sim'; }), { ...confirmed, VZ_TEST_SIGNUP: 'autorizado' }), /SIGNUP_ENABLED/);
  });

  it('nível de cima divergente do env.test (deploy sem --env abriria outra coisa): recusa', () => {
    const t = ready(); t.vars = { ...t.vars, ACCESS_REQUIRED: '0' };
    has(deploy(t), /divergem em "vars"/);
  });

  it('alpha com env.test (um `--env test` sem -c iria para ela): recusa', () => {
    const a = privateAlpha(); a.env.test = { name: 'colai' };
    has(deploy(ready(), confirmed, a), /alpha\) não pode ter env.test/);
  });

  it('as mensagens nunca expõem ids de recursos', () => {
    const errs = [
      ...deploy(both(ready(), (s) => { s.d1_databases[0].database_id = ALPHA_ID; }), {}),
      ...deploy(TEST(), {}),
    ];
    expect(errs.length).toBeGreaterThan(0);
    for (const e of errs) { expect(e).not.toContain(ALPHA_ID); expect(e).not.toContain(REAL_ID); expect(e).not.toMatch(/00000000-0000/); }
  });

  it('parseJsonc: comentários, vírgulas finais e "//" dentro de strings', () => {
    expect(parseJsonc('{\n // c\n "a": "http://x//y", /* b */ "b": [1, 2,],\n}')).toEqual({ a: 'http://x//y', b: [1, 2] });
    expect(parseJsonc('{"a": "aspas \\" e // dentro"}')).toEqual({ a: 'aspas " e // dentro' });
  });

  it('linha de comando: sem confirmação sai com 1; a conferência da configuração sai com 0', () => {
    const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ['tools/deploy/test-guard.ts', ...args], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env },
    });
    const denied = run([]);
    expect(denied.status).toBe(1);
    expect(denied.stderr).toContain('confirmação ausente');
    expect(denied.stderr).toContain('marcador');
    expect(run(['--config']).status).toBe(0);
    // `--config` junto de um comando não dispensa a confirmação
    expect(run(['deploy', '--config']).status).toBe(1);
    // confirmado, mas com o marcador e um argumento proibido: nada chega ao Wrangler
    const bad = run(['deploy', '--name', 'colai'], { VZ_CONFIRM: TEST_NAME });
    expect(bad.status).toBe(1);
  });
});

describe('CR.1.5: scripts npm', () => {
  const s = pkg.scripts;
  it('deploy:test, migrations e secrets do test passam pela trava, que executa o Wrangler com o alvo fixo', () => {
    expect(s['deploy:test']).toBe('node tools/deploy/test-guard.ts && vite build && node tools/deploy/test-guard.ts deploy');
    expect(s['db:migrate:test']).toBe('node tools/deploy/test-guard.ts migrate');
    expect(s['secret:test']).toBe('node tools/deploy/test-guard.ts secret');
    expect(s['check:test-env']).toBe('node tools/deploy/test-guard.ts --config');
    // nenhum script chama o Wrangler direto contra o arquivo ou o ambiente do test
    for (const [name, cmd] of Object.entries(s)) expect(/wrangler[^&]*(wrangler\.test\.jsonc|--env test)/.test(cmd), name).toBe(false);
  });

  it('alvo fixo: os extras de `npm run … -- <extras>` passam por uma lista fechada', () => {
    const T = ['-c', 'wrangler.test.jsonc', '--env', 'test'];
    expect(wranglerArgs('deploy', [])).toEqual(['deploy', ...T]);
    expect(wranglerArgs('deploy', ['--secrets-file', '/tmp/x.json', '--dry-run'])).toEqual(['deploy', ...T, '--secrets-file', '/tmp/x.json', '--dry-run']);
    expect(wranglerArgs('deploy', ['--outdir=/tmp/o'])).toEqual(['deploy', ...T, '--outdir', '/tmp/o']);
    expect(wranglerArgs('migrate', [])).toEqual(['d1', 'migrations', 'apply', 'DB', ...T, '--remote']);
    expect(wranglerArgs('secret', ['AUTH_SECRET'])).toEqual(['secret', 'put', 'AUTH_SECRET', ...T]);
    const refused: Array<[string, string[]]> = [
      ['deploy', ['--name', 'colai']], ['deploy', ['--name=colai']], ['deploy', ['-c', 'wrangler.jsonc']], ['deploy', ['--config=wrangler.jsonc']],
      ['deploy', ['--env', 'staging']], ['deploy', ['-e', 'staging']], ['deploy', ['--route', 'x/*']], ['deploy', ['--secrets-file']],
      ['deploy', ['--secrets-file', '--name']], ['deploy', ['--dry-run=false']], ['deploy', ['qualquer']],
      ['migrate', ['--local']], ['secret', []], ['secret', ['AUTH_SECRET', '--env', 'staging']], ['secret', ['nome-invalido']], ['outro', []],
    ];
    for (const [cmd, extra] of refused) expect({ cmd, extra, r: typeof wranglerArgs(cmd, extra) }).toEqual({ cmd, extra, r: 'string' });
  });

  it('a alpha não muda: deploy:staging continua igual e nunca toca o arquivo do test', () => {
    expect(s['deploy:staging']).toBe('vite build && wrangler deploy --env staging');
    for (const [name, cmd] of Object.entries(s)) if (/--env staging/.test(cmd)) expect(cmd, name).not.toContain('wrangler.test.jsonc');
  });
});
