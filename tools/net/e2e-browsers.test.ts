// E2E com navegadores reais (P1.1): dois Chromium (agent-browser) contra o Worker + RoomDO no
// runtime local da Cloudflare (`wrangler dev`). Cobre CA-01 (teclado e clique, mesmo tile), CA-09
// (queda de 20 s), CA-11 (aparência pelo editor < 1 s; aparência adulterada saneada), R1/R2/R3/R5
// no navegador e o modo remoto (N1). Evidência: docs/evidence/p1.1/e2e-browsers.{json,md} + capturas.
//
//   npm run net:e2e          (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
//
// O segredo de admissão é aleatório por execução (devserver.ts) e os tokens não são gravados.
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';
import { mint } from './mint-token.mjs';

const OUT = 'docs/evidence/p1.1';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8793);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ab(session: string, args: string[], input?: string): string {
  return execFileSync(AB[0], [...AB.slice(1), '--session', session, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
}
/** Avalia JS na página e devolve o valor (o script devolve JSON.stringify(...) quando é objeto). */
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
    if (fn()) return Date.now() - t;
    if (Date.now() - t > ms) throw new Error(`tempo esgotado: ${what}`);
    await sleep(250);
  }
}

const ANA = `vz-e2e-ana-${process.pid}`;
const BIA = `vz-e2e-bia-${process.pid}`;
const OFF = `vz-e2e-off-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };

/** Estado de quem joga e de como o outro o vê. */
const selfOf = (s: string) => js<{ x: number; y: number; moving: boolean; tile: string }>(s, `(() => { const p = __vizin.player; return JSON.stringify({ x: p.pos.x, y: p.pos.y, moving: p.state === 'walk', tile: Math.floor(p.pos.x) + ',' + Math.floor(p.pos.y) }); })()`);
const seenBy = (s: string, id: string) => js<{ x: number; y: number; moving: boolean; tile: string; n: number } | null>(s, `(() => { const a = __vizin.world.avatars.get('net:${id}'); if (!a) return 'null'; return JSON.stringify({ x: a.pos.x, y: a.pos.y, moving: a.state === 'walk', tile: Math.floor(a.pos.x) + ',' + Math.floor(a.pos.y), n: [...__vizin.world.avatars.keys()].filter((k) => k.startsWith('net:')).length }); })()`);

async function settle(mover: string, observer: string, id: string): Promise<{ self: ReturnType<typeof selfOf>; seen: NonNullable<ReturnType<typeof seenBy>>; err: number }> {
  await until('parar', () => { const a = selfOf(mover); const b = seenBy(observer, id); return !a.moving && !!b && !b.moving; }, 15_000);
  await sleep(600);
  const self = selfOf(mover);
  const seen = seenBy(observer, id)!;
  return { self, seen, err: Math.hypot(self.x - seen.x, self.y - seen.y) };
}

describe.skipIf(process.env.VZ_E2E === '0')('E2E: dois navegadores reais', () => {
  it('CA-01, CA-09, CA-11, R1–R5 e N1 no navegador', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, logLevel: 'log' });
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const link = (id: string) => `${dev.url}/?net=staging#token=${mint(dev.secret, id, exp)}`;
    try {
      for (const s of [ANA, BIA, OFF]) ab(s, ['set', 'viewport', '1280', '800']);
      ab(ANA, ['open', link('ana')]);
      ab(BIA, ['open', link('bia')]);
      const online = (s: string) => js<boolean>(s, `!!window.__vizin?.mp && __vizin.mp.transport.status === 'online' && __vizin.mp.peerCount === 1`);
      report.connectMs = await until('os dois online e se vendo', () => online(ANA) && online(BIA));
      expect(js<boolean>(ANA, `location.href.includes('token')`)).toBe(false); // token fora da barra

      // ---- R3/R5: experiência padrão sem HUD técnico nem NPCs; ?debug=1 mostra ----
      const hudText = (s: string) => js<string>(s, `document.getElementById('hud').textContent`);
      const ux = {
        multiplayerAvatars: js<string[]>(ANA, `JSON.stringify([...__vizin.world.avatars.keys()])`),
        multiplayerHudHasFps: hudText(ANA).includes('fps'),
      };
      ab(OFF, ['open', `${dev.url}/`]);
      await until('offline pronto', () => js<boolean>(OFF, `!!window.__vizin`));
      await sleep(800);
      Object.assign(ux, { offlineAvatars: js<number>(OFF, `__vizin.world.avatars.size`), offlineHudHasFps: hudText(OFF).includes('fps') });
      ab(OFF, ['open', `${dev.url}/?debug=1`]);
      await until('debug pronto', () => js<boolean>(OFF, `!!window.__vizin`));
      await sleep(800);
      Object.assign(ux, { debugAvatars: js<number>(OFF, `__vizin.world.avatars.size`), debugHudHasFps: hudText(OFF).includes('fps') });
      ab(OFF, ['open', `${dev.url}/?npcs=50`]);
      await until('npcs sem debug', () => js<boolean>(OFF, `!!window.__vizin`));
      await sleep(500);
      Object.assign(ux, { npcsParamWithoutDebug: js<number>(OFF, `__vizin.world.avatars.size`) });
      ab(OFF, ['screenshot', `${OUT}/browser-debug-off.png`]);
      report.ux = ux;
      expect(ux).toMatchObject({ multiplayerAvatars: ['player', 'net:bia'], multiplayerHudHasFps: false, offlineAvatars: 1, offlineHudHasFps: false, debugAvatars: 3, debugHudHasFps: true, npcsParamWithoutDebug: 1 });

      // ---- CA-01 teclado: ana anda com D, bia anda com W; cada um vê o outro no mesmo ponto ----
      ab(ANA, ['record', 'start', `${OUT}/ca01-ana.webm`, '--fps', '10']);
      ab(ANA, ['keydown', 'd']); await sleep(900); ab(ANA, ['keyup', 'd']);
      const kA = await settle(ANA, BIA, 'ana');
      ab(BIA, ['keydown', 's']); await sleep(700); ab(BIA, ['keyup', 's']);
      const kB = await settle(BIA, ANA, 'bia');
      // ---- CA-01 clique: ana clica num tile livre a ~4 tiles; os dois terminam no mesmo tile ----
      const target = js<{ x: number; y: number; cx: number; cy: number }>(ANA, `(() => {
        const p = __vizin.player.pos, m = __vizin.world.map;
        for (const [dx, dy] of [[4,0],[3,1],[0,3],[-3,0],[2,-2],[0,-3]]) {
          const x = Math.floor(p.x) + dx, y = Math.floor(p.y) + dy;
          if (x < 0 || y < 0 || x >= m.width || y >= m.height || !m.isWalkable(x, y)) continue;
          const c = __vizin.renderer.toClient(x + 0.5, y + 0.5, 0);
          if (__vizin.renderer.pickFurniture(c.x, c.y)) continue;
          return JSON.stringify({ x, y, cx: c.x, cy: c.y });
        }
        return 'null'; })()`);
      expect(target).not.toBeNull();
      ab(ANA, ['mouse', 'move', String(target.cx), String(target.cy)]);
      ab(ANA, ['mouse', 'down', 'left']); ab(ANA, ['mouse', 'up', 'left']);
      const cA = await settle(ANA, BIA, 'ana');
      ab(ANA, ['record', 'stop']);
      report.ca01 = {
        keyboardAna: { tile: kA.self.tile, seenTile: kA.seen.tile, err: kA.err },
        keyboardBia: { tile: kB.self.tile, seenTile: kB.seen.tile, err: kB.err },
        click: { target: `${target.x},${target.y}`, tile: cA.self.tile, seenTile: cA.seen.tile, err: cA.err },
      };
      for (const r of [kA, kB, cA]) { expect(r.seen.tile).toBe(r.self.tile); expect(r.err).toBeLessThan(0.01); expect(r.seen.n).toBe(1); }
      expect(cA.self.tile).toBe(`${target.x},${target.y}`);

      // ---- CA-11: aparência pelo editor de verdade; medido dentro das páginas ----
      js(ANA, `(() => { window.__sent = []; const t = __vizin.mp.transport, o = t.send.bind(t); t.send = (x) => { if (x.includes('"t":"look"')) __sent.push(performance.timeOrigin + performance.now()); return o(x); }; return 'ok'; })()`);
      js(BIA, `(() => { window.__applied = []; let last = JSON.stringify(__vizin.world.avatars.get('net:ana').look);
        const tick = () => { const a = __vizin.world.avatars.get('net:ana'); const cur = a && JSON.stringify(a.look); if (cur && cur !== last) { __applied.push({ at: performance.timeOrigin + performance.now(), skin: a.look.skin }); last = cur; } requestAnimationFrame(tick); };
        requestAnimationFrame(tick); return 'ok'; })()`);
      ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Personalizar']);
      const skins = ['Porcelana', 'Mel', 'Cacau', 'Areia', 'Ébano'];
      for (const s of skins) {
        ab(ANA, ['find', 'role', 'radio', 'click', '--name', s]);
        ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Salvar']);
        await sleep(1200);
      }
      ab(ANA, ['screenshot', `${OUT}/browser-ana-editor.png`]);
      ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Fechar editor']);
      await sleep(800);
      const sent = js<number[]>(ANA, `JSON.stringify(__sent)`);
      const applied = js<Array<{ at: number; skin: string }>>(BIA, `JSON.stringify(__applied)`);
      const lat = sent.map((t, i) => (applied[i] ? Math.round(applied[i].at - t) : null));
      const anaLook = js<{ skin: string }>(ANA, `JSON.stringify(__vizin.player.look)`);
      const biaSees = js<{ skin: string }>(BIA, `JSON.stringify(__vizin.world.avatars.get('net:ana').look)`);
      report.ca11 = { saves: skins.length, sent: sent.length, applied: applied.length, latencyMs: lat, maxMs: Math.max(...(lat as number[])), finalEqual: JSON.stringify(anaLook) === JSON.stringify(biaSees), lookStats: js(ANA, `JSON.stringify(__vizin.mp.session.lookStats)`) };
      expect(sent.length).toBe(skins.length);
      expect(applied.length).toBe(skins.length);
      expect(Math.max(...(lat as number[]))).toBeLessThan(1000);
      expect(JSON.stringify(anaLook)).toBe(JSON.stringify(biaSees));

      // ---- CA-11: aparência adulterada enviada à mão (pelo console, fora do editor) ----
      const evil = js<{ look: Record<string, unknown> }>(BIA, `(() => {
        const q = ++__vizin.mp.session.q;
        __vizin.mp.transport.send(JSON.stringify({ t: 'look', q, look: { body: 'admin', skin: '#000000', hairColor: 'javascript:alert(1)', expression: '<img src=x onerror=alert(1)>', items: { hat: { id: '<script>alert(1)</script>' }, top: { id: 'top.nao-existe' } } } }));
        return JSON.stringify({ q }); })()`);
      void evil;
      await sleep(1500);
      const sanitized = js<Record<string, unknown>>(ANA, `JSON.stringify(__vizin.world.avatars.get('net:bia').look)`);
      report.ca11Tampered = { seenByAna: sanitized, biaOnline: js<string>(BIA, `__vizin.mp.transport.status`), anaHudHasScript: hudText(ANA).includes('<') };
      expect(JSON.stringify(sanitized)).not.toMatch(/admin|#000000|javascript|onerror|script|nao-existe/);
      expect(js<string>(BIA, `__vizin.mp.transport.status`)).toBe('online');

      // ---- R1/R2 no navegador: clique num móvel e depois teclado / editor ----
      const furn = js<{ cx: number; cy: number; id: string } | null>(ANA, `(() => {
        for (const f of __vizin.scene.furniture) {
          if (!__vizin.scene.interactions.some((i) => i.furniture === f.id) && !__vizin.scene.seats.some((x) => x.furniture === f.id)) continue;
          const c = __vizin.renderer.toClient(f.x + Math.max(f.w, 1) / 2, f.y + Math.max(f.h, 1) / 2, Math.min(f.def.height || 10, 30) / 2);
          if (__vizin.renderer.pickFurniture(c.x, c.y) === f.id && c.x > 0 && c.y > 0 && c.x < innerWidth && c.y < innerHeight) return JSON.stringify({ cx: c.x, cy: c.y, id: f.id });
        }
        return 'null'; })()`);
      const r12: Record<string, unknown> = { furniture: furn?.id ?? null };
      if (furn) {
        const pending = () => js<{ pending: string | null; cancels: Record<string, number> }>(ANA, `JSON.stringify(__vizin.roomUI.state)`);
        ab(ANA, ['mouse', 'move', String(furn.cx), String(furn.cy)]); ab(ANA, ['mouse', 'down', 'left']); ab(ANA, ['mouse', 'up', 'left']);
        r12.afterClick = pending().pending;
        ab(ANA, ['keydown', 'w']); await sleep(150); ab(ANA, ['keyup', 'w']);
        r12.afterKeyboard = pending();
        ab(ANA, ['mouse', 'move', String(furn.cx), String(furn.cy)]); ab(ANA, ['mouse', 'down', 'left']); ab(ANA, ['mouse', 'up', 'left']);
        ab(ANA, ['press', 'c']);
        await sleep(300);
        r12.afterEditor = pending();
        r12.interactionsRouted = js<number>(ANA, `__vizin.mp.interactionStats.requested`);
        ab(ANA, ['find', 'role', 'button', 'click', '--name', 'Fechar editor']);
        expect(r12.afterClick).not.toBeNull();
        expect((r12.afterKeyboard as { pending: string | null }).pending).toBeNull();
        expect((r12.afterEditor as { pending: string | null; cancels: Record<string, number> }).pending).toBeNull();
        expect((r12.afterEditor as { cancels: Record<string, number> }).cancels.paused).toBeGreaterThanOrEqual(1);
      }
      report.r1r2 = r12;

      // ---- CA-09: queda de rede de 20 s; volta sozinho, mesma posição, sem duplicar ----
      await settle(ANA, BIA, 'ana');
      const before = selfOf(ANA);
      const lookOf = (who: string, expr: string) => JSON.stringify(js(who, `JSON.stringify(${expr})`));
      const lookBefore = lookOf(BIA, `__vizin.world.avatars.get('net:ana').look`);
      ab(ANA, ['set', 'offline', 'on']);
      js(ANA, `(__vizin.mp.transport.ws.close(4999, 'network'), 'ok')`);
      await sleep(20_000);
      const during = js<string>(ANA, `__vizin.mp.transport.status`);
      ab(ANA, ['set', 'offline', 'off']);
      const back = await until('reconectar', () => js<string>(ANA, `__vizin.mp.transport.status`) === 'online' && !!seenBy(BIA, 'ana'), 60_000);
      await sleep(1000);
      const after = selfOf(ANA);
      const seenAfter = seenBy(BIA, 'ana')!;
      report.ca09 = { statusDuringDrop: during, reconnectAfterNetworkBackMs: back, before: before.tile, after: after.tile, seenByBia: seenAfter.tile, duplicates: seenAfter.n, lookPreserved: lookBefore === lookOf(BIA, `__vizin.world.avatars.get('net:ana').look`) && lookBefore === lookOf(ANA, `__vizin.player.look`), welcomes: js<number>(ANA, `__vizin.mp.session.stats.welcomes`) };
      expect(during).toBe('reconnecting');
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.01);
      expect(seenAfter.tile).toBe(after.tile);
      expect(seenAfter.n).toBe(1);
      expect(report.ca09).toMatchObject({ lookPreserved: true });

      ab(ANA, ['screenshot', `${OUT}/browser-ana.png`]);
      ab(BIA, ['screenshot', `${OUT}/browser-bia.png`]);
      report.frames = { ana: js(ANA, `JSON.stringify((() => { const p = __vizin.perf(); return { fps: Math.round(p.fps), p95: Math.round(p.frameP95Ms) }; })())`), bia: js(BIA, `JSON.stringify((() => { const p = __vizin.perf(); return { fps: Math.round(p.fps), p95: Math.round(p.frameP95Ms) }; })())`) };
      // épocas do objeto (log do workerd): > 1 prova que ele hibernou/foi reconstruído durante a execução
      report.roomWakes = dev.log.filter((l) => l.includes('"room_wake"')).length;
      report.finishedAt = new Date().toISOString();
    } finally {
      for (const s of [ANA, BIA, OFF]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      writeFileSync(`${OUT}/e2e-browsers.json`, `${JSON.stringify(report, null, 2)}\n`);
    }
  }, 240_000);
});
