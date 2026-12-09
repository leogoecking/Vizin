// E2E dos assentos (P1.5a) com dois navegadores reais (agent-browser/Chromium) contra o Worker +
// RoomDO + D1 local (`wrangler dev`, AUTH_MODE=session). Exercita o caminho da interface: clique no
// móvel (RoomUI.click → caminhada → pendência → pedido `sit` ao chegar), tecla E real para levantar,
// teclado real para o levantar implícito, e o aviso de assento ocupado. Confere o que é DESENHADO
// do outro lado (World do observador), quadro a quadro: o remoto nunca aparece sentado enquanto
// ainda anda. Pose provisória (a arte de sentar é da P1.5b). Evidência: docs/evidence/p1.5a/.
//
//   npm run net:e2e-seats    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';
import { scene } from '../../server/src/room/factory';

const OUT = 'docs/evidence/p1.5a';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8797);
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
    await sleep(200);
  }
}

const ANA = `vz-e2e-seat-ana-${process.pid}`;
const BIA = `vz-e2e-seat-bia-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };

const entryOpen = (s: string) => js<boolean>(s, `!!document.querySelector('.vz-entry')`);
const online = (s: string, peers: number) => js<boolean>(s, `!!window.__vizin?.mp && __vizin.mp.transport.status === 'online' && __vizin.mp.peerCount === ${peers}`);
const selfId = (s: string) => js<string>(s, '__vizin.mp.session.self.id');
const seated = (s: string) => js<string | null>(s, `__vizin.mp.session.selfSeat?.id ?? null`);
/** Assento do avatar `id` como o World do observador o desenha. */
const remoteSeat = (s: string, id: string) => js<string | null>(s, `__vizin.world.avatars.get('net:${id}')?.seat?.id ?? null`);
const toast = (s: string) => js<string>(s, `(() => { const t = document.querySelector('.vz-toast'); return t.classList.contains('on') ? t.textContent : ''; })()`);
const prompt = (s: string) => js<string>(s, `(() => { const p = document.querySelector('.vz-prompt'); return p.hidden ? '' : p.textContent; })()`);

async function signup(s: string, url: string, nick: string, peers: number): Promise<void> {
  ab(s, ['open', url]);
  await until(`entrada ${nick}`, () => entryOpen(s));
  ab(s, ['fill', '#vz-entry-nick', nick]);
  ab(s, ['check', '#vz-entry-adult']);
  ab(s, ['check', '#vz-entry-terms']);
  ab(s, ['click', '.vz-entry-go']);
  await until(`${nick} online`, () => online(s, peers) && !entryOpen(s));
}

/**
 * Clica com o mouse real no móvel do assento: acha um pixel do sprite (o mesmo `pickFurniture` da
 * tela) sobre o assento e clica nele. Devolve se a RoomUI ficou com "Sentar" pendente.
 */
async function clickSeat(s: string, seatId: string): Promise<boolean> {
  const seat = scene.seats.find((x) => x.id === seatId)!;
  const c = js<{ x: number; y: number } | null>(s, `(() => {
    const r = __vizin.renderer;
    for (const z of [4, 8, 12, 16, 20, 24]) for (const dx of [0, -0.2, 0.2]) for (const dy of [0, -0.2, 0.2]) {
      const c = r.toClient(${seat.tile[0]} + 0.5 + dx, ${seat.tile[1]} + 0.5 + dy, z);
      if (r.pickFurniture(c.x, c.y) === '${seat.furniture}') return JSON.stringify({ x: Math.round(c.x), y: Math.round(c.y) });
    }
    return null;
  })()`);
  if (!c) return false;
  ab(s, ['mouse', 'move', String(c.x), String(c.y)]);
  ab(s, ['mouse', 'down', 'left']);
  ab(s, ['mouse', 'up', 'left']);
  await sleep(100);
  return js<string | null>(s, '__vizin.roomUI.state.pending') === 'Sentar' || seated(s) === seatId;
}

/** Grava, a cada quadro do observador, como o remoto `id` é desenhado (assento, posição, andando). */
function record(s: string, id: string): void {
  js(s, `(() => { window.__seatRec = []; const loop = () => { const a = __vizin.world.avatars.get('net:${id}');
    if (a) __seatRec.push({ t: performance.now(), seat: a.seat?.id ?? null, x: a.pos.x, y: a.pos.y, moving: !!a.external?.moving });
    requestAnimationFrame(loop); }; requestAnimationFrame(loop); return 1; })()`);
}

describe.skipIf(process.env.VZ_E2E === '0')('E2E: assentos (P1.5a)', () => {
  it('sentar pela interface, ver o outro sentar sem teletransporte, levantar com E e andando, assento ocupado', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, auth: { signup: true } });
    const url = `${dev.url}/?net=staging`;
    const seat = scene.seats.find((x) => x.id === 'sofa-lounge#0')!;
    const access = { x: seat.access[0] + 0.5, y: seat.access[1] + 0.5 };
    try {
      for (const s of [ANA, BIA]) ab(s, ['set', 'viewport', '1280', '800']);
      await signup(ANA, url, 'Ana.Senta', 0);
      await signup(BIA, url, 'Bia.Olha', 1);
      await until('Ana vê Bia', () => online(ANA, 1));
      const ana = selfId(ANA);
      const bia = selfId(BIA);

      // ---- Ana clica no sofá: anda, chega e senta (pedido ao servidor, confirmado pelo eco) ----
      record(BIA, ana);
      expect(await clickSeat(ANA, seat.id)).toBe(true);
      const sitMs = await until('Ana sentada', () => seated(ANA) === seat.id, 20_000);
      await until('Bia vê Ana sentada', () => remoteSeat(BIA, ana) === seat.id);
      await sleep(500);
      const rec = js<Array<{ seat: string | null; x: number; y: number; moving: boolean }>>(BIA, 'JSON.stringify(__seatRec)');
      const first = rec.findIndex((r) => r.seat === seat.id);
      const before = rec[first - 1];
      const drawnAt = js<{ x: number; y: number; dir: string }>(BIA, `(() => { const a = __vizin.world.avatars.get('net:${ana}'); return JSON.stringify({ x: a.pos.x, y: a.pos.y, dir: a.dir }); })()`);
      report.sit = {
        seat: seat.id, clickToSeatedMs: sitMs, observerFrames: rec.length, firstSeatedFrame: first,
        beforeFirstSeated: before, seatedWhileMoving: rec.filter((r) => r.seat && r.moving).length, drawnAt, prompt: prompt(ANA),
      };
      expect(first).toBeGreaterThan(0);
      expect(before.moving).toBe(false);
      expect(Math.hypot(before.x - access.x, before.y - access.y)).toBeLessThan(0.05);
      expect(rec.filter((r) => r.seat && r.moving)).toHaveLength(0);
      expect(drawnAt).toEqual({ x: seat.tile[0] + 0.5, y: seat.tile[1] + 0.5, dir: seat.facing });
      expect(prompt(ANA)).toContain('Levantar');
      ab(BIA, ['screenshot', `${OUT}/bia-ve-ana-sentada.png`]);
      ab(ANA, ['screenshot', `${OUT}/ana-sentada.png`]);

      // ---- Bia tenta o mesmo assento: anda, chega, pede e recebe o aviso ----
      expect(await clickSeat(BIA, seat.id)).toBe(true);
      await until('aviso de ocupado', () => toast(BIA) === 'Esse lugar já está ocupado', 20_000);
      report.taken = { toast: toast(BIA), biaSeated: seated(BIA), anaStill: seated(ANA) };
      expect(seated(BIA)).toBeNull();
      expect(seated(ANA)).toBe(seat.id);
      ab(BIA, ['screenshot', `${OUT}/bia-assento-ocupado.png`]);

      // ---- Ana levanta com a tecla E (real) ----
      ab(ANA, ['press', 'e']);
      await until('Ana em pé', () => seated(ANA) === null);
      await until('Bia vê Ana em pé', () => remoteSeat(BIA, ana) === null);
      // ---- Bia (já no acesso) senta agora com E ----
      await until('Bia vê o aviso de sentar', () => prompt(BIA).includes('Sentar'));
      ab(BIA, ['press', 'e']);
      await until('Bia sentada', () => seated(BIA) === seat.id);
      await until('Ana vê Bia sentada', () => remoteSeat(ANA, bia) === seat.id);

      // ---- Bia levanta andando (teclado real): levantar implícito ----
      ab(BIA, ['keydown', 'w']);
      await sleep(400);
      ab(BIA, ['keyup', 'w']);
      await until('Bia em pé (andou)', () => seated(BIA) === null);
      await until('Ana vê Bia em pé', () => remoteSeat(ANA, bia) === null);
      const serverSeat = js<string | null>(ANA, `(() => { const p = __vizin.mp.session.peers.get('${bia}'); return p.remote.seatAt(__vizin.mp.session.renderT())?.id ?? null; })()`);
      report.implicitStand = { biaSeated: seated(BIA), anaSeesBia: remoteSeat(ANA, bia), timeline: serverSeat };
      expect(serverSeat).toBeNull();
      report.stats = { ana: js(ANA, 'JSON.stringify(__vizin.mp.session.seatStats)'), bia: js(BIA, 'JSON.stringify(__vizin.mp.session.seatStats)') };
      report.ok = true;
    } finally {
      for (const s of [ANA, BIA]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-seats.json`, JSON.stringify(report, null, 2) + '\n');
    }
  }, 300_000);
});
