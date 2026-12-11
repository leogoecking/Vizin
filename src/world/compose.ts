// Composição da cena estática de uma sala (P0.4), em RGBA puro (sem DOM nem PixiJS):
// pisos + itens de chão num buffer, paredes (painéis, capas, pontas) noutro, e o
// emissivo das paredes (vidro das janelas, cidade do terraço) num terceiro.
// Também posiciona os sprites de móveis. O renderizador e as pranchas offline usam
// estas mesmas funções: o que a evidência mostra é o que o jogo desenha.
import { gridToScreen, TILE_H, TILE_W } from '../core/iso';
import type { PlacedFurniture, ResolvedLight, RoomScene } from './room';
import { mirrorAnchor } from './room';
import type { WallPanelDef, WallSide } from './types';

export interface RGBAImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}
export type ImageSource = (sprite: string) => RGBAImage | undefined;

export class Layer implements RGBAImage {
  readonly rgba: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number, readonly x: number, readonly y: number) {
    this.rgba = new Uint8ClampedArray(width * height * 4);
  }

  /** Copia (com alfa "over") a região [sx, sx+sw) de `img` para a posição de mundo (wx, wy). */
  draw(img: RGBAImage, wx: number, wy: number, sx = 0, sw = img.width, mirror = false): void {
    const ox = Math.round(wx - this.x), oy = Math.round(wy - this.y);
    for (let y = 0; y < img.height; y++) {
      const dy = oy + y;
      if (dy < 0 || dy >= this.height) continue;
      for (let x = 0; x < sw; x++) {
        const dx = ox + x;
        if (dx < 0 || dx >= this.width) continue;
        const s = (y * img.width + sx + (mirror ? sw - 1 - x : x)) * 4;
        const a = img.rgba[s + 3];
        if (!a) continue;
        const d = (dy * this.width + dx) * 4;
        if (a === 255) { this.rgba.set(img.rgba.subarray(s, s + 4), d); continue; }
        const sa = a / 255, da = this.rgba[d + 3] / 255, oa = sa + da * (1 - sa);
        for (let k = 0; k < 3; k++) this.rgba[d + k] = Math.round((img.rgba[s + k] * sa + this.rgba[d + k] * da * (1 - sa)) / oa);
        this.rgba[d + 3] = Math.round(oa * 255);
      }
    }
  }

  /** Polígono sólido em coordenadas de mundo (capas e pontas das paredes). */
  poly(pts: Array<[number, number]>, color: number): void {
    const xs = pts.map((p) => p[0] - this.x), ys = pts.map((p) => p[1] - this.y);
    const [r, g, b] = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(this.height, Math.ceil(Math.max(...ys))); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(this.width, Math.ceil(Math.max(...xs))); x++) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const yi = ys[i], yj = ys[j];
          if ((yi > y + 0.5) !== (yj > y + 0.5) && x + 0.5 < ((xs[j] - xs[i]) * (y + 0.5 - yi)) / (yj - yi) + xs[i]) inside = !inside;
        }
        if (!inside) continue;
        const d = (y * this.width + x) * 4;
        this.rgba[d] = r; this.rgba[d + 1] = g; this.rgba[d + 2] = b; this.rgba[d + 3] = 255;
      }
    }
  }
}

