// E2E do hotfix de nicknames (P1.2a) com dois navegadores reais (agent-browser/Chromium) contra o
// Worker + RoomDO + D1 local (`wrangler dev`, AUTH_MODE=session). Confere o que é DESENHADO (rótulos
// do PixiRenderer), não só o que a sessão recebe: entrada, movimentação (o rótulo acompanha e nada é
// recriado), zoom (tamanho constante na tela), ambiente escuro, reconexão (queda e recarga) e
// desconexão (o rótulo some). Evidência: docs/evidence/p1.2a-nicknames/ (JSON + capturas).
//
//   npm run net:e2e-nicknames    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';

const OUT = 'docs/evidence/p1.2a-nicknames';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8795);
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

const ANA = `vz-e2e-nick-ana-${process.pid}`;
const BIA = `vz-e2e-nick-bia-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };

const entryOpen = (s: string) => js<boolean>(s, `!!document.querySelector('.vz-entry')`);
const online = (s: string, peers: number) => js<boolean>(s, `!!window.__vizin?.mp && __vizin.mp.transport.status === 'online' && __vizin.mp.peerCount === ${peers}`);

interface LabelSeen { id: string; text: string; x: number; y: number; visible: boolean; w: number; h: number; ax: number; ay: number }
/** Rótulos desenhados + a posição na tela dos pés do avatar de cada um (para conferir que segue). */
const labels = (s: string) => js<LabelSeen[]>(s, `JSON.stringify(__vizin.renderer.nameLabels().map((l) => {
  const a = __vizin.world.avatars.get(l.id); const p = a ? __vizin.renderer.toClient(a.pos.x, a.pos.y) : { x: NaN, y: NaN };
  return { ...l, ax: p.x, ay: p.y }; }))`);
const stats = (s: string) => js<{ created: number; retexts: number; destroyed: number }>(s, 'JSON.stringify(__vizin.renderer.labelStats)');
/** O rótulo está centrado sobre o avatar e acima da cabeça (tolerância: 1 quadro de movimento). */
const overHead = (l: LabelSeen, tol = 6) => Math.abs(l.x - l.ax) <= tol && l.y < l.ay - 20;
/** Nenhum par de rótulos se sobrepõe na tela (x é o centro; y é a base do fundo). */
const noOverlap = (ls: LabelSeen[]) => ls.every((p, i) => ls.every((q, j) => j <= i
  || !(Math.abs(p.x - q.x) < (p.w + q.w) / 2 && p.y - p.h < q.y && q.y - q.h < p.y)));

async function signup(s: string, url: string, nick: string, peers: number): Promise<void> {
  ab(s, ['open', url]);
  await until(`entrada ${nick}`, () => entryOpen(s));
  ab(s, ['fill', '#vz-entry-nick', nick]);
  ab(s, ['check', '#vz-entry-adult']);
  ab(s, ['check', '#vz-entry-terms']);
  ab(s, ['click', '.vz-entry-go']);
  await until(`${nick} online`, () => online(s, peers) && !entryOpen(s));
}

describe.skipIf(process.env.VZ_E2E === '0')('E2E: nicknames acima dos avatares (hotfix P1.2a)', () => {
  it('entrada, movimentação, zoom, ambiente escuro, reconexão e desconexão em dois navegadores', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, auth: { signup: true } });
    const url = `${dev.url}/?net=staging`;
    try {
      for (const s of [ANA, BIA]) ab(s, ['set', 'viewport', '1280', '800']);
      // ---- entrada ----
      await signup(ANA, url, 'Ana.Teste', 0);
      await signup(BIA, url, 'Bia_Noite', 1);
      await until('Ana vê Bia', () => online(ANA, 1));
      const anaId = js<string>(ANA, '__vizin.mp.session.self.id');
      const remoteAna = `net:${anaId}`;
      await until('rótulos nos dois', () => labels(ANA).length === 2 && labels(BIA).length === 2);
      const la = labels(ANA), lb = labels(BIA);
      const byText = (ls: LabelSeen[]) => Object.fromEntries(ls.map((l) => [l.text, l]));
      report.entry = {
        ana: la.map((l) => ({ id: l.id, text: l.text, overHead: overHead(l), w: Math.round(l.w), h: Math.round(l.h) })),
        bia: lb.map((l) => ({ id: l.id, text: l.text, overHead: overHead(l), w: Math.round(l.w), h: Math.round(l.h) })),
        sameSpotBothReadable: noOverlap(la) && noOverlap(lb),
      };
      expect(noOverlap(la) && noOverlap(lb)).toBe(true); // as duas entram pela mesma porta
      expect(Object.keys(byText(la)).sort()).toEqual(['Ana.Teste', 'Bia_Noite']);
      expect(Object.keys(byText(lb)).sort()).toEqual(['Ana.Teste', 'Bia_Noite']);
      expect(byText(lb)['Ana.Teste'].id).toBe(remoteAna);
      for (const l of [...la, ...lb]) { expect(l.visible).toBe(true); expect(overHead(l)).toBe(true); expect(l.w).toBeGreaterThan(20); }
      ab(ANA, ['screenshot', `${OUT}/ana-entrada.png`]);
      ab(BIA, ['screenshot', `${OUT}/bia-entrada.png`]);

      // ---- movimentação: na tela de Bia, o rótulo de Ana acompanha; nada é recriado ----
      const s0 = stats(BIA);
      const from = labels(BIA).find((l) => l.id === remoteAna)!;
      expect(js<boolean>(ANA, '__vizin.mp.moveTo({ x: 7, y: 6 })')).toBe(true);
      const samples: Array<{ dx: number; above: number }> = [];
      for (let i = 0; i < 12; i++) {
        await sleep(150);
        const l = labels(BIA).find((x) => x.id === remoteAna)!;
        samples.push({ dx: Math.round((l.x - l.ax) * 10) / 10, above: Math.round(l.ay - l.y) });
      }
      await sleep(1500);
      const to = labels(BIA).find((l) => l.id === remoteAna)!;
      const s1 = stats(BIA);
      report.movement = { moved: Math.round(Math.hypot(to.ax - from.ax, to.ay - from.ay)), samples, statsBefore: s0, statsAfter: s1 };
      expect(Math.hypot(to.ax - from.ax, to.ay - from.ay)).toBeGreaterThan(30);
      for (const x of samples) expect(Math.abs(x.dx)).toBeLessThanOrEqual(6);
      expect(overHead(to)).toBe(true);
      expect(s1).toEqual(s0); // nenhum rótulo criado nem texto refeito durante o movimento
      ab(BIA, ['screenshot', `${OUT}/bia-movimento.png`]);

      // ---- zoom e câmera: tamanho na tela constante, segue o avatar ----
      const before = labels(BIA);
      js(BIA, '__vizin.renderer.zoomBy(2)');
      await sleep(900);
      const zoomed = labels(BIA);
      report.zoom = before.map((b) => { const z = zoomed.find((x) => x.id === b.id)!; return { text: b.text, h: [Math.round(b.h), Math.round(z.h)], overHead: overHead(z) }; });
      for (const z of zoomed) { expect(overHead(z)).toBe(true); expect(Math.abs(z.h - before.find((b) => b.id === z.id)!.h)).toBeLessThan(1); }
      ab(BIA, ['screenshot', `${OUT}/bia-zoom.png`]);
      // ambiente mais escuro (variação histórica da P0.2): o rótulo fica acima do mapa de luz
      js(BIA, '__vizin.renderer.setAmbient(0x38405a)');
      await sleep(400);
      ab(BIA, ['screenshot', `${OUT}/bia-ambiente-escuro.png`]);
      js(BIA, `__vizin.renderer.setAmbient(${0x6a789e})`);
      js(BIA, '__vizin.renderer.zoomBy(-2)');

      // ---- reconexão: queda da conexão de Ana (sem recarregar) e recarga da página ----
      js(ANA, '(() => { __vizin.mp.transport.ws.close(); return "ok"; })()');
      await until('Ana reconectada', () => online(ANA, 1), 30_000);
      await until('rótulos após queda', () => labels(ANA).length === 2 && labels(BIA).some((l) => l.id === remoteAna && l.text === 'Ana.Teste'), 15_000);
      ab(ANA, ['reload']);
      await until('Ana de volta após recarregar', () => online(ANA, 1) && !entryOpen(ANA), 30_000);
      await until('rótulos após recarregar', () => labels(ANA).length === 2 && labels(BIA).filter((l) => l.text === 'Ana.Teste').length === 1, 15_000);
      report.reconnect = { ana: labels(ANA).map((l) => l.text).sort(), bia: labels(BIA).map((l) => l.text).sort(), anaOverHead: labels(ANA).every((l) => overHead(l)) };
      expect(report.reconnect).toEqual({ ana: ['Ana.Teste', 'Bia_Noite'], bia: ['Ana.Teste', 'Bia_Noite'], anaOverHead: true });
      ab(ANA, ['screenshot', `${OUT}/ana-reconectada.png`]);

      // ---- desconexão: Ana fecha o navegador; o rótulo some na tela de Bia ----
      ab(ANA, ['close']);
      await until('Bia sem Ana', () => online(BIA, 0), 30_000);
      await until('rótulo de Ana removido', () => labels(BIA).length === 1, 5000);
      const left = labels(BIA);
      report.disconnect = { bia: left.map((l) => l.text), statsBia: stats(BIA), avatarGone: !js<boolean>(BIA, `__vizin.world.avatars.has(${JSON.stringify(remoteAna)})`) };
      expect(report.disconnect).toMatchObject({ bia: ['Bia_Noite'], avatarGone: true });
      ab(BIA, ['screenshot', `${OUT}/bia-apos-desconexao.png`]);
      report.ok = true;
    } finally {
      for (const s of [ANA, BIA]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-nicknames.json`, JSON.stringify(report, null, 2) + '\n');
    }
  }, 300_000);
});
