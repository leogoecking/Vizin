// Composição do protótipo: mundo (core) + entrada (input) + avatar (avatar) + renderizador (render).
// O loop vive aqui; o renderizador não dirige a simulação.
import { createTestRoom } from './core/room';
import { World } from './core/world';
import type { Direction } from './core/direction';
import { InputController } from './input/input';
import { Wanderers } from './input/bots';
import { PixiRenderer } from './render/pixi/PixiRenderer';
import type { WorldRenderer } from './render/types';
import { catalog as production, catalogFor, equip, legacyCatalog, unequip } from './avatar/outfit';
import type { Look, Slot } from './avatar/types';
import { randomLook as randomProductionLook } from './avatar/looks';
import { browserStorage, loadLook, saveLook } from './avatar/persistence';
import { COMPARE_LOOKS, COMPARE_ROWS } from './showcase';
import { AMBIENT, AMBIENT_P02 } from './render/art/palette';
import { loadAvatarAssets } from './render/avatar-assets';
import { AvatarEditor } from './editor/editor';
import { AvatarPreview } from './editor/preview';
import { buildRoom, type RoomScene } from './world/room';
import { furnitureCatalog, loadWorldAssets, rooms } from './render/world-assets';
import { RoomUI } from './ui/room-ui';
import { Multiplayer, takeToken, wsUrl } from './net/mp';

const params = new URLSearchParams(location.search);
// Multiplayer (P1.0): só com ?net=staging (mesma origem) ou ?net=local (wrangler dev). Sem isso, offline.
const NET = params.get('net');
const NPCS = Math.max(0, Number(params.get('npcs') ?? (NET ? 0 : 2)));
const SEED = Number(params.get('seed') ?? 7);
const BODY = params.get('body'); // força uma proposta histórica (a|b|c|d) em todos os avatares
const SCENE = params.get('scene'); // 'compare': propostas históricas lado a lado
const AMBIENT_PARAM = params.get('ambient'); // 'p02' = ambiente histórico mais escuro
const LEGACY = SCENE === 'compare' || (BODY !== null && legacyCatalog.bodies.some((b) => b.id === BODY));
// Sala: A Resenha por padrão (P0.4); ?room=test abre a sala de teste da P0.1–P0.3 (também usada na comparação).
const ROOM_PARAM = params.get('room');
const ROOM_ID = NET ? 'a-resenha' : SCENE === 'compare' || ROOM_PARAM === 'test' ? 'test' : rooms.has(ROOM_PARAM ?? '') ? ROOM_PARAM! : 'a-resenha';
const catalog = LEGACY ? legacyCatalog : production;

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

function randomLegacyLook(): Look {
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
const randomLook = (): Look => (LEGACY ? randomLegacyLook() : randomProductionLook(rand));

// Arte de produção: PNGs indexadas (carregadas antes do mundo aparecer).
const assets = await loadAvatarAssets().catch((e: Error) => {
  document.getElementById('hud')!.innerHTML = `<div class="warn">Não foi possível carregar a arte do avatar: ${e.message}</div>`;
  throw e;
});
const storage = browserStorage();
const loaded = loadLook(storage);
if (loaded.issues.length) console.info('[vizin] aparência salva:', loaded.status, loaded.issues);

let scene: RoomScene | null = null;
let worldAssets: Awaited<ReturnType<typeof loadWorldAssets>> | null = null;
if (ROOM_ID !== 'test') {
  const def = rooms.get(ROOM_ID)!;
  scene = buildRoom(def, furnitureCatalog);
  worldAssets = await loadWorldAssets(def).catch((e: Error) => {
    document.getElementById('hud')!.innerHTML = `<div class="warn">Não foi possível carregar o cenário: ${e.message}</div>`;
    throw e;
  });
}
const world = new World(scene ? scene.map : createTestRoom());
let playerLook: Look;
if (LEGACY) {
  playerLook = { body: BODY ?? 'd', skin: catalog.palettes.skin[3], hairColor: catalog.palettes.hair[0], expression: 'neutral', items: {} };
  for (const id of ['hair.curly', 'top.hoodie', 'bottom.jeans', 'shoes.sneakers']) playerLook = equip(playerLook, id).look;
} else {
  playerLook = loaded.look;
}
/** Última aparência gravada no armazenamento; difere de player.look se uma gravação falhou nesta sessão. */
let persistedLook: Look = playerLook;
const arrival = scene?.spawn();
const player = world.spawnAvatar('player', arrival ? { x: arrival.tile[0], y: arrival.tile[1] } : SCENE === 'compare' ? { x: 1, y: 9 } : { x: 8, y: 6 }, playerLook, arrival?.facing ?? 'SW');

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
    if (Math.abs(tile.x - Math.floor(player.pos.x)) + Math.abs(tile.y - Math.floor(player.pos.y)) < 2) continue; // não nasce em cima da chegada
    npcIds.push(world.spawnAvatar(`npc${i++}`, tile, randomLook(), pick(['NE', 'NW', 'SE', 'SW'] as Direction[])).id);
  }
}
const bots = new Wanderers(world, npcIds, rand);

