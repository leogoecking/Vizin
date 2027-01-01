// Composição do protótipo: mundo (core) + entrada (input) + avatar (avatar) + renderizador (render).
// O loop vive aqui; o renderizador não dirige a simulação.
import { createTestRoom } from './core/room';
import { World } from './core/world';
import type { Direction } from './core/direction';
import { InputController, isTypingTarget } from './input/input';
import { Wanderers } from './input/bots';
import { PixiRenderer } from './render/pixi/PixiRenderer';
import type { WorldRenderer } from './render/types';
import { catalog as production, catalogFor, equip, legacyCatalog, unequip } from './avatar/outfit';
import type { Look, Slot } from './avatar/types';
import { randomLook as randomProductionLook } from './avatar/looks';
import { browserStorage, loadLook, sanitizeLook, saveLook } from './avatar/persistence';
import { COMPARE_LOOKS, COMPARE_ROWS } from './showcase';
import { AMBIENT, AMBIENT_P02 } from './render/art/palette';
import { loadAvatarAssets } from './render/avatar-assets';
import { AvatarEditor } from './editor/editor';
import { AvatarPreview } from './editor/preview';
import { buildRoom, type RoomScene } from './world/room';
import { seatPose } from './world/interact';
import { furnitureCatalog, loadWorldAssets, rooms } from './render/world-assets';
import { RoomUI } from './ui/room-ui';
import { Multiplayer, showOfflineNotice, takeToken, wsUrl } from './net/mp';
import { chooseNet } from './net/mode';
import { getSession, type Me } from './account/client';
import { AccountLookSync, lookSyncLabel } from './account/look-sync';
import { ChatPanel } from './ui/chat';
import { AudioMixer } from './audio/mixer';
import { mountAudioPanel } from './ui/audio-panel';

// A sala só fica visível depois da escolha offline ou da admissão confirmada pelo servidor.
document.getElementById('app')!.style.visibility = 'hidden';
const params = new URLSearchParams(location.search);
// Multiplayer: padrão na URL principal quando o servidor da mesma origem o anuncia (alpha
// experimental, src/net/mode.ts). ?net=off força o offline; ?net=staging|local como na P1.0.
const NET_CHOICE = await chooseNet(params, (i, init) => fetch(i, init));
const NET = NET_CHOICE.net;
// P1.1 (R3, R5): HUD técnico, atalhos de depuração, NPCs e parâmetros históricos só com ?debug=1.
// A sala de teste (?room=test) continua com NPCs, como bancada.
const DEBUG = params.get('debug') === '1';
const dbg = (k: string) => (DEBUG ? params.get(k) : null);
const ROOM_PARAM = params.get('room');
const TEST_ROOM = ROOM_PARAM === 'test';
const NPCS = DEBUG || TEST_ROOM ? Math.max(0, Number(params.get('npcs') ?? (NET ? 0 : 2))) : 0;
const SEED = Number(params.get('seed') ?? 7);
const BODY = dbg('body'); // força uma proposta histórica (a|b|c|d) em todos os avatares
const SCENE = dbg('scene'); // 'compare': propostas históricas lado a lado
const AMBIENT_PARAM = dbg('ambient'); // 'p02' = ambiente histórico mais escuro
const LEGACY = SCENE === 'compare' || (BODY !== null && legacyCatalog.bodies.some((b) => b.id === BODY));
// Sala: A Resenha por padrão (P0.4); ?room=test abre a sala de teste da P0.1–P0.3 (também usada na comparação).
const ROOM_ID = NET ? 'a-resenha' : SCENE === 'compare' || TEST_ROOM ? 'test' : rooms.has(ROOM_PARAM ?? '') ? ROOM_PARAM! : 'a-resenha';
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

