// Implementação PixiJS v8 do WorldRenderer.
import {
  Application,
  Container,
  Graphics,
  Rectangle,
  RenderTexture,
  Sprite,
  Text,
  Texture,
  TextureSource,
} from 'pixi.js';
import { gridToScreen, screenToTile, type Vec2 } from '../../core/iso';
import type { Avatar, World } from '../../core/world';
import { AVATAR_RADIUS, FRONT_SUFFIX } from '../../core/world';
import type { WorldObject } from '../../core/map';
import type { PixelCanvas } from '../art/pixel';
import { floorTile, lightTexture, objectArt, tileOutline, wallsArt, type WallArt } from '../art/env';
import { paintSheet, shadowCanvas, COLS, FRAME_H, FRAME_W } from '../art/avatar/sheets';
import { BODY_SPECS } from '../art/avatar/bodies';
import { catalog as avatarCatalog, legacyCatalog, requiredSheets, resolveLayers } from '../../avatar/outfit';
import { RecolorCache, recolorKey } from '../../avatar/composite';
import { rgbaToCanvas, type AvatarAssets } from '../avatar-assets';
import type { ResolvedLayer } from '../../avatar/types';
import { AMBIENT, LEGIBILITY_FLOOR, PAL } from '../art/palette';
import type { DebugFlags, RenderStats, WorldRenderer } from '../types';
import type { PlacedFurniture, ResolvedLight, RoomScene } from '../../world/room';
import { composeStatic, spritePlacement, type RGBAImage, type SpritePlacement } from '../../world/compose';

/** Sala declarativa a desenhar (P0.4). Sem ela, o renderizador desenha a sala de teste procedural. */
export interface RoomVisual {
  scene: RoomScene;
  images: Map<string, RGBAImage>;
}

const MAX_ZOOM = 8;

function tex(pc: PixelCanvas): Texture {
  return Texture.from(pc.toCanvas());
}

interface Light {
  sprite: Sprite;
  base: number; // alpha base
  flicker: number;
  loungePulse: boolean;
  rx: number; // raio da textura de luz (px de mundo)
  ry: number;
  /** Troca de cor em ciclo (telas). */
  cycle?: { colors: number[]; period: number };
}

/** Texturas de um sheet horizontal de N quadros, espelhando cada quadro se preciso. */
function frameTextures(img: RGBAImage, frames: number, mirror: boolean): Texture[] {
  const fw = img.width / frames;
  return Array.from({ length: frames }, (_, f) => {
    const out = new Uint8ClampedArray(fw * img.height * 4);
    for (let y = 0; y < img.height; y++) for (let x = 0; x < fw; x++) {
      const s = (y * img.width + f * fw + (mirror ? fw - 1 - x : x)) * 4;
      out.set(img.rgba.subarray(s, s + 4), (y * fw + x) * 4);
    }
    return Texture.from(rgbaToCanvas(out, fw, img.height));
  });
}

/**
 * Móvel de uma sala declarativa: sprite (com quadros, se animado), emissivo em
 * quadros no passe de luz, realce de interação e teste de clique por alfa.
 */
class FurnitureView {
  readonly main: Sprite;
  readonly fx = new Container();
  private readonly frames: Texture[];
  private readonly emissive: Sprite | null = null;
  private readonly emFrames: Texture[] = [];
  private readonly hl: Sprite;
  private readonly period: number;
  private readonly emPeriod: number;

  constructor(readonly f: PlacedFurniture, readonly p: SpritePlacement) {
    this.frames = frameTextures(p.image, p.frames, p.mirror);
    this.main = new Sprite(this.frames[0]);
    this.main.position.set(Math.round(p.x), Math.round(p.y));
    this.period = f.def.framePeriod ?? 0.2;
    this.emPeriod = f.def.emissivePeriod ?? 0.5;
    const eraser = new Sprite(this.frames[0]);
    eraser.blendMode = 'erase';
    eraser.position.copyFrom(this.main.position);
    this.fx.addChild(eraser);
    if (p.emissive && p.emissiveFrames) {
      this.emFrames = frameTextures(p.emissive, p.emissiveFrames, p.mirror);
      this.emissive = new Sprite(this.emFrames[0]);
      this.emissive.position.copyFrom(this.main.position);
      this.fx.addChild(this.emissive);
    }
    // realce: a própria arte somada no passe emissivo (não escurece com a noite)
    this.hl = new Sprite(this.frames[0]);
    this.hl.blendMode = 'add';
    this.hl.alpha = 0;
    this.hl.position.copyFrom(this.main.position);
    this.fx.addChild(this.hl);
  }

  animate(time: number): void {
    if (this.frames.length > 1) this.main.texture = this.frames[Math.floor(time / this.period) % this.frames.length];
    if (this.emissive && this.emFrames.length > 1) this.emissive.texture = this.emFrames[Math.floor(time / this.emPeriod) % this.emFrames.length];
  }

  setHighlight(on: boolean, time: number): void {
    this.hl.alpha = on ? 0.22 + 0.08 * Math.sin(time * 5) : 0;
  }

  /** Pixel opaco da arte sob o ponto (pixels de mundo)? `front`: só a frente (P1.5b). */
  hit(wx: number, wy: number, front = false): boolean {
    const { p } = this;
    const img = front ? p.front : p.image;
    if (!img) return false;
    let lx = Math.floor(wx - this.main.x);
    const ly = Math.floor(wy - this.main.y);
    if (lx < 0 || ly < 0 || lx >= p.frameWidth || ly >= img.height) return false;
    if (p.mirror) lx = p.frameWidth - 1 - lx;
    return img.rgba[(ly * img.width + lx) * 4 + 3] > 0;
  }
}

/**
 * Frente de um móvel de assento (P1.5b): o braço próximo, o encosto visto por trás, a borda do
 * puff. Fica na ordem de desenho depois de quem está sentado nele; no passe emissivo é borracha
 * (apaga o avatar iluminado onde a frente o cobre, como qualquer objeto na frente).
 */
class FrontView {
  readonly main: Sprite;
  readonly fx = new Container();

  constructor(readonly owner: FurnitureView, img: RGBAImage) {
    const t = frameTextures(img, 1, owner.p.mirror)[0];
    this.main = new Sprite(t);
    this.main.position.copyFrom(owner.main.position);
    const eraser = new Sprite(t);
    eraser.blendMode = 'erase';
    eraser.position.copyFrom(this.main.position);
    this.fx.addChild(eraser);
  }
}

