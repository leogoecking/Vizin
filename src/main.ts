// Composição do protótipo: mundo (core) + entrada (input) + avatar (avatar) + renderizador (render).
// O loop vive aqui; o renderizador não dirige a simulação.
import { createTestRoom } from './core/room';
import { World } from './core/world';
import type { Direction } from './core/direction';
import { InputController } from './input/input';
import { Wanderers } from './input/bots';
import { PixiRenderer } from './render/pixi/PixiRenderer';
import type { WorldRenderer } from './render/types';
import { catalog, equip, unequip } from './avatar/outfit';
import type { Look, Slot } from './avatar/types';
import { COMPARE_LOOKS, COMPARE_ROWS } from './showcase';
import { AMBIENT, AMBIENT_SOFT } from './render/art/palette';

const params = new URLSearchParams(location.search);
const NPCS = Math.max(0, Number(params.get('npcs') ?? 2));
const SEED = Number(params.get('seed') ?? 7);
const BODY = params.get('body'); // força a proposta de todos os avatares
const SCENE = params.get('scene');
const AMBIENT_PARAM = params.get('ambient'); // 'soft' = variação mais clara em avaliação (P0.2.1)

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
const ids = (slot: Slot) => catalog.items.filter((i) => i.slot === slot).map((i) => i.id);
const BODIES = catalog.bodies.map((b) => b.id);

function randomLook(): Look {
  let look: Look = {
    body: BODY ?? pick(BODIES), skin: pick(catalog.palettes.skin), hairColor: pick(catalog.palettes.hair),
    expression: 'neutral', items: {},
  };
  for (const slot of ['hair', 'top', 'bottom', 'shoes'] as Slot[]) look = equip(look, pick(ids(slot))).look;
  for (const slot of ['head', 'face', 'back', 'torso'] as Slot[]) if (rand() < 0.25) look = equip(look, pick(ids(slot))).look;
  for (const eq of Object.values(look.items)) {
    if (eq?.colors?.primary) eq.colors.primary = pick(catalog.palettes.clothing);
  }
  return look;
}

const world = new World(createTestRoom());
let playerLook: Look = {
  body: BODY ?? (SCENE === 'compare' ? 'd' : 'a'), skin: catalog.palettes.skin[3], hairColor: catalog.palettes.hair[0], expression: 'neutral', items: {},
};
for (const id of ['hair.curly', 'top.hoodie', 'bottom.jeans', 'shoes.sneakers']) playerLook = equip(playerLook, id).look;
const player = world.spawnAvatar('player', SCENE === 'compare' ? { x: 1, y: 9 } : { x: 8, y: 6 }, playerLook, 'SW');

const npcIds: string[] = [];
if (SCENE === 'compare') {
  // Mesmos 4 looks e direções em cada linha; uma linha por proposta.
  COMPARE_ROWS.forEach((row, r) => {
    row.tiles.forEach((tile, i) => {
      const look = { ...structuredClone(COMPARE_LOOKS[i].look), body: BODY ?? row.body };
      world.spawnAvatar(`cmp-${row.body}-${i}`, tile, look, COMPARE_LOOKS[i].dir);
    });
    void r;
  });
} else {
  for (let i = 0, tries = 0; i < NPCS && tries < NPCS * 50; tries++) {
    const tile = { x: Math.floor(rand() * world.map.width), y: Math.floor(rand() * world.map.height) };
    if (!world.map.isWalkable(tile.x, tile.y)) continue;
    npcIds.push(world.spawnAvatar(`npc${i++}`, tile, randomLook(), pick(['NE', 'NW', 'SE', 'SW'] as Direction[])).id);
  }
}
const bots = new Wanderers(world, npcIds, rand);

const renderer: WorldRenderer = await PixiRenderer.create(document.getElementById('app')!, world, player.id);
if (AMBIENT_PARAM === 'soft') renderer.setAmbient(AMBIENT_SOFT);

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

// ---- customização (atalhos de demonstração; não é um editor) ----
let message = '';
const cycle = <T,>(arr: readonly T[], cur: T | undefined) => arr[(arr.indexOf(cur as T) + 1) % arr.length];