/** Texto de interface: sempre `textContent` (nada de rede ou de erro vira HTML). */
function h(tag: string, text?: string, cls?: string): HTMLElement {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
const fatal = (text: string) => document.getElementById('hud')!.replaceChildren(h('div', text, 'warn'));

// Arte de produção: PNGs indexadas (carregadas antes do mundo aparecer).
const assets = await loadAvatarAssets().catch((e: Error) => {
  fatal(`Não foi possível carregar a arte do avatar: ${e.message}`);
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
    fatal(`Não foi possível carregar o cenário: ${e.message}`);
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
// P1.2a: no modo sessão (mesma origem), a identidade vem do cookie; sem sessão, a tela de entrada
let account: Me | null = null;
let lookSync: AccountLookSync | null = null;
let meStatus: HTMLElement | null = null;
let netToken: string | null = null;
let admittedMp: Multiplayer | null = null;
if (netUrl) {
  const auth = NET === 'staging' ? NET_CHOICE.auth ?? await authMode() : 'token';
  if (auth === 'session') {
    const s = await getSession((i, init) => fetch(i, init));
    if (s.kind === 'signed_in' || s.kind === 'signed_out') {
      const { showEntry } = await import('./account/entry');
      const admit = async (): Promise<'online' | 'nickname_taken' | 'full' | 'closed' | 'unavailable'> => {
        let candidate!: Multiplayer;
        const result = await new Promise<'online' | 'nickname_taken' | 'full' | 'closed' | 'unavailable'>((resolve) => {
          const timer = setTimeout(() => resolve('unavailable'), 15_000);
          candidate = new Multiplayer(world, player.id, netUrl, null, player.look, (id) => (scene ? seatPose(scene, id) : undefined), (status) => {
            if (status === 'online' || status === 'nickname_taken' || status === 'full' || status === 'closed') { clearTimeout(timer); resolve(status); }
            else if (status === 'denied' || status === 'outdated' || status === 'replaced') { clearTimeout(timer); resolve('unavailable'); }
          });
        });
        if (result === 'online') admittedMp = candidate;
        else candidate.dispose();
        return result;
      };
      // null: a pessoa escolheu explorar offline (ou o cadastro está fechado)
      account = await showEntry({ state: s.kind === 'signed_out' ? s.state : { signup: true, terms: '' }, initialSession: s.kind === 'signed_in' ? s.me : undefined, look: player.look, fetch: (i, init) => fetch(i, init), admit });
      if (!account) showOfflineNotice('chosen');
    } else {
      console.warn('[vizin] identidade indisponível agora; seguindo offline');
      showOfflineNotice('unavailable');
    }
    if (account && !account.guest) {
      // aparência na conta: só "salva" depois da confirmação do servidor (src/account/look-sync.ts)
      lookSync = new AccountLookSync({
        userId: account.user.id, serverRev: account.lookRev ?? 0, fetch: (i, init) => fetch(i, init), now: () => Date.now(),
        setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id as number), storage,
        onStatus: (st) => { if (meStatus) meStatus.textContent = lookSyncLabel(st); },
      });
      // vale a mais nova: a alteração que não chegou à conta (guardada neste navegador) ou a da conta
      const latest = lookSync.recovered() ?? account.look;
      if (latest) {
        const saved = sanitizeLook(latest).look;
        player.look = saved;
        persistedLook = saved;
      }
      if (lookSync.recovered()) void lookSync.flush();
      addEventListener('pagehide', () => lookSync?.pagehide());
      addEventListener('online', () => lookSync?.retryNow());
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lookSync?.retryNow(); });
    }
  } else netToken = takeToken();
}
if (!NET && NET_CHOICE.reason) showOfflineNotice(NET_CHOICE.reason);
async function authMode(): Promise<'session' | 'token'> {
  try { const h = await (await fetch('/api/health', { cache: 'no-store' })).json(); return h?.auth === 'session' ? 'session' : 'token'; } catch { return 'token'; }
}
const mp = admittedMp ?? (netUrl && netToken ? new Multiplayer(world, player.id, netUrl, netToken, player.look, (id) => (scene ? seatPose(scene, id) : undefined)) : null);
// A conexão já recebeu o welcome; sincroniza a aparência recuperada da conta também na sala.
if (mp && account && !account.guest) mp.setLook(player.look);
document.getElementById('app')!.style.visibility = '';
if (NET && !mp) console.warn('[vizin] multiplayer: modo de rede desconhecido, sem sessão ou sem token (#token=...)');
// N4: no multiplayer, as ações da sala passam pelo cliente de rede (P1.5a: sentar é pedido ao servidor)
const roomUI: RoomUI | null = scene
  ? new RoomUI(scene, world, renderer, player.id, mp ? (t) => mp.moveTo(t) : undefined, mp ? mp.port((x) => roomUI!.apply(x)) : undefined)
  : null;
