// E2E da identidade (P1.2a) com navegadores reais (agent-browser/Chromium) contra o Worker + RoomDO
// + D1 local (`wrangler dev`, AUTH_MODE=session, cadastro aberto só neste servidor de teste).
// Cobre: tela de entrada (botão travado até nickname válido + 18+ + termos), cadastro, entrada na
// sala, retomada da identidade e da aparência no mesmo navegador após recarregar, nickname
// duplicado com mensagem, dois jogadores se vendo, cookie HttpOnly invisível ao JavaScript e a
// aparência na conta ("salvo na conta" só após confirmação; falha de rede + recarregar recupera).
// Evidência: evidence/p1.2a/e2e-entry.json + capturas.
//
//   npm run net:e2e-entry    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';

const OUT = 'evidence/p1.2a';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8794);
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

const ANA = `vz-e2e-entry-ana-${process.pid}`;
const BIA = `vz-e2e-entry-bia-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };

const entryOpen = (s: string) => js<boolean>(s, `!!document.querySelector('.vz-entry')`);
const btnDisabled = (s: string) => js<boolean>(s, `document.querySelector('.vz-entry-go').disabled`);
const errText = (s: string) => js<string>(s, `document.querySelector('.vz-entry-err')?.textContent ?? ''`);
const online = (s: string, peers: number) => js<boolean>(s, `!!window.__vizin?.mp && __vizin.mp.transport.status === 'online' && __vizin.mp.peerCount === ${peers}`);

describe.skipIf(process.env.VZ_E2E === '0')('E2E: entrada por nickname', () => {
  it('cadastro, retomada no mesmo navegador, duplicidade e dois jogadores', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, auth: { signup: true } });
    const url = `${dev.url}/?net=staging`;
    try {
      for (const s of [ANA, BIA]) ab(s, ['set', 'viewport', '1280', '800']);
      ab(ANA, ['open', url]);
      await until('tela de entrada', () => entryOpen(ANA));
      const gate: Record<string, boolean> = { initial: btnDisabled(ANA) };
      ab(ANA, ['fill', '#vz-entry-nick', 'Ana.Teste']);
      gate.nickOnly = btnDisabled(ANA);
      ab(ANA, ['check', '#vz-entry-adult']);
      gate.nickAdult = btnDisabled(ANA);
      ab(ANA, ['check', '#vz-entry-terms']);
      gate.all = btnDisabled(ANA);
      expect(gate).toEqual({ initial: true, nickOnly: true, nickAdult: true, all: false });
      report.buttonGate = gate;
      report.texts = js<Record<string, string>>(ANA, `JSON.stringify({ button: document.querySelector('.vz-entry-go').textContent, notice: document.querySelector('.vz-entry-notice').textContent })`);
      expect((report.texts as { button: string }).button).toBe('Colaí na resenha');
      ab(ANA, ['screenshot', `${OUT}/entry-form.png`]);

      const t0 = Date.now();
      ab(ANA, ['click', '.vz-entry-go']);
      await until('Ana online', () => online(ANA, 0) && !entryOpen(ANA));
      report.signupToOnlineMs = Date.now() - t0;
      const anaId = js<string>(ANA, `__vizin.mp.session.self?.id ?? ''`);
      // cookie HttpOnly: o JavaScript da página não o enxerga
      report.cookieHiddenFromJs = !js<string>(ANA, 'document.cookie').includes('vz_session');
      expect(report.cookieHiddenFromJs).toBe(true);

      // Exercita a compatibilidade com conta legada usando somente o D1 local. A sessão já
      // criada pelo navegador é preservada, sem ler seu cookie; visitantes novos seguem P1.2b.
      const legacy = `INSERT INTO users (id, nickname, nickname_norm, status, adult_declared_at, terms_version, terms_accepted_at, created_at)
        SELECT user_id, nickname, 'ana_teste', 'active', adult_declared_at, terms_version, terms_accepted_at, created_at FROM guest_sessions WHERE nickname = 'Ana.Teste';
        INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at)
        SELECT id_hash, user_id, created_at, expires_at, last_seen_at FROM guest_sessions WHERE nickname = 'Ana.Teste';
        DELETE FROM guest_sessions WHERE nickname = 'Ana.Teste';`;
      execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--env=', '--persist-to', dev.persistDir, '--command', legacy], { stdio: 'ignore' });
      ab(ANA, ['reload']);
      await until('conta legada de volta', () => online(ANA, 0));

      // aparência pelo editor: "salvo neste navegador" na hora; "salvo na conta" só após o 200
      const acct = (s: string) => js<string>(s, `document.querySelector('.vz-me-account')?.textContent ?? ''`);
      const look = (s: string) => js<Record<string, unknown>>(s, 'JSON.stringify(__vizin.player.look)'); // js() já devolve o objeto
      expect(acct(ANA)).toBe('Salvo na conta');
      ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Personalizar']);
      ab(ANA, ['find', 'role', 'radio', 'click', '--name', 'Cacau']);
      ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Salvar']);
      const editorMsg = js<string>(ANA, `document.querySelector('.vz-msg')?.textContent ?? ''`);
      const right = acct(ANA);
      await until('salvo na conta', () => acct(ANA) === 'Salvo na conta', 10_000);
      const lookA = look(ANA);
      const revA = js<number>(ANA, `(async () => (await (await fetch('/api/session')).json()).lookRev)()`);
      // falha temporária: a rede para de alcançar /api/look; a alteração fica guardada e a interface diz isso
      js(ANA, `(() => { window.__realFetch = window.fetch; window.fetch = (u, i) => String(u).includes('/api/look') ? Promise.reject(new TypeError('offline')) : window.__realFetch(u, i); return 'ok'; })()`);
      ab(ANA, ['find', 'role', 'radio', 'click', '--name', 'Mel']);
      ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Salvar']);
      await until('aviso de falha', () => acct(ANA).startsWith('Sem conexão'), 10_000);
      const failLabel = acct(ANA);
      const lookB = look(ANA);
      const pendingStored = js<boolean>(ANA, `Object.keys(localStorage).some((k) => k.startsWith('vizin.account.look.pending:'))`);
      ab(ANA, ['screenshot', `${OUT}/look-sync-offline.png`]);
      // fecha/recarrega a página sem ter salvo na conta: na volta, a alteração é recuperada e enviada
      ab(ANA, ['reload']);
      await until('Ana de volta, sem tela de entrada', () => online(ANA, 0));
      await until('pendente enviada após recarregar', () => acct(ANA) === 'Salvo na conta', 15_000);
      const server = js<{ look: unknown; lookRev: number }>(ANA, `(async () => JSON.stringify(await (await fetch('/api/session')).json()))()`);
      const back = js<{ entry: boolean; you: string; look: string }>(ANA, `JSON.stringify({ entry: !!document.querySelector('.vz-entry'), you: __vizin.mp.session.self?.id, look: JSON.stringify(__vizin.player.look) })`);
      const same = (a: unknown, b: unknown) => { try { expect(a).toEqual(b); return true; } catch { return false; } };
      report.lookSync = {
        editorMessage: editorMsg, accountLabelRightAfterSave: right, offlineLabel: failLabel, pendingStoredWhileOffline: pendingStored,
        changedA: !same(lookA, lookB), recoveredAfterReload: same(JSON.parse(back.look), lookB),
        serverHasLatest: same(server.look, lookB), serverRevIncreased: server.lookRev > revA,
      };
      expect(editorMsg).toContain('neste navegador');
      expect(right).not.toBe('Salvo na conta');
      report.resume = { entryShown: back.entry, sameId: back.you === anaId, sameLook: same(JSON.parse(back.look), lookB) };
      expect(report.resume).toEqual({ entryShown: false, sameId: true, sameLook: true });
      expect(report.lookSync).toMatchObject({ pendingStoredWhileOffline: true, changedA: true, recoveredAfterReload: true, serverHasLatest: true, serverRevIncreased: true });

      // Bia: nickname já em uso (forma canônica) e depois outro
      ab(BIA, ['open', url]);
      await until('tela de entrada (Bia)', () => entryOpen(BIA));
      ab(BIA, ['fill', '#vz-entry-nick', 'ana_teste']);
      ab(BIA, ['check', '#vz-entry-adult']);
      ab(BIA, ['check', '#vz-entry-terms']);
      ab(BIA, ['click', '.vz-entry-go']);
      await until('mensagem de duplicidade', () => errText(BIA).includes('já está em uso'));
      report.duplicateMessage = errText(BIA);
      ab(BIA, ['screenshot', `${OUT}/entry-duplicate.png`]);
      ab(BIA, ['fill', '#vz-entry-nick', 'Bia']);
      ab(BIA, ['click', '.vz-entry-go']);
      report.twoPlayersMs = await until('os dois se vendo', () => online(ANA, 1) && online(BIA, 1));
      const names = js<string[]>(BIA, `JSON.stringify([...__vizin.mp.session.peers.values()].map((p) => p.name))`);
      report.peerNamesSeenByBia = names;
      expect(names).toEqual(['Ana.Teste']);
      ab(ANA, ['screenshot', `${OUT}/entry-in-room.png`]);
      report.ok = true;
    } finally {
      for (const s of [ANA, BIA]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-entry.json`, `${JSON.stringify(report, null, 2)}\n`);
    }
  }, 240_000);
});
