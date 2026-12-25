// CR.1.5/CR.1.6 — trava dos comandos remotos (tools/deploy/guard.ts): modelos versionados
// (wrangler.jsonc só de desenvolvimento, wrangler.staging.jsonc e wrangler.test.jsonc), cópias
// locais fora do git (wrangler.<alvo>.local.jsonc), isolamento test × alpha com mutações, scripts
// npm, criação das cópias locais (--init) e segredos fora do repositório.
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { BACKUP_DIR, checkModels, checkStagingEnv, checkTarget, checkTestEnv, initLocal, main, parseJsonc, PLACEHOLDER, TARGETS, TEST_NAME, wranglerArgs } from '../tools/deploy/guard';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
type Obj = Record<string, any>;
const TEST = () => parseJsonc(read('wrangler.test.jsonc')) as Obj;
const ALPHA = () => parseJsonc(read('wrangler.staging.jsonc')) as Obj;
const DEV = () => parseJsonc(read('wrangler.jsonc')) as Obj;
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

/** Alpha como fica na cópia local do proprietário: D1 com id real (sintético aqui). */
const ALPHA_ID = '11111111-2222-4333-8444-555555555555';
function privateAlpha(): Obj {
  const a = ALPHA();
  for (const s of [a, a.env.staging]) s.d1_databases[0].database_id = ALPHA_ID;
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
    expect(checkTestEnv({ test: TEST(), alpha: [ALPHA(), DEV()], mode: 'config' })).toEqual([]);
    expect(checkTestEnv({ test: TEST(), alpha: [privateAlpha(), DEV()], mode: 'config' })).toEqual([]);
  });

  it('isolamento explícito: Worker, D1 e Durable Object próprios; nada da alpha', () => {
    const t = TEST();
    const a = ALPHA();
    const s = t.env.test;
    expect(s.name).toBe('vizin-test');
    expect([a.name, a.env.staging.name, DEV().name]).not.toContain(s.name);
    expect(a.env.staging.name).toBe('colai'); // a alpha continua intocada
    expect(a.env.test).toBeUndefined();
    expect(DEV().env).toEqual({}); // `--env test|staging` sem -c: o Wrangler recusa
    expect(s.d1_databases).toEqual([{ binding: 'DB', database_name: 'vizin-test', database_id: expect.stringMatching(/^00000000-0000-4000-8000-/), migrations_dir: 'server/migrations' }]);
    const alphaDbs = [a, ...Object.values(a.env as Obj)].flatMap((x: Obj) => (x.d1_databases ?? []) as Obj[]);
    for (const d of alphaDbs) { expect(d.database_name).not.toBe('vizin-test'); expect(d.database_id).not.toBe(s.d1_databases[0].database_id); }
    expect(s.durable_objects.bindings).toEqual([{ name: 'ROOM', class_name: 'RoomDO' }]); // sem script_name: namespace do próprio Worker
    expect(s.migrations).toEqual([{ tag: 'v1', new_sqlite_classes: ['RoomDO'] }]);
    expect(t.main).toBe(a.main); // mesma arquitetura: mesma entrada
    expect(t.compatibility_date).toBe(a.compatibility_date);
  });

  it('mesmas funcionalidades da alpha em modo sessão; cadastro fechado; convite obrigatório; sem sondas', () => {
    const v = TEST().env.test.vars;
    expect(v).toEqual({ ALLOWED_ORIGINS: '', MP_ENABLED: '1', DEV_PROBES: '0', ROOM_CAPACITY: '25', AUTH_MODE: 'session', SIGNUP_ENABLED: '0', TEST_ACCESS: '1' });
    expect(TEST().env.test.secrets).toEqual({ required: ['AUTH_SECRET', 'STAGING_ADMISSION_SECRET'] });
  });

  it('só o hostname workers.dev, sem prévias nem rotas; todo pedido passa pela barreira', () => {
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
    expect(text).not.toMatch(/account_id|[0-9a-f]{64}/i);
    const ids = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
    expect(ids.every((id) => id.startsWith(PLACEHOLDER))).toBe(true);
    expect(read('.gitignore')).toMatch(/^\.dev\.vars\*$/m); // .dev.vars.test fica fora do git
  });
});