// P1.5a: recusa de assento vira aviso na sala (texto fixo, nunca dado da rede)
const SEAT_FAIL: Record<string, string> = {
  seat_taken: 'Esse lugar já está ocupado', too_far: 'Chegue mais perto para sentar', rate_limited: 'Calma: tente de novo em instantes',
};
if (mp && roomUI) {
  const prev = mp.session.onEvent;
  mp.session.onEvent = (e) => {
    prev(e);
    if (e.kind === 'seat_status' && e.state === 'failed' && e.code !== 'offline') roomUI.say(SEAT_FAIL[e.code ?? ''] ?? 'Não deu para sentar agora');
  };
}
if (AMBIENT_PARAM === 'p02') renderer.setAmbient(AMBIENT_P02);

let editor: AvatarEditor | null = null;
let chat: ChatPanel | null = null;
const input = new InputController({
  enabled: () => editor === null,
  typing: () => chat?.typing ?? false, // P1.3a: digitando no chat, WASD é texto
  target: renderer.canvas,
  pickTile: (x, y) => renderer.pickTile(x, y),
  commands: {
    setIntent: (v) => {
      if (v.x !== 0 || v.y !== 0) roomUI?.cancelPending('keyboard'); // R1: o teclado muda o destino
      if (mp) mp.setIntent(v); else world.setIntent(player.id, v);
    },
    moveTo: (t) => {
      roomUI?.cancelPending('destination'); // R1: clique no chão muda o destino
      if (mp) mp.moveTo(t); else world.moveTo(player.id, t);
    },
  },
  onZoom: (d) => renderer.zoomBy(d),
  onHover: (t, x, y) => { renderer.setHover(t); roomUI?.hover(x, y); },
  onClick: (x, y) => roomUI?.click(x, y) ?? false,
});

// Áudio da Resenha: o ciclo de vida pertence à página, inclusive ao explorar offline.
const audioBase = `${import.meta.env.BASE_URL}audio/`;
const audio = ROOM_ID === 'a-resenha' ? new AudioMixer({
  music: [
    { id: 'late-night-radio', title: 'Late Night Radio', artist: 'Kevin MacLeod', src: `${audioBase}music/late-night-radio.mp3` },
    { id: 'past-sadness', title: 'Past Sadness', artist: 'Kevin MacLeod', src: `${audioBase}music/past-sadness.mp3` },
  ],
  ambience: [
    { id: 'chuva', label: 'Chuva', src: `${audioBase}chuva.mp3` },
    { id: 'cafeteria', label: 'Cafeteria', src: `${audioBase}cafeteria.mp3` },
    { id: 'noite', label: 'Noite', src: `${audioBase}noite.mp3` },
    { id: 'lareira', label: 'Lareira', src: `${audioBase}lareira.mp3` },
  ],
  effects: `${audioBase}clique-suave.wav`,
}, storage) : null;
const audioPanel = audio ? mountAudioPanel(audio, () => input.release()) : null;
if (audio) {
  addEventListener('pagehide', (event) => {
    if (event.persisted) audio.pause();
    else {
      audioPanel?.destroy();
      audio.dispose();
    }
  });
}

