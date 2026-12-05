// Composição da P0.1: mundo (core) + entrada (input) + renderizador (render).
// O loop vive aqui; o renderizador não dirige a simulação.
import { createTestRoom } from './core/room';
import { World, type AvatarLook } from './core/world';
import { InputController } from './input/input';
import { Wanderers } from './input/bots';
import { PixiRenderer } from './render/pixi/PixiRenderer';
import type { WorldRenderer } from './render/types';
import { HAIR_COLORS, HAIR_STYLES, OUTFIT_COLORS, OUTFIT_STYLES, SKIN_TONES } from './render/art/palette';

const params = new URLSearchParams(location.search);
const NPCS = Math.max(0, Number(params.get('npcs') ?? 2));
const SEED = Number(params.get('seed') ?? 7);

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];

const world = new World(createTestRoom());
const player = world.spawnAvatar('player', { x: 8, y: 6 }, {
  body: 'base', skin: SKIN_TONES[1], hair: 'curly', hairColor: HAIR_COLORS[0], outfit: 'hoodie', outfitColor: OUTFIT_COLORS[1],
}, 'SW');

const npcIds: string[] = [];
for (let i = 0, tries = 0; i < NPCS && tries < NPCS * 50; tries++) {
  const tile = { x: Math.floor(rand() * world.map.width), y: Math.floor(rand() * world.map.height) };
  if (!world.map.isWalkable(tile.x, tile.y)) continue;
  const look: AvatarLook = {
    body: 'base', skin: pick(SKIN_TONES), hair: pick(HAIR_STYLES), hairColor: pick(HAIR_COLORS),
    outfit: pick(OUTFIT_STYLES), outfitColor: pick(OUTFIT_COLORS),
  };
  npcIds.push(world.spawnAvatar(`npc${i++}`, tile, look, pick(['NE', 'NW', 'SE', 'SW'] as const)).id);
}
const bots = new Wanderers(world, npcIds, rand);

const renderer: WorldRenderer = await PixiRenderer.create(document.getElementById('app')!, world, player.id);

new InputController({
  target: renderer.canvas,
  pickTile: (x, y) => renderer.pickTile(x, y),
  commands: {
    setIntent: (v) => world.setIntent(player.id, v),
    moveTo: (t) => world.moveTo(player.id, t),
  },
  onZoom: (d) => renderer.zoomBy(d),
  onHover: (t) => renderer.setHover(t),
});

// Atalhos de depuração e da POC de avatar modular (não é um editor).
const hud = document.getElementById('hud')!;
const cycle = <T,>(arr: readonly T[], cur: T) => arr[(arr.indexOf(cur) + 1) % arr.length];
window.addEventListener('keydown', (e) => {
  const L = player.look;
  switch (e.code) {
    case 'Digit1': L.hair = cycle(HAIR_STYLES, L.hair as (typeof HAIR_STYLES)[number]); break;
    case 'Digit2': L.hairColor = cycle(HAIR_COLORS, L.hairColor); break;
    case 'Digit3': L.outfit = cycle(OUTFIT_STYLES, L.outfit as (typeof OUTFIT_STYLES)[number]); break;
    case 'Digit4': L.outfitColor = cycle(OUTFIT_COLORS, L.outfitColor); break;
    case 'Digit5': L.skin = cycle(SKIN_TONES, L.skin); break;
    case 'KeyB': renderer.debug.footprints = !renderer.debug.footprints; break;
    case 'KeyP': renderer.debug.paths = !renderer.debug.paths; break;
    case 'KeyL': renderer.debug.lighting = !renderer.debug.lighting; break;
    case 'KeyH': hud.classList.toggle('hidden'); break;
    case 'Equal': case 'NumpadAdd': renderer.zoomBy(1); break;
    case 'Minus': case 'NumpadSubtract': renderer.zoomBy(-1); break;
  }
});

// ---- loop e medição ----
const frameTimes = new Float64Array(240);
let frameIdx = 0;
let updateMs = 0;
let last = performance.now();
let hudTimer = 0;

function perf() {
  const n = Math.min(frameIdx, frameTimes.length);
  const arr = Array.from(frameTimes.subarray(0, n)).sort((a, b) => a - b);
  const avg = arr.reduce((s, v) => s + v, 0) / Math.max(1, n);
  return {
    fps: avg ? 1000 / avg : 0,
    frameAvgMs: avg,
    frameP95Ms: arr[Math.floor(n * 0.95)] ?? 0,
    updateMs,
    ...renderer.stats,
    avatars: world.avatars.size,
  };
}

function frame(now: number) {
  const raw = now - last;
  last = now;
  frameTimes[frameIdx++ % frameTimes.length] = raw;
  const dt = Math.min(raw / 1000, 0.1);

  const u0 = performance.now();
  bots.update(dt);
  world.update(dt);
  updateMs = updateMs * 0.9 + (performance.now() - u0) * 0.1;

  renderer.render(world, dt);

  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    const p = perf();
    hud.innerHTML = `
      <div><b>Vizin</b> · P0.1 motor gráfico</div>
      <div>${p.fps.toFixed(0)} fps · quadro ${p.frameAvgMs.toFixed(1)} ms (p95 ${p.frameP95Ms.toFixed(1)})</div>
      <div class="muted">lógica ${p.updateMs.toFixed(2)} · sync ${p.syncMs.toFixed(2)} · luz ${p.lightMs.toFixed(2)} · draw ${p.drawMs.toFixed(2)} ms</div>
      <div class="muted">${p.avatars} avatares · zoom ${p.zoom}× · dpr ${p.dpr} · ${p.backend}</div>
      <div style="margin-top:6px"><span class="k">WASD</span>/<span class="k">↑↓←→</span> andar · clique: ir até</div>
      <div><span class="k">1</span>-<span class="k">5</span> cabelo/cor/roupa/cor/pele · roda/<span class="k">+</span><span class="k">-</span> zoom</div>
      <div><span class="k">B</span> footprints · <span class="k">P</span> caminhos · <span class="k">L</span> luz · <span class="k">H</span> HUD</div>`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Ganchos para validação automatizada no navegador.
Object.assign(window, { __vizin: { world, renderer, perf, player } });
