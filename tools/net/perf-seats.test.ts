// P1.5b — medição do renderer com assentos ocupados, para comparar antes e depois da fase.
// Offline (`?net=off&debug=1`) servido pelo `vite preview` do build atual, num Chromium headless
// (agent-browser). Senta um avatar em cada um dos 23 assentos d'A Resenha, põe 12 andando entre
// pontos sorteados (semente fixa) e mede, em janelas de 6 s: quadro médio e p95, tempos do
// renderer (sync, luz, desenho), texturas de avatar em cache, heap JS e o tamanho dos assets.
// Não falha por desempenho: grava o relatório em docs/evidence/p1.5b/perf-<rótulo>.json.
//
//   npm run build && VZ_PERF_LABEL=depois npx vitest run --dir tools/net perf-seats --silent=false
import { test } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'docs/evidence/p1.5b';
const LABEL = process.env.VZ_PERF_LABEL ?? 'atual';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_PERF_PORT ?? 4791);
const S = `vz-perf-seats-${process.pid}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ab(args: string[], input?: string): string {
  return execFileSync(AB[0], [...AB.slice(1), '--session', S, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
}
function js<T = unknown>(code: string): T {
  const r = JSON.parse(ab(['--json', 'eval', '--stdin'], code)) as { success: boolean; data?: { result: unknown }; error?: string };
  if (!r.success) throw new Error(`eval falhou: ${r.error}`);
  const v = r.data!.result;
  return (typeof v === 'string' && /^[[{"]/.test(v) ? JSON.parse(v) : v) as T;
}
const bytes = (dir: string, re: RegExp) => readdirSync(dir).filter((f) => re.test(f)).reduce((s, f) => s + statSync(join(dir, f)).size, 0);

test('renderer com os 23 assentos ocupados', async () => {
  const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch { /* subindo */ }
      if (i > 100) throw new Error('vite preview não subiu');
      await sleep(200);
    }
    ab(['set', 'viewport', '1280', '800']);
    ab(['open', `http://127.0.0.1:${PORT}/?net=off&debug=1&npcs=0`]);
    for (let i = 0; !js<boolean>('!!window.__vizin?.scene && __vizin.world.avatars.size > 0'); i++) { if (i > 100) throw new Error('jogo não carregou'); await sleep(200); }
    const setup = js<{ seated: number; walkers: number }>(`(() => {
      const v = __vizin, w = v.world, sc = v.scene, look = v.player.look;
      const c = (t) => ({ x: t[0] + 0.5, y: t[1] + 0.5 });
      const pose = (s) => v.seatPose ? v.seatPose(s.id) : { id: s.id, at: c(s.tile), access: c(s.access), dir: s.facing };
      let n = 0;
      for (const s of sc.seats) { const a = w.spawnAvatar('perf:s' + n++, { x: s.access[0], y: s.access[1] }, look); w.setSeat(a.id, pose(s)); }
      let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const free = []; for (let y = 0; y < w.map.height; y++) for (let x = 0; x < w.map.width; x++) if (w.map.isWalkable?.(x, y) ?? true) free.push({ x, y });
      const walkers = [];
      for (let k = 0; k < 12 && free.length; k++) { try { const t = free[Math.floor(r() * free.length)]; walkers.push(w.spawnAvatar('perf:w' + k, t, look).id); } catch {} }
      window.__perfWalk = setInterval(() => { for (const id of walkers) { const a = w.avatars.get(id); if (a && a.path.length === 0) { const t = free[Math.floor(r() * free.length)]; w.moveTo(id, t); } } }, 400);
      return JSON.stringify({ seated: n, walkers: walkers.length });
    })()`);
    await sleep(2000);
    const samples: Array<Record<string, number>> = [];
    for (let k = 0; k < 3; k++) {
      await sleep(6000);
      samples.push(js<Record<string, number>>(`JSON.stringify((() => { const p = __vizin.perf(); const m = performance.memory; return { fps: p.fps, frameAvgMs: p.frameAvgMs, frameP95Ms: p.frameP95Ms, syncMs: p.syncMs, lightMs: p.lightMs, drawMs: p.drawMs, avatars: p.avatars, avatarTextures: __vizin.renderer.avatarArt?.textures ?? -1, heapMB: m ? m.usedJSHeapSize / 1048576 : -1 }; })())`));
    }
    const avg = (k: string) => samples.reduce((s, x) => s + x[k], 0) / samples.length;
    const report = {
      kind: 'LOCAL (vite preview + Chromium headless via agent-browser; renderização por software nesta máquina; comparar só antes × depois na mesma máquina)',
      label: LABEL,
      at: new Date().toISOString(),
      setup,
      mean: Object.fromEntries(['fps', 'frameAvgMs', 'frameP95Ms', 'syncMs', 'lightMs', 'drawMs', 'heapMB'].map((k) => [k, +avg(k).toFixed(3)])),
      avatarTextures: samples.at(-1)!.avatarTextures,
      samples,
      assetBytes: {
        avatarUrbanPng: bytes('assets/avatar/urban', /\.png$/),
        worldFurniturePng: bytes('assets/world/furniture', /\.png$/),
        distAssetsJs: bytes('dist/assets', /\.js$/),
      },
    };
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/perf-${LABEL}.json`, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report.mean), report.avatarTextures, report.assetBytes);
  } finally {
    try { ab(['close']); } catch { /* já fechado */ }
    srv.kill();
  }
}, 120_000);