class ObjectView {
  readonly main: Sprite;
  readonly fx = new Container(); // no passe emissivo: borracha + emissivo
  private readonly emissive: Sprite | null = null;
  private readonly frames: Texture[];

  constructor(o: WorldObject) {
    const art = objectArt(o.kind, o.w, o.h);
    const s = gridToScreen(o.x, o.y);
    const t = tex(art.base);
    this.main = new Sprite(t);
    this.main.position.set(s.x - art.ox, s.y - art.oy);
    this.frames = art.emissive.map(tex);
    const eraser = new Sprite(t);
    eraser.blendMode = 'erase';
    eraser.position.copyFrom(this.main.position);
    this.fx.addChild(eraser);
    if (this.frames.length) {
      this.emissive = new Sprite(this.frames[0]);
      this.emissive.position.copyFrom(this.main.position);
      this.fx.addChild(this.emissive);
    }
  }

  animate(time: number): void {
    if (this.emissive && this.frames.length > 1) {
      this.emissive.texture = this.frames[Math.floor(time / 0.9) % this.frames.length];
    }
  }
}

const FOOT_Y = 62;
/** P1.5b: linha (no quadro) do contato do quadril com o assento; vem de `frame.seatPivot`. */
const HIP_Y = (avatarCatalog.frame.seatPivot ?? [24, 45])[1];
const COLUMN = new Map(avatarCatalog.frame.columns.map((c, i) => [c, i] as const));
const cols = (...names: string[]) => names.map((n) => COLUMN.get(n)!).filter((i) => i !== undefined);
const IDLE_FRAMES = cols('idle0', 'idle1');
const WALK_FRAMES = cols('walk0', 'walk1', 'walk2', 'walk3');
const SIT_FRAMES = { sit: cols('sit0', 'sit1'), sitLow: cols('sitLow0', 'sitLow1') };
/** Respiração sentada: um pouco mais lenta que a de pé (0,7 s). */
const SIT_RATE = 0.9;

function hexNum(h: string | null): number {
  return h ? parseInt(h.slice(1), 16) : 0xffffff;
}

/** Multiplica duas cores RGB (tint da peça × luz no avatar). */
function mulColor(a: number, b: number): number {
  const ch = (s: number) => Math.round((((a >> s) & 255) * ((b >> s) & 255)) / 255);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/**
 * Texturas de avatar: sheets procedurais históricas (tint por multiplicação) e
 * PNGs de produção (paleta indexada). Cada combinação sheet + cores escolhidas
 * vira uma textura recolorida uma única vez (cache), recortada em quadros.
 */
class AvatarArt {
  private readonly frames = new Map<string, Texture[][]>();
  private readonly recolor: RecolorCache | null;
  recolorMs = 0;

  constructor(private readonly assets: AvatarAssets | null) {
    this.recolor = assets ? new RecolorCache(assets.palettes, 64) : null;
  }

  /** Recorta pela largura real: sheets de produção têm 10 colunas; as procedurais históricas, 6. */
  private static slice(base: Texture, rows: number, columns = COLS): Texture[][] {
    return Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (_, col) =>
        new Texture({ source: base.source, frame: new Rectangle(col * FRAME_W, row * FRAME_H, FRAME_W, FRAME_H) })));
  }

  /** Sheets procedurais históricas: geradas só quando algum avatar as usa (cena de comparação). */
  private legacyRows: Map<string, number> | null = null;
  private procedural(sheet: string): Texture[][] | null {
    this.legacyRows ??= new Map(legacyCatalog.bodies.flatMap((b) => requiredSheets(b.id, legacyCatalog).map((r) => [r.sheet, r.rows] as const)));
    const rows = this.legacyRows.get(sheet);
    if (rows === undefined) return null;
    const body = sheet.slice(0, sheet.indexOf('/'));
    const pc = paintSheet(BODY_SPECS[body], sheet.slice(body.length + 1), rows);
    return AvatarArt.slice(tex(pc), rows);
  }

  get(L: ResolvedLayer): Texture[][] {
    const key = recolorKey(L.sheet, L.recolor);
    let f = this.frames.get(key);
    if (f) return f;
    const img = this.assets?.images.get(L.sheet);
    if (!img) {
      f = this.procedural(L.sheet) ?? undefined;
      if (!f) throw new Error(`Sheet ausente: ${L.sheet}`);
      this.frames.set(key, f);
      return f;
    }
    const t0 = performance.now();
    const rgba = this.recolor!.get(L.sheet, img, L.recolor);
    f = AvatarArt.slice(Texture.from(rgbaToCanvas(rgba, img.width, img.height)), img.height / FRAME_H, img.width / FRAME_W);
    this.frames.set(key, f);
    this.recolorMs += performance.now() - t0;
    return f;
  }

  get textures(): number {
    return this.frames.size;
  }
}

/**
 * Um avatar = pilha de sprites resolvida pelo catálogo (src/avatar).
 * main: no cenário, escurecido pelo mapa de luz.
 * fx: no passe emissivo. Em modo legibilidade, desenha o avatar já iluminado
 * (luz calculada por avatar, com piso mínimo); senão, só apaga o emissivo de trás.
 */
class AvatarView {
  readonly main = new Container();
  readonly fx = new Container();
  private readonly mainFig = new Container();
  private readonly fxFig = new Container();
  private readonly mainSprites: Sprite[] = [];
  private readonly fxSprites: Sprite[] = [];
  private layers: ResolvedLayer[] = [];
  private rows: Texture[][][] = [];
  private key = '';
  private litMode: boolean | null = null;
  private readonly shadow: Sprite;
  /** Sentado (P1.5b): o desenho sobe com o assento; o recorte de clique muda. */
  seated = false;
  /** Coluna da sheet desenhada neste quadro (E2E/depuração). */
  column = 0;

  constructor(private readonly art: AvatarArt, shadow: Texture) {
    this.shadow = new Sprite(shadow);
    this.shadow.anchor.set(0.5);
    this.main.addChild(this.shadow, this.mainFig);
    this.fx.addChild(this.fxFig);
  }

  private sprite(pool: Sprite[], parent: Container, i: number): Sprite {
    while (pool.length <= i) {
      const s = new Sprite();
      s.anchor.set(0.5, FOOT_Y / 64);
      parent.addChild(s);
      pool.push(s);
    }
    return pool[i];
  }