const renderer: WorldRenderer = await PixiRenderer.create(document.getElementById('app')!, world, player.id, assets,
  scene && worldAssets ? { scene, images: worldAssets.images } : null);
// multiplayer: o próprio avatar passa a ser movido pela sessão (predição + autoridade do servidor)
const netUrl = NET ? wsUrl(NET) : null;
const netToken = NET ? takeToken() : null;
const mp = netUrl && netToken ? new Multiplayer(world, player.id, netUrl, netToken, playerLook) : null;
if (NET && !mp) console.warn('[vizin] multiplayer: modo de rede desconhecido ou sem token (#token=...)');
const roomUI = scene ? new RoomUI(scene, world, renderer, player.id, mp ? (t) => mp.moveTo(t) : undefined) : null;
if (AMBIENT_PARAM === 'p02') renderer.setAmbient(AMBIENT_P02);

let editor: AvatarEditor | null = null;
const input = new InputController({
  enabled: () => editor === null,
  target: renderer.canvas,
  pickTile: (x, y) => renderer.pickTile(x, y),
  commands: {
    setIntent: (v) => (mp ? mp.setIntent(v) : world.setIntent(player.id, v)),
    moveTo: (t) => { if (mp) mp.moveTo(t); else world.moveTo(player.id, t); },
  },
  onZoom: (d) => renderer.zoomBy(d),
  onHover: (t, x, y) => { renderer.setHover(t); roomUI?.hover(x, y); },
  onClick: (x, y) => roomUI?.click(x, y) ?? false,
});

// ---- editor de avatar + retrato no HUD ----
const preview = new AvatarPreview(assets);
const meBtn = document.createElement('button');
meBtn.className = 'vz-me';
meBtn.type = 'button';
meBtn.setAttribute('aria-haspopup', 'dialog');
const meCanvas = document.createElement('canvas');
meCanvas.setAttribute('aria-hidden', 'true');
const meText = document.createElement('span');
meText.innerHTML = 'Personalizar<small>Seu visual · C</small>';
meBtn.append(meCanvas, meText);
const refreshMe = () => preview.drawPortrait(meCanvas, player.look);
if (!LEGACY) {
  document.body.append(meBtn);
  refreshMe();
}

function openEditor() {
  if (editor || LEGACY) return;
  input.release();
  world.setIntent(player.id, { x: 0, y: 0 });
  meBtn.inert = true;
  editor = new AvatarEditor({
    assets,
    look: player.look,
    persisted: persistedLook,
    onSave: (look) => {
      player.look = look; // aplicado: vale na sessão mesmo se o navegador bloquear o armazenamento
      refreshMe();
      const r = saveLook(storage, look);
      if (!r.ok) return { ok: false, error: r.error ?? 'erro desconhecido' };
      persistedLook = look;
      return { ok: true };
    },
    onClose: (look) => {
      player.look = look;
      refreshMe();
      meBtn.inert = false;
      editor = null;
    },
  });
}
meBtn.onclick = openEditor;

