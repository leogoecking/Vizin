// E2E da alpha experimental (A0) com navegadores reais (agent-browser/Chromium) contra o Worker +
// RoomDO + D1 local (`wrangler dev`, AUTH_MODE=session, cadastro aberto só neste servidor de teste,
// capacidade 1 para forçar a sala cheia).
// Cobre: URL principal sem parâmetros abre a entrada (multiplayer padrão), links dos textos da alpha,
// "Explorar offline", aviso offline clicável, sala cheia → explorar offline e ?net=off direto.
// Evidência: docs/evidence/a0/e2e-alpha.json + capturas.
//
//   npm run net:e2e-alpha    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';

const OUT = 'docs/evidence/a0';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8796);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ab(session: string, args: string[], input?: string): string {
  return execFileSync(AB[0], [...AB.slice(1), '--session', session, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
}
function js<T = unknown>(session: string, code: string): T {
  const out = ab(session, ['--json', 'eval', '--stdin'], code);
  const r = JSON.parse(out) as { success: boolean; data?: { result: unknown }; error?: string };
  if (!r.success) throw new Error(`eval falhou em ${session}: ${r.error}`);
  const v = r.data!.result;
  return (typeof v === 'string' && /^[[{"]/.test(v) ? JSON.parse(v) : v) as T;
}
async function until(what: string, fn: () => boolean, ms = 20_000): Promise<number> {
  const t = Date.now();
  for (;;) {
    try { if (fn()) return Date.now() - t; } catch { /* página ainda carregando */ }
    if (Date.now() - t > ms) throw new Error(`tempo esgotado: ${what}`);
    await sleep(250);
  }
}

const ANA = `vz-e2e-alpha-ana-${process.pid}`;
const BIA = `vz-e2e-alpha-bia-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina; ROOM_CAPACITY=1)', startedAt: new Date().toISOString() };

const entryOpen = (s: string) => js<boolean>(s, `!!document.querySelector('.vz-entry')`);
const ready = (s: string) => js<boolean>(s, `!!window.__vizin`);
const status = (s: string) => js<string>(s, `window.__vizin?.mp?.transport.status ?? 'sem-mp'`);
const badge = (s: string) => js<string>(s, `document.querySelector('.vz-net')?.textContent ?? ''`);
const search = (s: string) => js<string>(s, `location.search`);

async function signup(s: string, nick: string, waitForEntry = true): Promise<void> {
  ab(s, ['fill', '#vz-entry-nick', nick]);
  ab(s, ['check', '#vz-entry-adult']);
  ab(s, ['check', '#vz-entry-terms']);
  ab(s, ['click', '.vz-entry-go']);
  if (waitForEntry) await until(`${nick} saiu da entrada`, () => !entryOpen(s) && ready(s));
}

describe.skipIf(process.env.VZ_E2E === '0')('E2E: alpha experimental', () => {
  it('multiplayer padrão na URL principal, saídas offline e sala cheia', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, capacity: 1, auth: { signup: true } });
    const root = `${dev.url}/`;
    try {
      for (const s of [ANA, BIA]) ab(s, ['set', 'viewport', '1280', '800']);

      // 1. URL principal, sem parâmetros: o servidor anuncia sessão + multiplayer → tela de entrada
      ab(ANA, ['open', root]);
      await until('entrada na URL principal', () => entryOpen(ANA));
      const links = js<string[]>(ANA, `JSON.stringify([...document.querySelectorAll('.vz-entry-links a')].map((a) => a.getAttribute('href')))`);
      expect(links).toEqual(['/alpha/termos.html', '/alpha/privacidade.html', '/alpha/regras.html']);
      const docs = await Promise.all(links.map(async (h) => { const r = await fetch(`${dev.url}${h}`); return { h, status: r.status, type: r.headers.get('content-type'), version: (await r.text()).includes('2026-12-alpha2') }; }));
      for (const d of docs) expect(d, d.h).toMatchObject({ status: 200, version: true });
      report.docs = docs;
      report.offlineButton = js<string>(ANA, `document.querySelector('.vz-entry-offline')?.textContent ?? ''`);
      ab(ANA, ['screenshot', `${OUT}/entrada-padrao.png`]);
      await signup(ANA, 'Ana_Alpha');
      await until('Ana online', () => status(ANA) === 'online');
      report.anaOnlineAtRoot = { search: search(ANA), status: status(ANA) };
      expect(search(ANA)).toBe('');

      // 2. Explorar offline na entrada: sem conta, sem rede, com aviso clicável
      ab(BIA, ['open', root]);
      await until('entrada para a Bia', () => entryOpen(BIA));
      ab(BIA, ['click', '.vz-entry-offline']);
      await until('Bia offline', () => !entryOpen(BIA) && ready(BIA));
      report.chosenOffline = { status: status(BIA), badge: badge(BIA) };
      expect(status(BIA)).toBe('sem-mp');
      expect(badge(BIA)).toContain('explorando sozinho');
      ab(BIA, ['screenshot', `${OUT}/offline-escolhido.png`]);

      // 3. Clique no aviso → volta à URL principal (entrada) → cadastro → sala cheia (capacidade 1)
      ab(BIA, ['click', 'button.vz-net']);
      await until('entrada de novo', () => entryOpen(BIA));
      await signup(BIA, 'Bia_Alpha', false);
      await until('sala cheia', () => js<string>(BIA, `document.querySelector('#vz-entry-err')?.textContent ?? ''`).includes('sala está cheia'), 30_000);
      report.full = { entry: entryOpen(BIA), message: js<string>(BIA, `document.querySelector('#vz-entry-err')?.textContent ?? ''`) };
      expect(report.full).toMatchObject({ entry: true, message: 'A sala está cheia. Tente novamente ou explore offline.' });
      ab(BIA, ['screenshot', `${OUT}/sala-cheia.png`]);

      // 4. Sala cheia → explorar offline, sem multiplayer nem entrada
      ab(BIA, ['click', '.vz-entry-offline']);
      await until('Bia offline após sala cheia', () => !entryOpen(BIA) && ready(BIA));
      report.fullToOffline = { search: search(BIA), status: status(BIA), entry: entryOpen(BIA) };
      expect(report.fullToOffline).toEqual({ search: '', status: 'sem-mp', entry: false });
      expect(status(ANA)).toBe('online'); // quem estava na sala segue

      // 5. ?net=off direto: offline, sem consultar a sessão
      ab(BIA, ['open', `${root}?net=off`]);
      await until('offline direto', () => ready(BIA));
      expect({ status: status(BIA), entry: entryOpen(BIA) }).toEqual({ status: 'sem-mp', entry: false });
      report.result = 'ok';
    } finally {
      for (const s of [ANA, BIA]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-alpha.json`, JSON.stringify(report, null, 2) + '\n');
    }
  }, 240_000);
});