describe('CR.1.5: trava de deploy (mutações)', () => {
  const deploy = (test: Obj, env: Record<string, string> = confirmed, alpha: Obj = privateAlpha()) => checkTestEnv({ test, alpha: [alpha, DEV()], env, mode: 'deploy' });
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

  it('convite desligado, modo token, sondas, origens extras ou segredo em vars: recusa', () => {
    has(deploy(both(ready(), (s) => { s.vars.TEST_ACCESS = '0'; })), /TEST_ACCESS/);
    has(deploy(both(ready(), (s) => { s.vars.AUTH_MODE = 'token'; })), /AUTH_MODE/);
    has(deploy(both(ready(), (s) => { s.vars.DEV_PROBES = '1'; })), /DEV_PROBES/);
    has(deploy(both(ready(), (s) => { s.vars.ALLOWED_ORIGINS = 'https://colai.vizin.workers.dev'; })), /ALLOWED_ORIGINS/);
    has(deploy(both(ready(), (s) => { s.vars.AUTH_SECRET = 'x'; })), /AUTH_SECRET não pode estar em vars/);
    has(deploy(both(ready(), (s) => { s.vars.STAGING_ADMISSION_SECRET = 'x'; })), /STAGING_ADMISSION_SECRET não pode estar em vars/);
    has(deploy(both(ready(), (s) => { s.secrets.required = ['AUTH_SECRET']; })), /secrets.required deve incluir STAGING_ADMISSION_SECRET/);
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
    const t = ready(); t.vars = { ...t.vars, TEST_ACCESS: '0' };
    has(deploy(t), /divergem em "vars"/);
  });

  it('alpha com env.test (um `--env test` sem -c iria para ela): recusa', () => {
    const a = privateAlpha(); a.env.test = { name: 'colai' };
    has(deploy(ready(), confirmed, a), /alpha não pode ter env.test/);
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

  it('linha de comando: só `--config` sozinho dispensa a cópia local; argumentos proibidos param antes de tudo', () => {
    const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ['tools/deploy/guard.ts', ...args], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env },
    });
    expect(run(['--config']).status).toBe(0);
    expect(run([]).status).toBe(1);
    const unknown = run(['colai']);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('uso: guard.ts');
    for (const t of ['toString', '__proto__', 'constructor']) expect(run([t, 'deploy']).stderr, t).toContain('uso: guard.ts');
    expect(run(['--config', 'deploy']).status).toBe(1);
    // nada chega ao Wrangler: o argumento é recusado antes de ler a configuração
    const bad = run(['test', 'deploy', '--name', 'colai'], { VZ_CONFIRM: TEST_NAME });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('argumento não permitido');
    expect(run(['staging', 'deploy', '--env', 'test']).stderr).toContain('argumento não permitido');
  });
});

describe('CR.1.6: scripts npm', () => {
  const s = pkg.scripts;
  it('deploy, migrations e secrets de staging e test passam pela trava, que executa o Wrangler com o alvo fixo', () => {
    for (const t of ['staging', 'test']) {
      expect(s[`deploy:${t}`]).toBe(`node tools/deploy/guard.ts ${t} && vite build && node tools/deploy/guard.ts ${t} deploy`);
      expect(s[`db:migrate:${t}`]).toBe(`node tools/deploy/guard.ts ${t} migrate`);
      expect(s[`secret:${t}`]).toBe(`node tools/deploy/guard.ts ${t} secret`);
    }
    expect(s['config:local']).toBe('node tools/deploy/guard.ts --init');
    expect(s['check:config']).toBe('node tools/deploy/guard.ts --config');
    // nenhum script chama o Wrangler direto contra um ambiente remoto
    for (const [name, cmd] of Object.entries(s)) expect(/wrangler\s+(deploy|secret|d1)|--env\s+(staging|test)|--remote|\.local\.jsonc/.test(cmd), name).toBe(false);
  });

  it('alvo fixo: a cópia local do ambiente; os extras de `npm run … -- <extras>` passam por uma lista fechada', () => {
    for (const t of ['staging', 'test'] as const) {
      const T = ['-c', TARGETS[t].local, '--env', t];
      expect(wranglerArgs(t, 'deploy', [])).toEqual(['deploy', ...T]);
      expect(wranglerArgs(t, 'deploy', ['--secrets-file', '/tmp/x.json', '--dry-run'])).toEqual(['deploy', ...T, '--secrets-file', '/tmp/x.json', '--dry-run']);
      expect(wranglerArgs(t, 'deploy', ['--outdir=/tmp/o'])).toEqual(['deploy', ...T, '--outdir', '/tmp/o']);
      expect(wranglerArgs(t, 'migrate', [])).toEqual(['d1', 'migrations', 'apply', 'DB', ...T, '--remote']);
      expect(wranglerArgs(t, 'secret', ['AUTH_SECRET'])).toEqual(['secret', 'put', 'AUTH_SECRET', ...T]);
      const refused: Array<[string, string[]]> = [
        ['deploy', ['--name', 'colai']], ['deploy', ['--name=colai']], ['deploy', ['-c', 'wrangler.jsonc']], ['deploy', ['--config=wrangler.staging.jsonc']],
        ['deploy', ['--env', 'staging']], ['deploy', ['-e', 'test']], ['deploy', ['--route', 'x/*']], ['deploy', ['--secrets-file']],
        ['deploy', ['--secrets-file', '--name']], ['deploy', ['--dry-run=false']], ['deploy', ['qualquer']], ['deploy', ['--var', 'DEV_PROBES:1']],
        ['migrate', ['--local']], ['secret', []], ['secret', ['AUTH_SECRET', '--env', 'staging']], ['secret', ['nome-invalido']], ['outro', []],
      ];
      for (const [cmd, extra] of refused) expect({ t, cmd, extra, r: typeof wranglerArgs(t, cmd, extra) }).toEqual({ t, cmd, extra, r: 'string' });
    }
  });
});