  update(a: Avatar, lit: boolean, light: number): void {
    const key = `${a.dir}|${JSON.stringify(a.look)}`;
    if (key !== this.key) {
      this.key = key;
      this.layers = resolveLayers(a.look, a.dir);
      this.rows = this.layers.map((L) => this.art.get(L));
      this.litMode = null;
    }
    // sentado só com as colunas de sentar na sheet (as procedurais históricas têm 6): sem elas, de pé
    const canSit = this.rows.every((r) => r[0].length > SIT_FRAMES.sitLow[1]);
    const sit = a.state === 'sit' && a.seat && canSit ? SIT_FRAMES[a.seat.pose ?? 'sit'] : null;
    const seq = a.state === 'walk' ? WALK_FRAMES : sit ?? IDLE_FRAMES;
    const rate = a.state === 'walk' ? 0.11 : sit ? SIT_RATE : 0.7;
    const want = seq[Math.floor(a.animTime / rate) % seq.length];
    this.column = want;
    const n = this.layers.length;
    const modeChanged = this.litMode !== lit;
    this.litMode = lit;
    for (let i = 0; i < n; i++) {
      const L = this.layers[i];
      const row = this.rows[i][L.row];
      // sheet sem as colunas de sentar (procedural histórica): fica na respiração de pé
      const t = row[want] ?? row[IDLE_FRAMES[Math.floor(a.animTime / 0.7) % IDLE_FRAMES.length]];
      const base = hexNum(L.tint);
      const m = this.sprite(this.mainSprites, this.mainFig, i);
      const f = this.sprite(this.fxSprites, this.fxFig, i);
      m.texture = t;
      f.texture = t;
      m.scale.x = f.scale.x = L.mirror ? -1 : 1;
      m.visible = !lit;
      f.visible = true;
      m.tint = base;
      if (lit) f.tint = mulColor(base, light);
      if (modeChanged) f.blendMode = lit ? 'normal' : 'erase';
    }
    for (let i = n; i < this.mainSprites.length; i++) {
      this.mainSprites[i].visible = false;
      this.fxSprites[i].visible = false;
    }
    // Posição em pixel inteiro de mundo: evita "tremor" de subpixel. Sentado (P1.5b): a linha do
    // quadril (HIP_Y no quadro) fica sobre o ponto `hip` do assento, `height` px acima do chão.
    const seat = sit ? a.seat : undefined;
    const hip = seat ? seat.hip ?? seat.at : a.pos;
    const s = gridToScreen(hip.x, hip.y);
    const x = Math.round(s.x);
    const y = Math.round(s.y) + (seat ? FOOT_Y - HIP_Y - (seat.height ?? 0) : 0);
    this.seated = !!seat;
    this.shadow.visible = !seat; // a sombra de contato é a do móvel
    this.main.position.set(x, y);
    this.fx.position.set(x, y);
  }
}

/** Altura do rótulo acima dos pés, em px de mundo (a cabeça fica em ~−56). */
const LABEL_Y = -60;
const LABEL_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
/** Balão (P1.3a), em px CSS: largura máxima do texto, espaço até o nickname, ponta e esmaecimento final. */
const BUBBLE_WRAP = 190;
const BUBBLE_GAP = 4;
const BUBBLE_TAIL = 5;
const BUBBLE_FADE_MS = 400;
const NAME_H = 16;

/**
 * Nickname acima da cabeça e, acima dele, o balão de chat (P1.3a). Texto puro desenhado no canvas
 * pelo Pixi (nunca HTML): não há injeção — um "<script>" aparece como os caracteres que são.
 * Fica numa camada acima da iluminação (o mapa de luz não o escurece) e é contra-escalado pelo
 * zoom, então tem tamanho constante na tela e segue câmera e movimento pela posição do avatar.
 * Texto e fundo só são refeitos quando o nome ou o balão mudam; por quadro, só posição e escala.
 */
class NameLabel {
  readonly root = new Container();
  private readonly bg = new Graphics();
  private readonly text: Text;
  private readonly bubble = new Container();
  private readonly bubbleBg = new Graphics();
  private readonly bubbleText: Text;
  private name = '';
  private bubbleId = '';
  private bubbleW = 0;
  private bubbleH = 0;
  private k = 0;
  /** Largura do nickname, em px CSS (constante na tela). */
  w = 0;

  constructor(self: boolean) {
    this.text = new Text({
      text: '',
      style: { fontFamily: LABEL_FONT, fontSize: 11, fontWeight: '600', fill: self ? PAL.verdeLima : PAL.creme, letterSpacing: 0.2 },
    });
    this.text.anchor.set(0.5, 1);
    this.bubbleText = new Text({
      text: '',
      style: { fontFamily: LABEL_FONT, fontSize: 12, fill: PAL.azulNoite, wordWrap: true, wordWrapWidth: BUBBLE_WRAP, breakWords: true, lineHeight: 15 },
    });
    this.bubbleText.anchor.set(0.5, 1);
    this.bubble.addChild(this.bubbleBg, this.bubbleText);
    this.bubble.visible = false;
    this.root.addChild(this.bg, this.text, this.bubble);
  }

  /** Altura do bloco (nickname + balão), em px CSS. */
  get h(): number { return this.name ? NAME_H + (this.bubble.visible ? BUBBLE_GAP + BUBBLE_TAIL + this.bubbleH : 0) : this.bubble.visible ? BUBBLE_TAIL + this.bubbleH : 0; }
  /** Largura do bloco, em px CSS. */
  get blockW(): number { return Math.max(this.name ? this.w : 0, this.bubble.visible ? this.bubbleW : 0); }

  /** Devolve true se algum texto foi refeito (para a estatística de recriação). */
  update(name: string, x: number, y: number, k: number, lift = 0): boolean {
    let changed = false;
    if (name !== this.name) {
      this.name = name;
      this.text.text = name;
      this.text.visible = this.bg.visible = !!name;
      const w = (this.w = name ? Math.ceil(this.text.width) + 10 : 0);
      this.text.position.set(0, -3);
      this.bg.clear();
      if (name) this.bg.roundRect(-Math.ceil(w / 2), -NAME_H, w, NAME_H, 6).fill({ color: PAL.azulNoite, alpha: 0.72 }).stroke({ color: PAL.creme, alpha: 0.14, width: 1 });
      this.layoutBubble();
      changed = true;
    }
    if (k !== this.k) { this.k = k; this.root.scale.set(1 / k); }
    this.root.position.set(x, y + LABEL_Y - lift);
    return changed;
  }