// ---- chat público (P1.3a): só no multiplayer; nada de rede ou D1 além do WebSocket da sala ----
if (mp) {
  const panel = new ChatPanel({
    send: (text) => mp.session.chat(text),
    self: () => (mp.session.self ? { id: mp.session.self.id, name: mp.session.self.name } : null),
    bubble: (userId, b) => {
      const a = world.avatars.get(userId === mp.session.self?.id ? player.id : `net:${userId}`);
      if (a) a.bubble = b ? { id: b.id, text: b.text, until: performance.now() + b.ms } : undefined;
    },
    onFocus: () => input.release(), // solta as teclas: o avatar para onde está
    blocked: () => editor !== null,
    now: () => performance.now(),
  });
  chat = panel;
  const prev = mp.session.onEvent;
  mp.session.onEvent = (e) => { prev(e); panel.onSession(e); };
}

if (account?.guest) {
  const leave = h('button', 'Sair', 'vz-guest-leave') as HTMLButtonElement;
  leave.type = 'button';
  leave.addEventListener('click', async () => {
    leave.disabled = true;
    try {
      const response = await fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' });
      if (!response.ok) throw new Error('logout');
      audio?.pause();
      mp?.transport.stop();
      location.reload();
    } catch {
      leave.disabled = false;
      leave.textContent = 'Não foi possível sair. Tente novamente.';
    }
  });
  document.body.append(leave);
}

// ---- editor de avatar + retrato no HUD ----
const preview = new AvatarPreview(assets);
const meBtn = document.createElement('button');
meBtn.className = 'vz-me';
meBtn.type = 'button';
meBtn.setAttribute('aria-haspopup', 'dialog');
const meCanvas = document.createElement('canvas');
meCanvas.setAttribute('aria-hidden', 'true');
const meText = document.createElement('span');
meText.append('Personalizar', h('small', 'Seu visual · C'));
if (lookSync) {
  meStatus = h('small', lookSyncLabel(lookSync.status), 'vz-me-account');
  meStatus.setAttribute('role', 'status');
  meStatus.setAttribute('aria-live', 'polite');
  meText.append(meStatus);
}
meBtn.append(meCanvas, meText);
const refreshMe = () => preview.drawPortrait(meCanvas, player.look);
if (!LEGACY) {
  document.body.append(meBtn);
  refreshMe();
}

/** Aparência nova aplicada no jogo: vale localmente e, no multiplayer, para a sala. */
function applyLook(look: Look) {
  const changed = JSON.stringify(look) !== JSON.stringify(player.look);
  player.look = look;
  refreshMe();
  if (changed) mp?.setLook(look);
}
if (mp) mp.onSelfLook = (look) => { player.look = look; refreshMe(); }; // o servidor saneou