// ---- atalhos da comparação histórica (?scene=compare ou ?body=a|b|c|d) ----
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
const LEGACY_KEYS = new Set(['KeyV', 'KeyG', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0']);
window.addEventListener('keydown', (e) => {
  if (editor) return;
  const L = player.look;
  if (!LEGACY && roomUI) {
    if (e.code === 'KeyE') { roomUI.interact(); return; }
    if (e.code === 'KeyI') { roomUI.showMap = !roomUI.showMap; return; }
  }
  if (LEGACY_KEYS.has(e.code) && !LEGACY) return; // fora da comparação, a customização é no editor
  switch (e.code) {
    case 'KeyC': openEditor(); break;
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
    case 'KeyN': renderer.setAmbient(renderer.ambient === AMBIENT ? AMBIENT_P02 : AMBIENT); break;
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
  return Object.values(l.items).map((eq) => catalogFor(l.body).items.find((i) => i.id === eq!.id)!.name).join(' · ');
}

function frame(now: number) {
  const raw = now - last;
  last = now;
  frameTimes[frameIdx++ % frameTimes.length] = raw;
  const dt = Math.min(raw / 1000, 0.1);

  const u0 = performance.now();
  bots.update(dt);
  mp?.update();
  world.update(dt);
  updateMs = updateMs * 0.9 + (performance.now() - u0) * 0.1;

  renderer.render(world, dt);
  if (roomUI) { roomUI.paused = editor !== null; roomUI.update(dt); }

  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    const p = perf();
    const body = catalogFor(player.look.body).bodies.find((b) => b.id === player.look.body)!;
    const d = renderer.debug;
    const lightLabel = d.lighting ? (renderer.ambient === AMBIENT ? 'noite' : 'noite P0.2') : 'clara';
    hud.innerHTML = `
      <div><b>Vizin</b> · ${scene ? `${scene.def.name}${roomUI?.zoneName ? ` · ${roomUI.zoneName}` : ''}` : 'Sala de teste'}</div>
      <div>${LEGACY ? `Proposta histórica <b>${body.id.toUpperCase()}</b> — ` : ''}${body.name} · ${itemsSummary(player.look)}</div>
      ${message ? `<div class="warn">${message}</div>` : ''}
      <div class="muted" style="margin-top:4px">${p.fps.toFixed(0)} fps · p95 ${p.frameP95Ms.toFixed(1)} ms · ${p.avatars} avatares · zoom ${p.zoom}× · luz ${lightLabel}${d.lighting ? ` · legibilidade ${d.legibility ? 'on' : 'off'}` : ''}</div>
      <div style="margin-top:6px"><span class="k">WASD</span>/<span class="k">↑↓←→</span>/clique andar · roda/<span class="k">+</span><span class="k">-</span> zoom${LEGACY ? '' : ' · <span class="k">C</span> personalizar'}${roomUI ? ' · <span class="k">E</span> interagir · <span class="k">I</span> áreas' : ''}</div>
      ${LEGACY ? `<div><span class="k">V</span> proposta · <span class="k">G</span> todos → próxima · <span class="k">E</span> expressão · <span class="k">1</span>–<span class="k">0</span> itens e cores</div>` : ''}
      <div><span class="k">L</span> luz <span class="k">N</span> ambiente <span class="k">K</span> legibilidade <span class="k">B</span> <span class="k">P</span> <span class="k">H</span></div>`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Ganchos para validação automatizada no navegador.
Object.assign(window, { __vizin: { world, renderer, perf, player, catalog, equip, assets, openEditor, editor: () => editor, scene, roomUI, worldAssets, mp } });