  /** Balão novo, o mesmo (só esmaece no fim) ou nenhum. Devolve true se o texto foi refeito. */
  setBubble(b: { id: string; text: string; until: number } | null, now: number): boolean {
    if (!b || now >= b.until) {
      if (this.bubble.visible) { this.bubble.visible = false; this.bubbleId = ''; }
      return false;
    }
    let changed = false;
    if (b.id !== this.bubbleId) {
      this.bubbleId = b.id;
      this.bubbleText.text = b.text;
      this.bubbleW = Math.ceil(this.bubbleText.width) + 16;
      this.bubbleH = Math.ceil(this.bubbleText.height) + 10;
      const w = this.bubbleW, h = this.bubbleH;
      // caixa creme com ponta para baixo (apontando para o nickname/avatar)
      this.bubbleBg.clear()
        .roundRect(-Math.ceil(w / 2), -h, w, h, 9).fill({ color: PAL.creme, alpha: 0.96 })
        .poly([-5, 0, 5, 0, 0, BUBBLE_TAIL]).fill({ color: PAL.creme, alpha: 0.96 });
      this.bubbleText.position.set(0, -5);
      this.bubble.visible = true;
      this.layoutBubble();
      changed = true;
    }
    this.bubble.alpha = Math.min(1, (b.until - now) / BUBBLE_FADE_MS);
    return changed;
  }

  private layoutBubble(): void {
    this.bubble.position.set(0, this.name ? -(NAME_H + BUBBLE_GAP + BUBBLE_TAIL) : -BUBBLE_TAIL);
  }

  get label(): string { return this.name; }
  get bubbleText_(): string { return this.bubble.visible ? this.bubbleText.text : ''; }
}

export class PixiRenderer implements WorldRenderer {
  readonly debug: DebugFlags = { footprints: false, paths: false, lighting: true, legibility: true };
  readonly stats: RenderStats = { syncMs: 0, lightMs: 0, drawMs: 0, zoom: 1, dpr: 1, backend: '' };

  private readonly worldRoot = new Container();
  private readonly floorLayer = new Container();
  private readonly sorted = new Container();
  private readonly debugLayer = new Graphics();
  private lightSprite!: Sprite;
  private emissiveSprite!: Sprite;
  private readonly lightScene = new Container();
  private readonly fxScene = new Container();
  private readonly fxSorted = new Container();
  private readonly fxMarkers = new Container();
  private lightRT!: RenderTexture;
  private fxRT!: RenderTexture;
  private bounds!: Rectangle;
  private walls!: WallArt;
  private readonly lights: Light[] = [];
  private tvLight: Sprite | null = null;

  private readonly objectViews = new Map<string, ObjectView | FurnitureView>();
  /** Móveis da sala declarativa, da frente para o fundo na última ordenação (para o clique). */
  private readonly furnitureViews = new Map<string, FurnitureView>();
  /** P1.5b: frentes dos móveis de assento, por `<móvel>#front`. */
  private readonly frontViews = new Map<string, FrontView>();
  private readonly wallItemViews: FurnitureView[] = [];
  private highlightId: string | null = null;
  private readonly avatarViews = new Map<string, AvatarView>();
  private readonly labelLayer = new Container();
  private readonly labels = new Map<string, NameLabel>();
  /** Rótulos criados e textos refeitos desde o início (teste: nada se recria por quadro). */
  readonly labelStats = { created: 0, retexts: 0, destroyed: 0, bubbles: 0 };
  private avatarArt!: AvatarArt;
  private shadowTex!: Texture;
  private hover!: Sprite;
  private target!: Sprite;
  private hoverTile: Vec2 | null = null;

  private zoom = 2;
  private userZoomed = false;
  private cam = { x: 0, y: 0, init: false };
  private time = 0;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private lastOrder = '';

  private constructor(private readonly app: Application, private readonly playerId: string) {}

  static async create(host: HTMLElement, world: World, playerId: string, assets: AvatarAssets | null = null, room: RoomVisual | null = null): Promise<PixiRenderer> {
    // Pixel art: amostragem por vizinho mais próximo em todas as texturas.
    TextureSource.defaultOptions.scaleMode = 'nearest';
    const app = new Application();
    await app.init({
      resizeTo: window,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      antialias: false,
      roundPixels: true,
      background: PAL.azulNoite,
      autoStart: false, // o loop é do main (lógica e render separados)
    });
    app.ticker.stop();
    host.appendChild(app.canvas);
    const r = new PixiRenderer(app, playerId);
    r.build(world, assets, room);
    return r;
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  // ---------- construção da cena ----------

  private build(world: World, assets: AvatarAssets | null, room: RoomVisual | null): void {
    const map = world.map;
    this.stats.backend = this.app.renderer.name;
    const wallLayer = new Container(); // paredes + itens de parede (atrás de tudo)
    const fxWall = new Container(); // emissivos das paredes e dos itens de parede
    let roomLights: ResolvedLight[] = [];

    if (room) {
      // ---- sala declarativa (P0.4): composição estática + sprites dos móveis
      const st = composeStatic(room.scene, (sp) => room.images.get(sp));
      if (st.missing.length) throw new Error(`Sprites de cenário ausentes: ${st.missing.join(', ')}`);
      const b = st.bounds;
      this.bounds = new Rectangle(b.x, b.y, b.width, b.height);
      const layerSprite = (l: RGBAImage) => {
        const sp = new Sprite(Texture.from(rgbaToCanvas(l.rgba, l.width, l.height)));
        sp.position.set(b.x, b.y);
        return sp;
      };
      wallLayer.addChild(layerSprite(st.walls));
      this.floorLayer.addChild(layerSprite(st.floor));
      fxWall.addChild(layerSprite(st.wallsEmissive));
      for (const f of room.scene.furniture) {
        if (f.def.layer === 'floor') continue; // já está na composição do piso
        const p = spritePlacement(f, (sp) => room.images.get(sp));
        if (!p) throw new Error(`Sprite ausente: ${f.rot.sprite}`);
        const v = new FurnitureView(f, p);
        if (f.wall) {
          wallLayer.addChild(v.main);
          fxWall.addChild(v.fx);
          this.wallItemViews.push(v);
        } else {
          this.objectViews.set(f.id, v);
          this.furnitureViews.set(f.id, v);
          this.sorted.addChild(v.main);
          this.fxSorted.addChild(v.fx);
          if (p.front) {
            // P1.5b: a frente só aparece quando alguém está sentado (o zIndex a põe depois dele)
            const fr = new FrontView(v, p.front);
            fr.main.visible = fr.fx.visible = false;
            this.frontViews.set(f.id + FRONT_SUFFIX, fr);
            this.sorted.addChild(fr.main);
            this.fxSorted.addChild(fr.fx);
          }
        }
      }
      roomLights = [...room.scene.lights, ...st.panelLights];
    } else {
      // ---- sala de teste procedural (P0.1–P0.3)
      this.walls = wallsArt(map.width, map.height);
      const w = this.walls;
      this.bounds = new Rectangle(w.x, w.y, w.base.width, w.base.height);
      const wallSprite = new Sprite(tex(w.base));
      wallSprite.position.set(w.x, w.y);
      wallLayer.addChild(wallSprite);
      const wallFx = new Sprite(tex(w.emissive));
      wallFx.position.set(w.x, w.y);
      fxWall.addChild(wallFx);

      // piso: um sprite por tile (valida o pipeline de tiles 64×32)
      const tiles = [0, 1, 2].map((v) => tex(floorTile(v)));
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const s = new Sprite(tiles[(x * 7 + y * 13) % 3]);
          const p = gridToScreen(x, y);
          s.position.set(p.x - 32, p.y);
          this.floorLayer.addChild(s);
        }
      }

      for (const o of map.objects) {
        const v = new ObjectView(o);
        this.objectViews.set(o.id, v);
        if (o.floor) this.floorLayer.addChild(v.main);
        else {
          this.sorted.addChild(v.main);
          this.fxSorted.addChild(v.fx);
        }
      }
    }