function setLook(next: Look) {
  player.look = next;
}
function tryEquip(id: string) {
  const r = equip(player.look, id);
  if (r.error) message = `⚠ ${r.error}`;
  else { setLook(r.look); message = ''; }
}
/** Alterna um slot opcional: nenhum -> itens do slot -> nenhum. */
function cycleOptional(slots: Slot[]) {
  const options = ['', ...slots.flatMap(ids)];
  const cur = slots.map((s) => player.look.items[s]?.id).find(Boolean) ?? '';
  const next = cycle(options, cur);
  let look = player.look;
  for (const s of slots) look = unequip(look, s);
  setLook(look);
  if (next) tryEquip(next);
  else message = '';
}
function cycleColor(channel: 'primary' | 'secondary', slots: Slot[]) {
  for (const s of slots) {
    const eq = player.look.items[s];
    if (eq?.colors?.[channel]) {
      eq.colors[channel] = cycle(catalog.palettes.clothing, eq.colors[channel]);
      setLook({ ...player.look });
      return;
    }
  }
}

const hud = document.getElementById('hud')!;
window.addEventListener('keydown', (e) => {
  const L = player.look;
  switch (e.code) {
    case 'KeyV': setLook({ ...L, body: cycle(BODIES, L.body) }); break;
    case 'KeyG': { // todos os avatares para a próxima proposta (comparação em condições iguais)
      const b = cycle(BODIES, L.body);
      for (const a of world.avatars.values()) a.look = { ...a.look, body: b };
      break;
    }
    case 'KeyE': setLook({ ...L, expression: cycle(catalog.bodies.find((b) => b.id === L.body)!.expressions, L.expression) }); break;
    case 'Digit1': tryEquip(cycle(ids('hair'), L.items.hair?.id)); break;
    case 'Digit2': setLook({ ...L, hairColor: cycle(catalog.palettes.hair, L.hairColor) }); break;
    case 'Digit3': tryEquip(cycle(ids('top'), L.items.top?.id)); break;
    case 'Digit4': cycleColor('primary', ['top']); break;
    case 'Digit5': setLook({ ...L, skin: cycle(catalog.palettes.skin, L.skin) }); break;
    case 'Digit6': tryEquip(cycle(ids('bottom'), L.items.bottom?.id)); break;
    case 'Digit7': cycleOptional(['head']); break;
    case 'Digit8': cycleOptional(['face']); break;
    case 'Digit9': cycleOptional(['back', 'torso']); break;
    case 'Digit0': cycleColor('secondary', ['top', 'head', 'back']); break;
    case 'KeyB': renderer.debug.footprints = !renderer.debug.footprints; break;
    case 'KeyP': renderer.debug.paths = !renderer.debug.paths; break;
    case 'KeyL': renderer.debug.lighting = !renderer.debug.lighting; break;
    case 'KeyK': renderer.debug.legibility = !renderer.debug.legibility; break;
    case 'KeyN': renderer.setAmbient(renderer.ambient === AMBIENT ? AMBIENT_SOFT : AMBIENT); break;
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

function itemsSummary(l: Look): string {
  return Object.values(l.items).map((eq) => catalog.items.find((i) => i.id === eq!.id)!.name).join(' · ');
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
    const body = catalog.bodies.find((b) => b.id === player.look.body)!;
    const d = renderer.debug;
    hud.innerHTML = `
      <div><b>Vizin</b> · P0.2.1 Avatar Art Refinement</div>
      <div>Proposta <b>${body.id.toUpperCase()}</b> — ${body.name} · expressão ${player.look.expression}</div>
      <div class="muted">${itemsSummary(player.look)}</div>
      ${message ? `<div class="warn">${message}</div>` : ''}
      <div class="muted" style="margin-top:4px">${p.fps.toFixed(0)} fps · p95 ${p.frameP95Ms.toFixed(1)} ms · ${p.avatars} avatares · zoom ${p.zoom}× · luz ${d.lighting ? (renderer.ambient === AMBIENT ? 'noite' : 'noite suave') : 'clara'}${d.lighting ? ` · legibilidade ${d.legibility ? 'on' : 'off'}` : ''}</div>
      <div style="margin-top:6px"><span class="k">WASD</span>/<span class="k">↑↓←→</span>/clique andar · roda/<span class="k">+</span><span class="k">-</span> zoom</div>
      <div><span class="k">V</span> proposta · <span class="k">G</span> todos → próxima · <span class="k">E</span> expressão</div>
      <div><span class="k">1</span> cabelo <span class="k">2</span> cor <span class="k">3</span> topo <span class="k">4</span> cor <span class="k">0</span> cor 2 <span class="k">5</span> pele <span class="k">6</span> baixo</div>
      <div><span class="k">7</span> boné <span class="k">8</span> óculos <span class="k">9</span> mochila/bolsa · <span class="k">L</span> luz <span class="k">N</span> ambiente <span class="k">K</span> legibilidade <span class="k">B</span> <span class="k">P</span> <span class="k">H</span></div>`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Ganchos para validação automatizada no navegador.
Object.assign(window, { __vizin: { world, renderer, perf, player, catalog, equip } });