const hexNum = (h: string) => parseInt(h.slice(1), 16);
const darken = (c: number, f: number) => {
  const ch = (s: number) => Math.round(((c >> s) & 255) * (1 - f));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
/** Variante determinística por tile (sem padrão visível de repetição curta). */
export const variantOf = (x: number, y: number, n: number) => (((x * 7 + y * 13 + x * y * 3) % n) + n) % n;

/** Retângulo da cena em pixels de mundo (paredes + piso + folga da vista do terraço). */
export function sceneBounds(scene: RoomScene) {
  const { w: W, h: H } = scene.def.size;
  const wallH = scene.catalog.wall.height;
  const t = scene.catalog.wall.thickness;
  const top = wallH + t + 40;
  const x0 = -H * (TILE_W / 2) - t - 4;
  const x1 = W * (TILE_W / 2) + t + 4;
  const y0 = -top;
  const y1 = (W + H) * (TILE_H / 2) + 4;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export interface StaticScene {
  bounds: { x: number; y: number; width: number; height: number };
  floor: Layer;
  walls: Layer;
  wallsEmissive: Layer;
  /** Luzes projetadas pelas janelas, porta e terraço. */
  panelLights: ResolvedLight[];
  missing: string[];
}

/** Compõe pisos, itens de chão e paredes. Sprites ausentes são listados (e pulados). */
export function composeStatic(scene: RoomScene, img: ImageSource): StaticScene {
  const b = sceneBounds(scene);
  const floor = new Layer(b.width, b.height, b.x, b.y);
  const walls = new Layer(b.width, b.height, b.x, b.y);
  const wallsEmissive = new Layer(b.width, b.height, b.x, b.y);
  const missing: string[] = [];
  const get = (s: string) => {
    const i = img(s);
    if (!i) missing.push(s);
    return i;
  };
  const { w: W, h: H } = scene.def.size;
  const c = scene.catalog;

  // piso
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const m = c.floors.find((f) => f.id === scene.floor[y * W + x])!;
    const sheet = get(m.sprite);
    if (!sheet) continue;
    const tw = sheet.width / m.variants;
    const p = gridToScreen(x, y);
    floor.draw(sheet, p.x - TILE_W / 2, p.y, variantOf(x, y, m.variants) * tw, tw);
  }
  // itens de chão (tapetes, capacho)
  for (const f of scene.furniture.filter((o) => o.def.layer === 'floor')) {
    const s = spritePlacement(f, img);
    if (!s) { missing.push(f.rot.sprite); continue; }
    floor.draw(s.image, s.x, s.y, 0, s.frameWidth, s.mirror);
  }

  // paredes
  const panels: Record<WallSide, Array<WallPanelDef | undefined>> = { N: new Array(W), W: new Array(H) };
  for (const p of scene.wallPanels) panels[p.side][p.index] = c.walls.find((d) => d.id === p.panel);
  const panelLights: ResolvedLight[] = [];
  for (const side of ['W', 'N'] as WallSide[]) {
    panels[side].forEach((def, i) => {
      if (!def) return;
      const foot = side === 'N' ? gridToScreen(i, 0) : gridToScreen(0, i);
      const [ax, ay] = def.anchor[side];
      const v = variantOf(side === 'N' ? i : 0, side === 'W' ? i : 0, def.variants);
      const base = get(def.sprite[side]);
      if (base) {
        const pw = base.width / def.variants;
        walls.draw(base, foot.x - ax, foot.y - ay, v * pw, pw);
      }
      if (def.emissive) {
        const em = get(`${def.sprite[side]}.emissive`);
        if (em) {
          const pw = em.width / def.variants;
          wallsEmissive.draw(em, foot.x - ax, foot.y - ay, v * pw, pw);
        }
      }
      if (def.light) {
        panelLights.push({
          id: `parede-${side}${i}`, x: side === 'N' ? i + 0.5 : 0.45, y: side === 'N' ? 0.45 : i + 0.5, z: def.low ? 30 : 56,
          radius: 'mid', color: hexNum(def.light.color), intensity: def.light.intensity, flicker: 0,
        });
      }
    });
  }
  // pontas (espessura visível) onde a parede termina ou baixa, e o canto do fundo
  const T = c.wall.thickness;
  const endFace = (side: WallSide, i: number, z0: number, z1: number, cap: number) => {
    const f = side === 'N' ? gridToScreen(i, 0) : gridToScreen(0, i);
    const d: [number, number] = side === 'N' ? [T, -T / 2] : [-T, -T / 2]; // recuo da espessura
    const face = darken(cap, 0.3);
    walls.poly([[f.x, f.y - z0], [f.x + d[0], f.y + d[1] - z0], [f.x + d[0], f.y + d[1] - z1], [f.x, f.y - z1]], face);
    walls.poly([[f.x, f.y - z1], [f.x + d[0], f.y + d[1] - z1], [f.x + d[0] + (side === 'N' ? -0.01 : 0.01), f.y + d[1] - z1 - 1], [f.x, f.y - z1 - 1]], cap);
  };
  for (const side of ['N', 'W'] as WallSide[]) {
    const list = panels[side];
    list.forEach((cur, i) => {
      if (!cur) return;
      const next = list[i + 1];
      const nh = next?.height ?? 0;
      if (nh < cur.height) endFace(side, i + 1, nh, cur.height, hexNum(cur.cap));
    });
  }
  const n0 = panels.N[0], w0 = panels.W[0];
  if (n0 && w0) {
    const z = Math.min(n0.height, w0.height);
    walls.poly([[0, -z], [-T, -z - T / 2], [0, -z - T], [T, -z - T / 2]], hexNum(n0.cap));
  }
  return { bounds: b, floor, walls, wallsEmissive, panelLights, missing };
}

export interface SpritePlacement {
  image: RGBAImage;
  emissive?: RGBAImage;
  /** P1.5b: frente do móvel para quem senta (mesmo tamanho e posição da imagem). */
  front?: RGBAImage;
  /** Canto superior esquerdo do quadro, em pixels de mundo. */
  x: number;
  y: number;
  frameWidth: number;
  frames: number;
  emissiveFrames: number;
  mirror: boolean;
}

/** Posição de mundo de um móvel: âncora (canto superior do footprint) sobre a grade. */
export function spritePlacement(f: PlacedFurniture, img: ImageSource): SpritePlacement | null {
  const image = img(f.rot.sprite);
  if (!image || !f.rot.anchor) return null;
  const frames = f.def.frames ?? 1;
  const frameWidth = image.width / frames;
  const [ax, ay] = f.rot.mirror ? mirrorAnchor(f.rot.anchor, frameWidth) : f.rot.anchor;
  const p = gridToScreen(f.x, f.y);
  const emissive = f.def.emissiveFrames ? img(`${f.rot.sprite}.emissive`) : undefined;
  const front = f.rot.front ? img(`${f.rot.sprite}.front`) : undefined;
  return { image, emissive, ...(front ? { front } : {}), x: p.x - ax, y: p.y - ay, frameWidth, frames, emissiveFrames: f.def.emissiveFrames ?? 0, mirror: f.rot.mirror };
}