    // avatar: PNGs de produção (recoloridas sob demanda) + propostas históricas procedurais
    this.avatarArt = new AvatarArt(assets);
    this.shadowTex = tex(shadowCanvas());

    // marcadores (no passe emissivo: não escurecem e são ocluídos corretamente)
    const outlineTex = tex(tileOutline());
    this.hover = new Sprite(outlineTex);
    this.hover.tint = PAL.creme;
    this.hover.alpha = 0.55;
    this.target = new Sprite(outlineTex);
    this.target.tint = PAL.verdeLima;
    this.fxMarkers.addChild(this.hover, this.target);

    // ---- iluminação ----
    const ambient = new Graphics().rect(0, 0, this.bounds.width, this.bounds.height).fill(0xffffff);
    ambient.tint = this.ambient;
    this.ambientFill = ambient;
    const lightsLayer = new Container();
    lightsLayer.position.set(-this.bounds.x, -this.bounds.y);
    this.lightScene.addChild(ambient, lightsLayer);
    const big = tex(lightTexture(170, 85));
    const mid = tex(lightTexture(90, 45));
    const small = tex(lightTexture(46, 23));
    const radius = new Map<Texture, [number, number]>([[big, [170, 85]], [mid, [90, 45]], [small, [46, 23]]]);
    const addLight = (t: Texture, x: number, y: number, tint: number, alpha: number, flicker = 0, cycle?: Light['cycle'], loungePulse = false) => {
      const s = new Sprite(t);
      s.anchor.set(0.5);
      s.position.set(Math.round(x), Math.round(y));
      s.tint = tint;
      s.alpha = alpha;
      s.blendMode = 'add';
      lightsLayer.addChild(s);
      const [rx, ry] = radius.get(t)!;
      this.lights.push({ sprite: s, base: alpha, flicker, loungePulse, rx, ry, cycle });
      return s;
    };
    const byRadius = { small, mid, big };
    for (const l of roomLights) {
      const c = gridToScreen(l.x, l.y);
      // Anima só a sanca existente, no passe de luz local. O catálogo continua igual.
      const loungePulse = room?.scene.def.id === 'a-resenha' && l.id === 'sanca-lounge';
      addLight(byRadius[l.radius], c.x, c.y - l.z, l.color, l.intensity, l.flicker, l.cycle, loungePulse);
    }
    for (const o of room ? [] : map.objects) {
      const c = gridToScreen(o.x + o.w / 2, o.y + o.h / 2);
      if (o.kind === 'floor-lamp') {
        addLight(big, c.x, c.y - 10, PAL.ambar, 0.85, 0.03);
        addLight(small, c.x, c.y - 46, PAL.creme, 0.9);
      }
      if (o.kind === 'desk') addLight(mid, c.x, c.y + 10, PAL.ciano, 0.45);
      if (o.kind === 'tv-stand') this.tvLight = addLight(mid, c.x, c.y + 24, PAL.ciano, 0.5);
      if (o.kind === 'counter') addLight(mid, c.x, c.y - 8, PAL.ambar, 0.5, 0.02);
    }
    for (const win of room ? [] : this.walls.windows) {
      addLight(mid, win.x, win.y + 10, 0x6f8fc4, 0.4);
      addLight(mid, win.x + 20, win.y + 80, 0x6f8fc4, 0.25);
    }

    // passe emissivo: janelas, telas, cúpula e marcadores; tudo que estiver
    // na frente "apaga" (blend erase) o emissivo de trás.
    const fxContent = new Container();
    fxContent.position.set(-this.bounds.x, -this.bounds.y);
    this.fxSorted.sortableChildren = true;
    fxContent.addChild(fxWall, this.fxMarkers, this.fxSorted);
    this.fxScene.addChild(fxContent);

    this.lightRT = RenderTexture.create({ width: this.bounds.width, height: this.bounds.height, scaleMode: 'nearest' });
    this.fxRT = RenderTexture.create({ width: this.bounds.width, height: this.bounds.height, scaleMode: 'nearest' });
    this.lightSprite = new Sprite(this.lightRT);
    this.lightSprite.position.set(this.bounds.x, this.bounds.y);
    this.lightSprite.blendMode = 'multiply';
    this.emissiveSprite = new Sprite(this.fxRT);
    this.emissiveSprite.position.set(this.bounds.x, this.bounds.y);

