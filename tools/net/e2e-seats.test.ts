// E2E dos assentos (P1.5a) com dois navegadores reais (agent-browser/Chromium) contra o Worker +
// RoomDO + D1 local (`wrangler dev`, AUTH_MODE=session). Exercita o caminho da interface: clique no
// móvel (RoomUI.click → caminhada → pendência → pedido `sit` ao chegar), tecla E real para levantar,
// teclado real para o levantar implícito, e o aviso de assento ocupado. Confere o que é DESENHADO
// do outro lado (World do observador), quadro a quadro: o remoto nunca aparece sentado enquanto
// ainda anda. P1.5b: a pose sentada definitiva nos 7 tipos de móvel e nas 4 direções, a frente do
// móvel cobrindo quem senta (inclusive com outro avatar passando na frente e atrás), nickname e
// balão sentados, levantar e voltar a andar — visto pelo próprio jogador e pelo observador.
// Evidência: docs/evidence/p1.5b/ (a da P1.5a, gravada antes, fica em docs/evidence/p1.5a/).
//
//   npm run net:e2e-seats    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';
import { scene } from '../../server/src/room/factory';

const OUT = 'docs/evidence/p1.5b';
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
let report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };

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
  const f = scene.furniture.find((x) => x.id === seat.furniture)!;
  // primeiro sobre o tile do assento; depois (móveis vazados como a rede) sobre todo o footprint
  const tiles = [seat.tile, ...[...Array(f.rot.footprint[0] * f.rot.footprint[1])].map((_, i) => [f.x + (i % f.rot.footprint[0]), f.y + Math.floor(i / f.rot.footprint[0])])];
  const c = js<{ x: number; y: number } | null>(s, `(() => {
    const r = __vizin.renderer;
    for (const [tx, ty] of ${JSON.stringify(tiles)})
    for (const z of [4, 8, 12, 16, 20, 24, 30, 36]) for (const dx of [0, -0.2, 0.2]) for (const dy of [0, -0.2, 0.2]) {
      const c = r.toClient(tx + 0.5 + dx, ty + 0.5 + dy, z);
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

describe.skipIf(process.env.VZ_E2E === '0')('E2E: assentos (P1.5a + P1.5b)', () => {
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

  /**
   * P1.5b: Ana senta (clique real no móvel) num assento de cada tipo, cobrindo as 4 direções; Bia
   * observa. Nos dois lados: estado `sit`, coluna sit/sitLow desenhada, sem sombra de contato,
   * ordem móvel → Ana → frente. Na poltrona, Bia passa na frente e atrás. Balão sentado, levantar
   * com E e voltar a andar.
   */
  it('P1.5b: pose sentada nos 7 tipos e 4 direções, oclusão pela frente do móvel, balão, levantar e andar', async () => {
    mkdirSync(OUT, { recursive: true });
    report = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, auth: { signup: true } });
    const A2 = `${ANA}-b`, B2 = `${BIA}-b`;
    const cases: Array<Record<string, unknown>> = [];
    try {
      const url = `${dev.url}/`;
      for (const s of [A2, B2]) ab(s, ['set', 'viewport', '1280', '800']);
      await signup(A2, url, 'Ana.Pose', 0);
      await signup(B2, url, 'Bia.Ve', 1);
      await until('Ana vê Bia', () => online(A2, 1));
      const ana = selfId(A2);
      const bia = selfId(B2);
      const draw = (s: string, id: string) => js<{ column: string; seated: boolean; shadow: boolean } | null>(s, `JSON.stringify(__vizin.renderer.avatarDraws().find((d) => d.id === '${id}') ?? null)`);
      const order = (s: string) => js<string[]>(s, 'JSON.stringify(__vizin.world.depthOrder())');
      const state = (s: string, id: string) => js<string>(s, `__vizin.world.avatars.get('${id}')?.state ?? ''`);
      const me = (s: string) => js<string>(s, '__vizin.player.id');
      // coberto pela frente: móvel → sentado → frente; banqueta de frente para a câmera: móvel → sentado, sem frente
      const group = (o: string[], f: string, id: string) => {
        const i = o.indexOf(f);
        const covered = scene.seats.filter((x) => x.furniture === f).some((x) => x.occluded);
        return o[i + 1] === id && (covered ? o[i + 2] === `${f}#front` : !o.includes(`${f}#front`));
      };
      const TYPES = ['poltrona-1#0', 'banqueta-e1#0', 'banqueta-e4#0', 'sofa-lounge#0', 'poltrona-2#0', 'puff-terraco#0', 'rede#0', 'banco-terraco#0', 'mesa-1#0', 'mesa-4#0'];
      for (const seatId of TYPES) {
        const seat = scene.seats.find((x) => x.id === seatId)!;
        // clique real no móvel (inclusive bancada e rede, onde sentar vence a ação "em breve")
        const via = 'clique';
        expect(await clickSeat(A2, seat.id), seat.id).toBe(true);
        await until(`Ana sentada em ${seat.id}`, () => seated(A2) === seat.id, 25_000);
        await until(`Bia vê Ana em ${seat.id}`, () => remoteSeat(B2, ana) === seat.id && state(B2, `net:${ana}`) === 'sit');
        await sleep(500);
        const local = draw(A2, me(A2))!, remote = draw(B2, `net:${ana}`)!;
        const pose = seat.pose;
        const c = {
          seat: seat.id, facing: seat.facing, pose, via, local, remote,
          localGroup: group(order(A2), seat.furniture, me(A2)), remoteGroup: group(order(B2), seat.furniture, `net:${ana}`),
          frontShown: js<Array<{ id: string }>>(B2, 'JSON.stringify(__vizin.renderer.frontsShown())').map((f) => f.id),
        };
        cases.push(c);
        for (const d of [local, remote]) {
          expect(d.seated, seat.id).toBe(true);
          expect(d.shadow, seat.id).toBe(false);
          expect(d.column.startsWith(pose === 'sitLow' ? 'sitLow' : 'sit'), `${seat.id} ${d.column}`).toBe(true);
          if (pose === 'sit') expect(d.column.startsWith('sitLow'), seat.id).toBe(false);
        }
        expect(c.localGroup && c.remoteGroup, seat.id).toBe(true);
        ab(A2, ['screenshot', `${OUT}/ana-${seat.id.replace('#', '-')}.png`]);
        if (seat.id === 'poltrona-1#0') {
          // ---- Bia passa na frente e atrás da poltrona ocupada (o grupo nunca é atravessado) ----
          const f = scene.furniture.find((x) => x.id === seat.furniture)!;
          const [w, h] = f.rot.footprint;
          const side = (dx: number[], dy: number[]) => dx.flatMap((x) => dy.map((y) => [x, y] as [number, number]))
            .find(([x, y]) => scene.map.isWalkable(x, y) && !(x === seat.access[0] && y === seat.access[1]));
          const spots = {
            frente: side([f.x, f.x + w - 1], [f.y + h]) ?? side([f.x + w], [f.y, f.y + h - 1])!,
            atras: side([f.x - 1], [f.y, f.y + h - 1]) ?? side([f.x, f.x + w - 1], [f.y - 1])!,
          };
          for (const [where, t] of Object.entries(spots)) {
            expect(js<boolean>(B2, `__vizin.mp.moveTo({ x: ${t[0]}, y: ${t[1]} })`), where).toBe(true);
            await until(`Bia ${where} da poltrona`, () => { const p = js<{ x: number; y: number }>(B2, `JSON.stringify(__vizin.world.get(__vizin.player.id).pos)`); return Math.floor(p.x) === t[0] && Math.floor(p.y) === t[1]; }, 25_000);
            await until(`Ana vê Bia ${where}`, () => { const a = js<{ x: number; y: number; moving: boolean } | null>(A2, `(() => { const a = __vizin.world.avatars.get('net:${bia}'); return a ? JSON.stringify({ x: a.pos.x, y: a.pos.y, moving: !!a.external?.moving }) : null; })()`); return !!a && Math.floor(a.x) === t[0] && Math.floor(a.y) === t[1] && !a.moving; });
            const o = order(A2);
            const bi = o.indexOf(`net:${bia}`), fi = o.indexOf(f.id), fr = o.indexOf(`${f.id}#front`);
            const ok = where === 'frente' ? bi > fr : bi < fi;
            (c as Record<string, unknown>)[`bia_${where}`] = { tile: t, biaIndex: bi, furnitureIndex: fi, frontIndex: fr, ok };
            expect(ok, `Bia ${where}`).toBe(true);
            expect(group(o, f.id, me(A2)), `grupo com Bia ${where}`).toBe(true);
            ab(A2, ['screenshot', `${OUT}/oclusao-bia-${where}.png`]);
          }
          // ---- balão e nickname sentados: o bloco fica sobre a cabeça sentada ----
          if (!js<boolean>(A2, `document.activeElement?.classList.contains('vz-chat-input') ?? false`)) ab(A2, ['press', 'Enter']);
          ab(A2, ['fill', '.vz-chat-input', 'colaí na resenha']);
          ab(A2, ['press', 'Enter']);
          await until('balão da Ana na Bia', () => js<Array<{ id: string }>>(B2, 'JSON.stringify(__vizin.renderer.chatBubbles())').some((x) => x.id === `net:${ana}`), 8000);
          const lab = js<Array<{ id: string; x: number; y: number }>>(B2, 'JSON.stringify(__vizin.renderer.nameLabels())').find((l) => l.id === `net:${ana}`)!;
          const head = js<{ cx: number; headCy: number }>(B2, `JSON.stringify(__vizin.renderer.avatarDraws().find((d) => d.id === 'net:${ana}'))`);
          (c as Record<string, unknown>).label = { label: lab, headTop: head };
          expect(Math.abs(lab.x - head.cx)).toBeLessThan(3);
          expect(lab.y).toBeLessThan(head.headCy);
          ab(B2, ['screenshot', `${OUT}/bia-ve-ana-sentada-balao.png`]);
          ab(A2, ['screenshot', `${OUT}/ana-sentada-balao.png`]);
          ab(A2, ['press', 'Escape']); // sai do campo do chat (a tecla E volta a ser do jogo)
          await until('chat sem foco', () => !js<boolean>(A2, `document.activeElement?.classList.contains('vz-chat-input') ?? false`), 3000);
          // devolve a Bia para longe
          js(B2, `__vizin.mp.moveTo({ x: 3, y: 9 })`);
        }
        // levanta com E antes do próximo
        ab(A2, ['press', 'e']);
        await until(`Ana em pé de ${seat.id}`, () => seated(A2) === null);
        await until(`Bia vê Ana em pé de ${seat.id}`, () => remoteSeat(B2, ana) === null && state(B2, `net:${ana}`) !== 'sit');
        if (seat.furniture === 'rede' || seat.furniture.startsWith('mesa-')) {
          // tecla E real, parada no acesso: o aviso é "Sentar" (não "Trabalhar/Deitar (em breve)")
          await until(`aviso Sentar no acesso de ${seat.id}`, () => prompt(A2).includes('Sentar'));
          ab(A2, ['press', 'e']);
          await until(`Ana sentada de novo com E em ${seat.id}`, () => seated(A2) === seat.id, 15_000);
          (c as Record<string, unknown>).keyE = { prompt: 'Sentar', seated: seated(A2) };
          ab(A2, ['press', 'e']);
          await until(`Ana em pé de novo de ${seat.id}`, () => seated(A2) === null);
        }
      }
      // ---- levantar andando: de volta a idle/walk dos dois lados ----
      expect(await clickSeat(A2, 'puff-terraco#0')).toBe(true);
      await until('Ana sentada no puff', () => seated(A2) === 'puff-terraco#0', 25_000);
      await until('Bia vê Ana no puff', () => state(B2, `net:${ana}`) === 'sit');
      ab(A2, ['keydown', 'a']);
      await sleep(350);
      const walking = { local: state(A2, me(A2)), localColumn: draw(A2, me(A2))!.column };
      ab(A2, ['keyup', 'a']);
      await until('Bia vê Ana andando ou parada (em pé)', () => remoteSeat(B2, ana) === null && state(B2, `net:${ana}`) !== 'sit');
      await sleep(600);
      report.standWalk = { ...walking, remote: state(B2, `net:${ana}`), remoteDraw: draw(B2, `net:${ana}`), localDraw: draw(A2, me(A2)) };
      expect(walking.local).toBe('walk');
      expect(walking.localColumn.startsWith('walk')).toBe(true);
      expect(draw(B2, `net:${ana}`)!.seated).toBe(false);
      expect(draw(B2, `net:${ana}`)!.shadow).toBe(true);
      expect(js<Array<{ id: string }>>(B2, 'JSON.stringify(__vizin.renderer.frontsShown())')).toEqual([]);
      ab(A2, ['screenshot', `${OUT}/ana-levantou-andando.png`]);
      report.cases = cases;
      report.ok = true;
    } finally {
      report.cases = cases;
      for (const s of [A2, B2]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-seats-p1.5b.json`, JSON.stringify(report, null, 2) + '\n');
    }
  }, 600_000);
});
