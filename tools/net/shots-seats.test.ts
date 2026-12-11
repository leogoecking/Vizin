// P1.5b — capturas reais de navegador dos móveis de assento ocupados (painéis de evidência).
// Offline (`?net=off&debug=1&npcs=0`) servido pelo `vite preview` do build atual, num Chromium
// headless (agent-browser). Para cada móvel: tira os outros avatares, senta o jogador (a câmera o
// segue) e, nos assentos restantes do mesmo móvel, avatares com outro visual e outro tom de pele.
// Três painéis (recortes 360×330 do centro da tela, na ordem das listas abaixo):
//   navegador-assentos.png   os 13 móveis (7 tipos, 4 direções), noite com legibilidade (passe fx)
//   navegador-pedestres.png  6 móveis com pedestres na frente e atrás, nickname e balão
//   navegador-passes.png     dia (sem luz) e noite sem legibilidade (só o passe principal)
//
//   npm run build && npx vitest run --dir tools/net shots-seats --silent=false
import { test } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { decodePNG } from '../../src/avatar/png';
import { encodePNG } from '../png';

const OUT = 'docs/evidence/p1.5b';
const TMP = `${OUT}/.shots-tmp`;
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_SHOTS_PORT ?? 4793);
const S = `vz-shots-seats-${process.pid}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ab = (args: string[]) => execFileSync(AB[0], [...AB.slice(1), '--session', S, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
function js<T = unknown>(code: string): T {
  const r = JSON.parse(execFileSync(AB[0], [...AB.slice(1), '--session', S, '--json', 'eval', '--stdin'], { input: code, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 })) as { success: boolean; data?: { result: unknown }; error?: string };
  if (!r.success) throw new Error(`eval falhou: ${r.error}`);
  return r.data!.result as T;
}

interface Mode { walkers?: boolean; names?: boolean; day?: boolean; noLegibility?: boolean }

/** Senta os avatares no móvel `f` (o jogador no primeiro assento) e devolve os ids na cena. */
function stage(f: string, m: Mode): string {
  return js<string>(`(() => {
    const v = __vizin, w = v.world, me = v.player.id;
    for (const id of [...w.avatars.keys()]) if (id !== me) w.avatars.delete(id);
    w.setSeat(me, undefined);
    w.get(me).name = undefined; w.get(me).bubble = undefined;
    v.renderer.debug.lighting = ${!m.day}; v.renderer.debug.legibility = ${!m.noLegibility};
    const seats = v.scene.seats.filter((s) => s.furniture === '${f}');
    const skins = v.catalog.palettes.skin;
    seats.forEach((s, i) => {
      let id = me;
      if (i > 0) {
        id = 'o' + i;
        const sp = v.scene.spawn();
        let look = structuredClone(v.player.look);
        for (const item of ['hair.curly', 'top.jacket', 'bottom.joggers']) look = v.equip(look, item).look;
        look.skin = skins[(i * 3) % skins.length];
        w.spawnAvatar(id, { x: sp.tile[0], y: sp.tile[1] }, look);
      }
      w.setSeat(id, v.seatPose(s.id));
    });
    ${m.walkers ? `
    const fu = v.scene.furniture.find((x) => x.id === '${f}');
    const [fw, fh] = fu.rot.footprint;
    let n = 0;
    const at = (x, y, tag) => { if (!v.scene.map.isWalkable(x, y)) return false; try { w.spawnAvatar(tag + (n++), { x, y }, structuredClone(v.player.look)); return true; } catch { return false; } };
    for (let k = 0; k < fh; k++) if (at(fu.x + fw, fu.y + k, 'frente')) break;
    for (let k = 0; k < fw; k++) if (at(fu.x + k, fu.y + fh, 'frente')) break;
    for (let k = 0; k < fh; k++) if (at(fu.x - 1, fu.y + k, 'atras')) break;
    for (let k = 0; k < fw; k++) if (at(fu.x + k, fu.y - 1, 'atras')) break;` : ''}
    ${m.names ? `w.get(me).name = 'Lia'; w.get(me).bubble = { id: 'b1', text: 'colaí!', until: performance.now() + 60000 };` : ''}
    v.renderer.zoomBy(-10); v.renderer.zoomBy(${m.walkers ? 3 : 4});
    return [...w.avatars.keys()].join(' ');
  })()`);
}

async function board(name: string, furn: string[], mode: Mode | ((k: number) => Mode), cols: number): Promise<Record<string, string>> {
  const CW = 360, CH = 330, G = 4;
  const rows = Math.ceil(furn.length / cols);
  const W = cols * CW + (cols + 1) * G, H = rows * CH + (rows + 1) * G;
  const px = new Uint8ClampedArray(W * H * 4).fill(34);
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  const staged: Record<string, string> = {};
  for (const [k, f] of furn.entries()) {
    const m = typeof mode === 'function' ? mode(k) : mode;
    staged[f] = stage(f, m);
    await sleep(1600);
    const file = `${TMP}/${f}.png`;
    ab(['screenshot', file]);
    const img = decodePNG(new Uint8Array(readFileSync(file)), (b) => new Uint8Array(inflateSync(b)));
    const sx = Math.round(img.width / 2 - CW / 2), sy = Math.round(img.height / 2 - CH / 2 + 10);
    const ox = G + (k % cols) * (CW + G), oy = G + Math.floor(k / cols) * (CH + G);
    for (let y = 0; y < CH; y++) px.set(img.rgba.subarray(((sy + y) * img.width + sx) * 4, ((sy + y) * img.width + sx + CW) * 4), ((oy + y) * W + ox) * 4);
  }
  writeFileSync(`${OUT}/${name}`, encodePNG(W, H, px));
  return staged;
}

test('capturas dos móveis de assento ocupados', async () => {
  mkdirSync(TMP, { recursive: true });
  const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch { /* subindo */ }
      if (i > 100) throw new Error('vite preview não subiu');
      await sleep(200);
    }
    ab(['set', 'viewport', '900', '640']);
    ab(['open', `http://127.0.0.1:${PORT}/?net=off&debug=1&npcs=0`]);
    for (let i = 0; i < 60 && js<boolean>('!!window.__vizin?.scene') !== true; i++) await sleep(250);
    const log: Record<string, unknown> = {};
    log.assentos = await board('navegador-assentos.png', ['sofa-lounge', 'sofa-telao', 'poltrona-1', 'poltrona-2', 'puff-telao', 'puff-mesas', 'puff-terraco', 'banqueta-e1', 'banqueta-e4', 'banqueta-c1', 'banco-terraco', 'rede', 'mesa-1'], {}, 5);
    log.pedestres = await board('navegador-pedestres.png', ['sofa-lounge', 'poltrona-1', 'banco-terraco', 'rede', 'mesa-2', 'puff-terraco'], { walkers: true, names: true }, 3);
    // os dois primeiros de dia; os três últimos à noite sem legibilidade (só o passe principal)
    log.passes = await board('navegador-passes.png', ['banqueta-e2', 'puff-mesas', 'mesa-3', 'poltrona-2', 'sofa-telao'], (k) => (k < 2 ? { day: true } : { noLegibility: true }), 5);
    console.log(JSON.stringify(log, null, 1));
  } finally {
    try { ab(['close']); } catch { /* já fechada */ }
    srv.kill();
    rmSync(TMP, { recursive: true, force: true });
  }
}, 600_000);