    this.sorted.sortableChildren = true;
    this.labelLayer.sortableChildren = true;
    this.worldRoot.addChild(wallLayer, this.floorLayer, this.sorted, this.lightSprite, this.emissiveSprite, this.labelLayer, this.debugLayer);
    this.app.stage.addChild(this.worldRoot);

    window.addEventListener('resize', () => this.onResize());
    this.onResize();
  }

  // ---------- câmera / zoom ----------

  private fitZoom(): number {
    const dpr = window.devicePixelRatio || 1;
    const fit = Math.min((window.innerWidth * dpr) / this.bounds.width, (window.innerHeight * dpr) / this.bounds.height);
    // Aceita cortar até ~20% da cena (a câmera segue o jogador) para não cair um nível inteiro de zoom.
    return Math.max(1, Math.min(MAX_ZOOM, Math.floor(fit + 0.4)));
  }

  private onResize(): void {
    const dpr = window.devicePixelRatio || 1;
    if (this.app.renderer.resolution !== dpr) {
      this.app.renderer.resolution = dpr; // ex.: janela movida para outro monitor
      this.app.resize();
    }
    if (!this.userZoomed) this.zoom = this.fitZoom();
  }

  zoomBy(steps: number): void {
    this.zoom = Math.max(1, Math.min(MAX_ZOOM, this.zoom + steps));
    this.userZoomed = true;
  }

  /** Escala em px CSS: zoom inteiro em px de dispositivo garante pixels nítidos. */
  private get cssScale(): number {
    return this.zoom / this.app.renderer.resolution;
  }

  private updateCamera(world: World, dt: number): void {
    const dpr = this.app.renderer.resolution;
    const k = this.cssScale;
    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const p = world.avatars.get(this.playerId);
    const ps = p ? gridToScreen(p.pos.x, p.pos.y) : { x: 0, y: 0 };
    const b = this.bounds;
    // Por eixo: se a cena cabe, centraliza; senão segue o jogador sem sair da cena.
    const axis = (size: number, view: number, start: number, focus: number) => {
      if (size * k <= view) return start + size / 2;
      const half = view / k / 2;
      return Math.max(start + half, Math.min(start + size - half, focus));
    };
    const tx = axis(b.width, vw, b.x, ps.x);
    const ty = axis(b.height, vh, b.y, ps.y - 24);
    if (!this.cam.init) {
      this.cam = { x: tx, y: ty, init: true };
    } else {
      const f = 1 - Math.exp(-dt * 8);
      this.cam.x += (tx - this.cam.x) * f;
      this.cam.y += (ty - this.cam.y) * f;
    }
    this.worldRoot.scale.set(k);
    // Arredonda para o pixel de dispositivo.
    this.worldRoot.position.set(
      Math.round((vw / 2 - this.cam.x * k) * dpr) / dpr,
      Math.round((vh / 2 - this.cam.y * k) * dpr) / dpr,
    );
    this.stats.zoom = this.zoom;
    this.stats.dpr = dpr;
  }

  pickTile(clientX: number, clientY: number): Vec2 {
    const rect = this.app.canvas.getBoundingClientRect();
    const k = this.cssScale;
    const wx = (clientX - rect.left - this.worldRoot.position.x) / k;
    const wy = (clientY - rect.top - this.worldRoot.position.y) / k;
    return screenToTile(wx, wy);
  }

  setHover(tile: Vec2 | null): void {
    this.hoverTile = tile;
  }

  /** Coordenadas de cliente -> pixels de mundo. */
  private clientToWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.app.canvas.getBoundingClientRect();
    const k = this.cssScale;
    return { x: (clientX - rect.left - this.worldRoot.position.x) / k, y: (clientY - rect.top - this.worldRoot.position.y) / k };
  }

  /** Pixels de mundo (grade + altura) -> coordenadas de cliente (para rótulos DOM). */
  toClient(gx: number, gy: number, z = 0): Vec2 {
    const rect = this.app.canvas.getBoundingClientRect();
    const p = gridToScreen(gx, gy);
    const k = this.cssScale;
    return { x: rect.left + this.worldRoot.position.x + p.x * k, y: rect.top + this.worldRoot.position.y + (p.y - z) * k };
  }

  /** Móvel sob o ponteiro (pixel opaco da arte), do mais à frente para o fundo; itens de parede por último. */
  pickFurniture(clientX: number, clientY: number): string | null {
    const w = this.clientToWorld(clientX, clientY);
    const order = this.lastOrder ? this.lastOrder.split('|') : [];
    for (let i = order.length - 1; i >= 0; i--) {
      const fr = this.frontViews.get(order[i]);
      if (fr) { if (fr.owner.hit(w.x, w.y, true)) return fr.owner.f.id; continue; } // frente: é o móvel
      const v = this.furnitureViews.get(order[i]);
      if (v?.hit(w.x, w.y)) return v.f.id;
      if (!v && this.avatarHit(order[i], w)) return null; // um avatar na frente cobre o móvel
    }
    for (const v of this.wallItemViews) if (v.hit(w.x, w.y)) return v.f.id;
    return null;
  }

  private avatarHit(id: string, w: Vec2): boolean {
    const v = this.avatarViews.get(id);
    if (!v) return false;
    const dx = w.x - v.main.x, dy = w.y - v.main.y;
    // sentado (P1.5b): sem pernas na vertical; o recorte vai da cabeça ao colo
    return Math.abs(dx) < 11 && dy > -56 && dy < (v.seated ? -13 : 2);
  }

  /** Realça um móvel (hover de objeto interativo); null apaga. */
  setHighlight(id: string | null): void {
    if (id === this.highlightId) return;
    const prev = this.highlightId && (this.furnitureViews.get(this.highlightId) ?? this.wallItemViews.find((v) => v.f.id === this.highlightId));
    if (prev) prev.setHighlight(false, 0);
    this.highlightId = id;
  }

  // ---------- quadro ----------

  render(world: World, dt: number): void {
    this.time += dt;
    const t0 = performance.now();

    for (const a of world.avatars.values()) {
      let v = this.avatarViews.get(a.id);
      if (!v) {
        v = new AvatarView(this.avatarArt, this.shadowTex);
        this.avatarViews.set(a.id, v);
        this.sorted.addChild(v.main);
        this.fxSorted.addChild(v.fx);
      }
      const lit = this.debug.lighting && this.debug.legibility;
      v.update(a, lit, lit ? this.lightAt(a) : 0xffffff);
    }
    // avatares que saíram do mundo (multiplayer: leave/snapshot) somem da cena
    if (this.avatarViews.size > world.avatars.size) {
      for (const [id, v] of this.avatarViews) {
        if (world.avatars.has(id)) continue;
        v.main.destroy({ children: true });
        v.fx.destroy({ children: true });
        this.avatarViews.delete(id);
      }
    }
    this.updateLabels(world);
    for (const v of this.objectViews.values()) v.animate(this.time);
    for (const v of this.wallItemViews) v.animate(this.time);
    if (this.highlightId) {
      const hv = this.furnitureViews.get(this.highlightId) ?? this.wallItemViews.find((v) => v.f.id === this.highlightId);
      hv?.setHighlight(true, this.time);
    }

    // Profundidade: só reatribui zIndex quando a ordem muda.
    const order = world.depthOrder();
    const key = order.join('|');
    if (key !== this.lastOrder) {
      this.lastOrder = key;
      for (const fr of this.frontViews.values()) fr.main.visible = fr.fx.visible = false;
      order.forEach((id, i) => {
        const v = this.objectViews.get(id) ?? this.avatarViews.get(id) ?? this.frontViews.get(id);
        if (!v) return;
        v.main.zIndex = i;
        v.fx.zIndex = i;
        if (v instanceof FrontView) v.main.visible = v.fx.visible = true;
      });
    }

    this.updateMarkers(world);
    this.updateDebug(world);
    this.updateCamera(world, dt);
    this.placeLabels(world);
    const t1 = performance.now();

    // Iluminação
    const lit = this.debug.lighting;
    this.lightSprite.visible = lit;
    if (lit) {
      for (const l of this.lights) {
        const flicker = l.flicker * (Math.sin(this.time * 13) * 0.5 + Math.sin(this.time * 31) * 0.5);
        const pulse = l.loungePulse && !this.reducedMotion.matches ? 0.12 * Math.sin(this.time * Math.PI / 6) : 0;
        l.sprite.alpha = l.base * (1 + flicker + pulse);
      }
      if (this.tvLight) this.tvLight.tint = [PAL.ciano, 0x8fb8e8, PAL.coral][Math.floor(this.time / 0.9) % 3];
      for (const l of this.lights) if (l.cycle) l.sprite.tint = l.cycle.colors[Math.floor(this.time / l.cycle.period) % l.cycle.colors.length];
      this.app.renderer.render({ container: this.lightScene, target: this.lightRT, clear: true });
    }
    this.app.renderer.render({ container: this.fxScene, target: this.fxRT, clear: true, clearColor: [0, 0, 0, 0] });
    const t2 = performance.now();

    this.app.renderer.render({ container: this.app.stage });
    const t3 = performance.now();

    const ema = (old: number, v: number) => old * 0.9 + v * 0.1;
    this.stats.syncMs = ema(this.stats.syncMs, t1 - t0);
    this.stats.lightMs = ema(this.stats.lightMs, t2 - t1);
    this.stats.drawMs = ema(this.stats.drawMs, t3 - t2);
  }

  /** Cria/remove rótulos conforme os nomes no mundo (sem nome ou fora do mundo → sem rótulo). */
  private updateLabels(world: World): void {
    const now = performance.now();
    const wants = (a: Avatar | undefined) => !!a && (!!a.name || (!!a.bubble && a.bubble.until > now));
    for (const a of world.avatars.values()) {
      if (!wants(a) || this.labels.has(a.id)) continue;
      const l = new NameLabel(a.id === this.playerId);
      this.labels.set(a.id, l);
      this.labelLayer.addChild(l.root);
      this.labelStats.created++;
    }
    for (const [id, l] of this.labels) {
      if (wants(world.avatars.get(id))) continue;
      l.root.destroy({ children: true });
      this.labels.delete(id);
      this.labelStats.destroyed++;
    }
  }

  /**
   * Depois da câmera: posição e contra-escala do zoom. O rótulo do avatar mais à frente fica no
   * lugar e por cima; um rótulo que colidiria com outro já colocado sobe (avatares no mesmo tile,
   * como na porta de entrada, continuam com os dois nomes legíveis). ≤ 25 rótulos: O(n²) barato.
   */
  private placeLabels(world: World): void {
    const k = this.cssScale;
    const now = performance.now();
    const items: Array<{ l: NameLabel; a: Avatar; x: number; y: number; z: number }> = [];
    for (const [id, l] of this.labels) {
      const a = world.avatars.get(id)!;
      const v = this.avatarViews.get(id);
      const p = v ? { x: v.main.x, y: v.main.y } : gridToScreen(a.pos.x, a.pos.y);
      items.push({ l, a, x: Math.round(p.x), y: Math.round(p.y), z: v ? v.main.zIndex : 0 });
    }
    items.sort((p, q) => q.z - p.z);
    const placed: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
    for (const it of items) {
      if (it.l.setBubble(it.a.bubble ?? null, now)) this.labelStats.bubbles++;
      if (it.l.update(it.a.name ?? '', it.x, it.y, k)) this.labelStats.retexts++;
      // retângulo em px de mundo (o bloco nickname + balão tem tamanho constante em px CSS)
      const hw = it.l.blockW / 2 / k, hh = (it.l.h + 2) / k;
      let lift = 0;
      for (let tries = 0; tries < items.length; tries++) {
        const y1 = it.y + LABEL_Y - lift, y0 = y1 - hh;
        const hit = placed.find((r) => it.x - hw < r.x1 && it.x + hw > r.x0 && y0 < r.y1 && y1 > r.y0);
        if (!hit) { placed.push({ x0: it.x - hw, x1: it.x + hw, y0, y1 }); break; }
        lift = it.y + LABEL_Y - hit.y0;
      }
      if (lift) it.l.update(it.a.name ?? '', it.x, it.y, k, lift);
      it.l.root.zIndex = it.z;
    }
  }

  /** Como cada avatar está desenhado (E2E/depuração, P1.5b): pés do quadro, coluna, sombra. */
  avatarDraws(): Array<{ id: string; x: number; y: number; cx: number; cy: number; headCy: number; column: string; seated: boolean; shadow: boolean; z: number }> {
    const rect = this.app.canvas.getBoundingClientRect();
    const k = this.cssScale;
    const cx = (x: number) => rect.left + this.worldRoot.position.x + x * k;
    const cy = (y: number) => rect.top + this.worldRoot.position.y + y * k;
    return [...this.avatarViews].map(([id, v]) => ({
      id, x: v.main.x, y: v.main.y, cx: cx(v.main.x), cy: cy(v.main.y),
      // topo da cabeça: linha 8 do quadro, 54 px acima do pivô dos pés (igual de pé e sentado)
      headCy: cy(v.main.y - (FOOT_Y - 8)),
      column: avatarCatalog.frame.columns[v.column] ?? String(v.column), seated: v.seated, shadow: v.main.children[0].visible, z: v.main.zIndex,
    }));
  }

  /** Frentes de móvel desenhadas agora, com o zIndex (E2E/depuração, P1.5b). */
  frontsShown(): Array<{ id: string; z: number }> {
    return [...this.frontViews].filter(([, f]) => f.main.visible).map(([id, f]) => ({ id, z: f.main.zIndex }));
  }

  /** Rótulos visíveis, em coordenadas de cliente (E2E/depuração). */
  nameLabels(): Array<{ id: string; text: string; x: number; y: number; visible: boolean; w: number; h: number }> {
    const rect = this.app.canvas.getBoundingClientRect();
    const k = this.cssScale;
    return [...this.labels].map(([id, l]) => ({
      id, text: l.label, visible: l.root.visible && !l.root.destroyed,
      x: rect.left + this.worldRoot.position.x + l.root.x * k, y: rect.top + this.worldRoot.position.y + l.root.y * k,
      w: l.root.width * k, h: l.root.height * k, // tamanho na tela (px CSS): constante em qualquer zoom
    }));
  }

  /** Balões visíveis agora, em coordenadas de cliente (E2E: o que está DESENHADO, não o que chegou). */
  chatBubbles(): Array<{ id: string; text: string; x: number; y: number }> {
    const rect = this.app.canvas.getBoundingClientRect();
    const k = this.cssScale;
    return [...this.labels].filter(([, l]) => l.bubbleText_ && !l.root.destroyed).map(([id, l]) => ({
      id, text: l.bubbleText_, x: rect.left + this.worldRoot.position.x + l.root.x * k, y: rect.top + this.worldRoot.position.y + l.root.y * k,
    }));
  }

  /** Cor ambiente atual do mapa de luz (noite padrão ou a variação mais clara em avaliação). */
  ambient = AMBIENT;
  private ambientFill: Graphics | null = null;

  setAmbient(color: number): void {
    this.ambient = color;
    if (this.ambientFill) this.ambientFill.tint = color;
  }

  /**
   * Luz no avatar (peito), calculada na CPU com a mesma curva das texturas
   * de luz, e elevada até um piso mínimo de legibilidade.
   */
  lightAt(a: Avatar): number {
    // sentado (P1.5b): o peito fica sobre o quadril, `height` acima do chão (mesma conta do desenho)
    const seat = a.state === 'sit' ? a.seat : undefined;
    const at = seat ? seat.hip ?? seat.at : a.pos;
    const p = gridToScreen(at.x, at.y);
    const px = p.x;
    const py = p.y - 24 - (seat ? (seat.height ?? 0) - (FOOT_Y - HIP_Y) : 0);
    const amb = this.ambient;
    let r = ((amb >> 16) & 255) / 255;
    let g = ((amb >> 8) & 255) / 255;
    let b = (amb & 255) / 255;
    for (const l of this.lights) {
      const dx = (px - l.sprite.x) / l.rx;
      const dy = (py - l.sprite.y) / l.ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 1) continue;
      const k = (1 - d) ** 1.6 * l.sprite.alpha;
      const t = l.sprite.tint as number;
      r += k * (((t >> 16) & 255) / 255);
      g += k * (((t >> 8) & 255) / 255);
      b += k * ((t & 255) / 255);
    }
    const F = LEGIBILITY_FLOOR;
    const ch = (v: number, f: number) => Math.round(Math.max(Math.min(1, v), f / 255) * 255);
    return (ch(r, (F >> 16) & 255) << 16) | (ch(g, (F >> 8) & 255) << 8) | ch(b, F & 255);
  }

  private placeOnTile(s: Sprite, tile: Vec2): void {
    const p = gridToScreen(tile.x, tile.y);
    s.position.set(p.x - 32, p.y);
  }

  private updateMarkers(world: World): void {
    const h = this.hoverTile;
    this.hover.visible = !!h && world.map.inBounds(h.x, h.y);
    if (h && this.hover.visible) this.placeOnTile(this.hover, h);
    const p = world.avatars.get(this.playerId);
    const dest = p?.path.at(-1);
    this.target.visible = !!dest;
    if (dest) {
      this.placeOnTile(this.target, dest);
      this.target.alpha = 0.6 + 0.4 * Math.sin(this.time * 6);
    }
  }

  private updateDebug(world: World): void {
    const g = this.debugLayer;
    g.clear();
    const diamond = (x: number, y: number, w: number, h: number) => {
      const a = gridToScreen(x, y);
      const b = gridToScreen(x + w, y);
      const c = gridToScreen(x + w, y + h);
      const d = gridToScreen(x, y + h);
      g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]);
    };
    if (this.debug.footprints) {
      for (const o of world.map.objects) {
        diamond(o.x, o.y, o.w, o.h);
        g.stroke({ color: o.blocking ? PAL.coral : PAL.ciano, width: 1, alpha: 0.9 });
      }
      for (const a of world.avatars.values()) {
        diamond(a.pos.x - AVATAR_RADIUS, a.pos.y - AVATAR_RADIUS, AVATAR_RADIUS * 2, AVATAR_RADIUS * 2);
        g.stroke({ color: PAL.verdeLima, width: 1 });
      }
    }
    if (this.debug.paths) {
      for (const a of world.avatars.values()) {
        let prev = gridToScreen(a.pos.x, a.pos.y);
        for (const t of a.path) {
          const c = gridToScreen(t.x + 0.5, t.y + 0.5);
          g.moveTo(prev.x, prev.y).lineTo(c.x, c.y);
          prev = c;
        }
        g.stroke({ color: PAL.ambar, width: 1, alpha: 0.8 });
      }
    }
  }
}