function openEditor() {
  if (editor || LEGACY) return;
  input.release();
  if (mp) mp.setIntent({ x: 0, y: 0 }); else world.setIntent(player.id, { x: 0, y: 0 });
  roomUI?.cancelPending('paused'); // R2: nenhuma ação dispara com o editor aberto
  meBtn.inert = true;
  if (audioPanel) {
    audioPanel.close();
    audioPanel.root.inert = true;
  }
  editor = new AvatarEditor({
    assets,
    look: player.look,
    persisted: persistedLook,
    onSave: (look) => {
      applyLook(look); // aplicado: vale na sessão mesmo se o navegador bloquear o armazenamento
      lookSync?.queue(look); // conta: enviada depois, confirmada pelo servidor (local-first)
      const r = saveLook(storage, look);
      if (!r.ok) return { ok: false, error: r.error ?? 'erro desconhecido' };
      persistedLook = look;
      audio?.playEffect();
      // não afirma "salvo na conta" antes da confirmação: o estado da conta aparece no botão do visual
      return lookSync ? { ok: true, text: 'Visual salvo neste navegador. Enviando para a conta…' } : { ok: true };
    },
    onClose: (look) => {
      applyLook(look);
      meBtn.inert = false;
      if (audioPanel) audioPanel.root.inert = false;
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
  if (editor || isTypingTarget(e.target) || chat?.typing) return; // P1.3a: digitando (chat ou seletor de emojis), atalhos não disparam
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
    case 'Equal': case 'NumpadAdd': renderer.zoomBy(1); return;
    case 'Minus': case 'NumpadSubtract': renderer.zoomBy(-1); return;
  }
  if (!DEBUG) return; // R3: atalhos técnicos só com ?debug=1
  switch (e.code) {
    case 'KeyB': renderer.debug.footprints = !renderer.debug.footprints; break;
    case 'KeyP': renderer.debug.paths = !renderer.debug.paths; break;
    case 'KeyL': renderer.debug.lighting = !renderer.debug.lighting; break;
    case 'KeyK': renderer.debug.legibility = !renderer.debug.legibility; break;
    case 'KeyN': renderer.setAmbient(renderer.ambient === AMBIENT ? AMBIENT_P02 : AMBIENT); break;
    case 'KeyH': hud.classList.toggle('hidden'); break;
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
    // R3: HUD do jogador (sala, área, visual, controles) sempre; o técnico só com ?debug=1.
    // Tudo por textContent: nenhum dado entra como HTML.
    const rows: HTMLElement[] = [];
    const where = h('div');
    where.append(h('b', 'Vizin'), ` · ${scene ? `${scene.def.name}${roomUI?.zoneName ? ` · ${roomUI.zoneName}` : ''}` : 'Sala de teste'}`);
    rows.push(where, h('div', `${LEGACY ? `Proposta histórica ${body.id.toUpperCase()} — ` : ''}${body.name} · ${itemsSummary(player.look)}`));
    if (message) rows.push(h('div', message, 'warn'));
    const keys = (...parts: Array<string | [string]>) => {
      const row = h('div');
      for (const p of parts) row.append(typeof p === 'string' ? p : h('span', p[0], 'k'));
      return row;
    };
    const ctl = keys(['WASD'], '/', ['↑↓←→'], '/clique andar · roda/', ['+'], ['-'], ' zoom', ...(LEGACY ? [] : [' · ', ['C'] as [string], ' personalizar']), ...(roomUI ? [' · ', ['E'] as [string], ' interagir · ', ['I'] as [string], ' áreas'] : []), ...(chat ? [' · ', ['Enter'] as [string], ' conversar'] : []));
    ctl.style.marginTop = '6px';
    rows.push(ctl);
    if (DEBUG) {
      const tech = h('div', `${p.fps.toFixed(0)} fps · p95 ${p.frameP95Ms.toFixed(1)} ms · ${p.avatars} avatares · zoom ${p.zoom}× · luz ${lightLabel}${d.lighting ? ` · legibilidade ${d.legibility ? 'on' : 'off'}` : ''}`, 'muted');
      tech.style.marginTop = '4px';
      rows.push(tech);
      if (LEGACY) rows.push(keys(['V'], ' proposta · ', ['G'], ' todos → próxima · ', ['E'], ' expressão · ', ['1'], '–', ['0'], ' itens e cores'));
      rows.push(keys(['L'], ' luz ', ['N'], ' ambiente ', ['K'], ' legibilidade ', ['B'], ' ', ['P'], ' ', ['H']));
    }
    hud.replaceChildren(...rows);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Ganchos para validação automatizada no navegador.
Object.assign(window, { __vizin: { world, renderer, perf, player, catalog, equip, assets, openEditor, editor: () => editor, scene, roomUI, worldAssets, mp, chat, seatPose: (id: string) => (scene ? seatPose(scene, id) : undefined) } });