/** Repositório mínimo num diretório temporário: os três modelos, como na main. */
function tmpRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vz-cfg-')) + '/';
  for (const f of ['wrangler.jsonc', 'wrangler.staging.jsonc', 'wrangler.test.jsonc']) copyFileSync(new URL(`../${f}`, import.meta.url), `${dir}${f}`);
  return dir;
}
const write = (dir: string, f: string, o: Obj) => writeFileSync(`${dir}${f}`, JSON.stringify(o, null, 2));
const ENV_OK = { VZ_CONFIRM: TEST_NAME };

describe('CR.1.6: modelos versionados', () => {
  it('passam na conferência (a mesma da CI, `npm run check:config`)', () => {
    expect(checkModels(new URL('..', import.meta.url).pathname + '/')).toEqual([]);
  });

  it('wrangler.jsonc com um ambiente ou sem a seção "env": a conferência recusa', () => {
    for (const env of [undefined, { staging: { name: 'colai' } }]) {
      const d = tmpRepo();
      write(d, 'wrangler.jsonc', { ...DEV(), env });
      expect(checkModels(d).join('\n')).toMatch(/"env": \{\} vazio/);
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('wrangler.jsonc é só desenvolvimento: "env" vazio, sem hostname público', () => {
    const d = DEV();
    expect(d.env).toEqual({});
    expect(d.name).toBe('vizin-dev');
    expect(d.workers_dev).toBe(false);
  });

  it('modelo da alpha: colai, nível de cima = env.staging, sessão com D1-marcador, cadastro fechado', () => {
    const a = ALPHA();
    expect(Object.keys(a.env)).toEqual(['staging']);
    for (const k of ['name', 'workers_dev', 'preview_urls', 'durable_objects', 'migrations', 'd1_databases', 'vars', 'observability']) expect(a[k], k).toEqual(a.env.staging[k]);
    expect(a.env.staging.name).toBe('colai');
    expect(a.env.staging.vars).toMatchObject({ AUTH_MODE: 'session', SIGNUP_ENABLED: '0', DEV_PROBES: '0' });
    expect(a.env.staging.d1_databases[0].database_id.startsWith(PLACEHOLDER)).toBe(true);
  });

  it('nenhum modelo tem dado de conta: só ids-marcadores, sem account_id nem segredos', () => {
    for (const f of ['wrangler.jsonc', 'wrangler.staging.jsonc', 'wrangler.test.jsonc']) {
      const text = read(f);
      expect(text, f).not.toMatch(/account_id|[0-9a-f]{64}/i);
      const ids = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
      expect(ids.length, f).toBeGreaterThan(0);
      expect(ids.every((id) => id.startsWith(PLACEHOLDER)), f).toBe(true);
    }
  });

  it('as cópias locais e os backups ficam fora do git', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vz-ignore-'));
    try {
      const env = { PATH: process.env.PATH ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
      const git = (...args: string[]) => spawnSync('git', ['-c', 'core.excludesFile=', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, env });
      copyFileSync(new URL('../.gitignore', import.meta.url), join(dir, '.gitignore'));
      expect(git('init', '-q').status).toBe(0);
      for (const f of ['wrangler.staging.local.jsonc', 'wrangler.test.local.jsonc', `${BACKUP_DIR}/wrangler.jsonc.x`]) {
        expect(git('check-ignore', '-q', f).status, f).toBe(0);
      }
      for (const f of ['wrangler.jsonc', 'wrangler.staging.jsonc', 'wrangler.test.jsonc']) {
        expect(git('check-ignore', '-q', f).status, f).toBe(1);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CR.1.6: trava da alpha (staging)', () => {
  const ready = () => privateAlpha();
  const both = (a: Obj, fn: (s: Obj) => void) => { fn(a); fn(a.env.staging); return a; };
  const check = (staging: Obj, env: Record<string, string> = {}, others: Obj[] = [TEST()]) => checkStagingEnv({ staging, others, env, mode: 'deploy' });
  const has = (errs: string[], re: RegExp) => expect(errs.some((e) => re.test(e)), errs.join('\n')).toBe(true);

  it('cópia local com o id real: passa; com o marcador: recusa', () => {
    expect(check(ready())).toEqual([]);
    has(check(ALPHA()), /marcador/);
    expect(checkStagingEnv({ staging: ALPHA(), others: [TEST()], mode: 'config' })).toEqual([]);
  });

  it('decisões do proprietário na cópia local (cadastro, Turnstile, capacidade) não são bloqueadas', () => {
    expect(check(both(ready(), (s) => { s.vars.SIGNUP_ENABLED = '1'; s.vars.TURNSTILE_SITE_KEY = 'chave-publica'; s.vars.ROOM_CAPACITY = '30'; }))).toEqual([]);
  });

  it('formato anterior à CR.1.6 (wrangler.jsonc privado inteiro, nível de cima vizin-dev) também serve', () => {
    const legacy = DEV();
    legacy.env = { staging: ready().env.staging };
    expect(check(legacy)).toEqual([]);
  });

  it('Worker errado, ambiente extra, DO de outro script, sondas, convite do test ou segredo em vars: recusa', () => {
    has(check(both(ready(), (s) => { s.name = 'vizin-test'; })), /deve se chamar "colai"|coincide com o do test/);
    const extra = ready(); extra.env.test = TEST().env.test;
    has(check(extra), /só o ambiente "staging"/);
    has(check(both(ready(), (s) => { s.durable_objects.bindings[0].script_name = 'vizin-test'; })), /script_name/);
    has(check(both(ready(), (s) => { s.vars.DEV_PROBES = '1'; })), /DEV_PROBES/);
    has(check(both(ready(), (s) => { s.vars.TEST_ACCESS = '1'; })), /TEST_ACCESS/);
    has(check(both(ready(), (s) => { s.vars.ADMIN_SECRET = 'x'; })), /ADMIN_SECRET não pode estar em vars/);
    has(check(both(ready(), (s) => { s.vars.ROOM_CAPACITY = '500'; })), /ROOM_CAPACITY/);
    has(check(both(ready(), (s) => { s.d1_databases = []; })), /exige o D1/);
    has(check(ready(), { CLOUDFLARE_ENV: 'test' }), /CLOUDFLARE_ENV/);
  });

  it('D1 do test (nome ou id real da cópia local do test): recusa, sem expor ids', () => {
    const t = TEST(); for (const s of [t, t.env.test]) s.d1_databases[0].database_id = REAL_ID;
    has(check(both(ready(), (s) => { s.d1_databases[0].database_name = 'vizin-test'; })), /coincide com o do test/);
    const errs = check(both(ready(), (s) => { s.d1_databases[0].database_id = REAL_ID; }), {}, [t]);
    has(errs, /coincide com o do test/);
    for (const e of errs) { expect(e).not.toContain(REAL_ID); expect(e).not.toContain(ALPHA_ID); }
  });
});

describe('CR.1.6: sem a cópia local, nenhum comando remoto', () => {
  const dirs: string[] = [];
  const repo = () => { const d = tmpRepo(); dirs.push(d); return d; };
  const realTest = () => { const t = TEST(); for (const s of [t, t.env.test]) s.d1_databases[0].database_id = REAL_ID; return t; };
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

  it('só os modelos: staging e test recusados (inclusive confirmados), com a orientação', () => {
    const d = repo();
    for (const t of ['staging', 'test'] as const) {
      const errs = checkTarget(d, t, ENV_OK);
      expect(errs).toHaveLength(1);
      expect(errs[0]).toContain(`configuração local ausente ou inválida: ${TARGETS[t].local}`);
      expect(main([t], d, ENV_OK)).toBe(1);
      expect(main([t, 'deploy', '--dry-run'], d, ENV_OK)).toBe(1);
    }
  });

  it('cópia local inválida (JSON quebrado) também recusa', () => {
    const d = repo();
    writeFileSync(`${d}${TARGETS.staging.local}`, '{ "name": ');
    expect(checkTarget(d, 'staging', {})[0]).toContain('configuração local ausente ou inválida');
  });

  it('test exige também a cópia local da alpha (o isolamento é conferido contra os ids reais)', () => {
    const d = repo();
    write(d, TARGETS.test.local, realTest());
    expect(checkTarget(d, 'test', ENV_OK)[0]).toContain(TARGETS.staging.local);
    write(d, TARGETS.staging.local, privateAlpha());
    expect(checkTarget(d, 'test', ENV_OK)).toEqual([]);
    expect(checkTarget(d, 'staging', {})).toEqual([]);
    expect(main(['staging'], d, {})).toBe(0);
    expect(main(['test'], d, ENV_OK)).toBe(0);
    expect(main(['test'], d, {})).toBe(1); // test continua exigindo a confirmação
  });

  it('cópias locais que dividem o D1 real: as duas travas recusam', () => {
    const d = repo();
    const a = privateAlpha(); for (const s of [a, a.env.staging]) s.d1_databases[0].database_id = REAL_ID;
    write(d, TARGETS.staging.local, a);
    write(d, TARGETS.test.local, realTest());
    expect(checkTarget(d, 'test', ENV_OK).join('\n')).toMatch(/database_id coincide com um banco da alpha/);
    expect(checkTarget(d, 'staging', {}).join('\n')).toMatch(/coincide com o do test/);
  });
});

describe('CR.1.6: `npm run config:local` (--init)', () => {
  const dirs: string[] = [];
  const repo = () => { const d = tmpRepo(); dirs.push(d); return d; };
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  const NOW = new Date('2026-12-10T12:00:00Z');

  it('repositório novo: cria as duas cópias dos modelos (0600), que a trava ainda recusa pelo marcador', () => {
    const d = repo();
    const out = initLocal(d, NOW);
    expect(out.join('\n')).toMatch(/wrangler.staging.local.jsonc criado do modelo/);
    expect(out.join('\n')).toMatch(/wrangler.test.local.jsonc criado do modelo/);
    for (const t of ['staging', 'test'] as const) {
      expect(statSync(`${d}${TARGETS[t].local}`).mode & 0o777).toBe(0o600);
      expect(readFileSync(`${d}${TARGETS[t].local}`, 'utf8')).toContain(readFileSync(`${d}${TARGETS[t].model}`, 'utf8'));
    }
    expect(checkTarget(d, 'staging', {}).join('\n')).toMatch(/marcador/);
    expect(existsSync(`${d}${BACKUP_DIR}`)).toBe(false);
  });

  it('wrangler.jsonc privado do formato antigo: backup e cópia byte a byte; o original não é apagado', () => {
    const d = repo();
    const legacy = '// comentário privado preservado\n' + JSON.stringify({ ...DEV(), env: { staging: privateAlpha().env.staging } }, null, 2);
    writeFileSync(`${d}wrangler.jsonc`, legacy);
    const out = initLocal(d, NOW).join('\n');
    expect(out).toMatch(/criado do wrangler.jsonc privado \(idêntico; backup em \.config-backup\/wrangler\.jsonc\.2026-12-10T12-00-00-000Z\)/);
    expect(out).toMatch(/git checkout -- wrangler.jsonc/);
    expect(readFileSync(`${d}${TARGETS.staging.local}`, 'utf8')).toBe(legacy);
    const [backup] = readdirSync(`${d}${BACKUP_DIR}`);
    expect(readFileSync(`${d}${BACKUP_DIR}/${backup}`, 'utf8')).toBe(legacy);
    expect(statSync(`${d}${BACKUP_DIR}/${backup}`).mode & 0o777).toBe(0o600);
    expect(readFileSync(`${d}wrangler.jsonc`, 'utf8')).toBe(legacy); // a restauração é do proprietário
    expect(out).not.toContain(ALPHA_ID); // nenhum conteúdo impresso
    expect(checkTarget(d, 'staging', {})).toEqual([]);
  });

  it('nunca sobrescreve: a segunda execução mantém as cópias (com os ids reais) intactas', () => {
    const d = repo();
    write(d, TARGETS.staging.local, privateAlpha());
    const before = readFileSync(`${d}${TARGETS.staging.local}`, 'utf8');
    const out = initLocal(d, NOW);
    expect(out[0]).toMatch(/já existe: mantido/);
    expect(readFileSync(`${d}${TARGETS.staging.local}`, 'utf8')).toBe(before);
    expect(initLocal(d, NOW).every((l) => l.includes('já existe'))).toBe(true);
    expect(main(['--init'], d)).toBe(0);
  });
});
