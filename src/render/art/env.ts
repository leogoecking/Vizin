// Arte provisória do cenário, gerada por código (original, sem assets externos).
import { TILE_W, TILE_H } from '../../core/iso';
import { PixelCanvas, shade } from './pixel';
import { PAL } from './palette';

const HW = TILE_W / 2;
const HH = TILE_H / 2;
const OUTLINE = 0x161b26;

function hash(n: number): number {
  n = (n ^ 61) ^ (n >>> 16);
  n = (n + (n << 3)) | 0;
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967295;
}

/** Contorno escuro de 1px ao redor da silhueta (legibilidade sobre fundo escuro). */
export function outline(pc: PixelCanvas, color = OUTLINE): void {
  const solid = new Uint8Array(pc.width * pc.height);
  for (let i = 0; i < solid.length; i++) solid[i] = pc.data[i * 4 + 3] > 0 ? 1 : 0;
  for (let y = 0; y < pc.height; y++) {
    for (let x = 0; x < pc.width; x++) {
      if (solid[y * pc.width + x]) continue;
      const n =
        (x > 0 && solid[y * pc.width + x - 1]) ||
        (x < pc.width - 1 && solid[y * pc.width + x + 1]) ||
        (y > 0 && solid[(y - 1) * pc.width + x]) ||
        (y < pc.height - 1 && solid[(y + 1) * pc.width + x]);
      if (n) pc.set(x, y, color);
    }
  }
}

// ---------- tiles ----------

export function floorTile(variant: number): PixelCanvas {
  const pc = new PixelCanvas(TILE_W, TILE_H);
  const P = (gx: number, gy: number): [number, number] => [HW + (gx - gy) * HW, (gx + gy) * HH];
  const base = shade(PAL.madeira, 0.18 + variant * 0.03);
  pc.poly([P(0, 0), P(1, 0), P(1, 1), P(0, 1)], base);
  const seam = shade(PAL.madeira, -0.25);
  // tábuas paralelas ao eixo x
  for (const v of [0.25, 0.5, 0.75]) {
    for (let i = 0; i < 64; i++) {
      const [x, y] = P(i / 64, v);
      pc.set(x, y, seam);
    }
  }
  // emendas das tábuas
  for (let k = 0; k < 4; k++) {
    const u = 0.15 + hash(variant * 31 + k * 7) * 0.7;
    for (let i = 0; i < 16; i++) {
      const [x, y] = P(u, k * 0.25 + i / 64);
      pc.set(x, y, seam);
    }
  }
  // brilho sutil no topo de cada tábua
  for (const v of [0.02, 0.27, 0.52, 0.77]) {
    for (let i = 4; i < 60; i += 3) {
      const [x, y] = P(i / 64, v);
      pc.set(x, y, shade(base, 0.12));
    }
  }
  return pc;
}

/** Contorno de losango (para hover e destino). Branco: recebe tint. */
export function tileOutline(): PixelCanvas {
  const pc = new PixelCanvas(TILE_W, TILE_H);
  for (let x = 0; x < HW; x++) {
    const y = Math.floor(x / 2);
    pc.set(HW - 1 - x, y, 0xffffff);
    pc.set(HW + x, y, 0xffffff);
    pc.set(HW - 1 - x, TILE_H - 1 - y, 0xffffff);
    pc.set(HW + x, TILE_H - 1 - y, 0xffffff);
  }
  return pc;
}

export function tileFill(): PixelCanvas {
  const pc = new PixelCanvas(TILE_W, TILE_H);
  pc.poly([[HW, 0], [TILE_W, HH], [HW, TILE_H], [0, HH]], 0xffffff);
  return pc;
}

// ---------- objetos ----------

export interface ObjectArt {
  base: PixelCanvas;
  /** Pixels que emitem luz (não escurecem). Pode ter vários quadros. */
  emissive: PixelCanvas[];
  /** Deslocamento do canto superior do footprint dentro da imagem. */
  ox: number;
  oy: number;
}

class IsoPainter {
  readonly base: PixelCanvas;
  readonly ox: number;
  readonly oy: number;
  constructor(readonly w: number, readonly h: number, readonly height: number) {
    this.ox = h * HW + 1;
    this.oy = height + 1;
    this.base = new PixelCanvas((w + h) * HW + 2, (w + h) * HH + height + 2);
  }
  P(gx: number, gy: number, z = 0): [number, number] {
    return [this.ox + (gx - gy) * HW, this.oy + (gx + gy) * HH - z];
  }
  /** Caixa: topo + face +y (esquerda) + face +x (direita). */
  box(x: number, y: number, w: number, h: number, z: number, ht: number, c: number, pc = this.base): void {
    const P = this.P.bind(this);
    pc.poly([P(x, y + h, z + ht), P(x + w, y + h, z + ht), P(x + w, y + h, z), P(x, y + h, z)], c);
    pc.poly([P(x + w, y, z + ht), P(x + w, y + h, z + ht), P(x + w, y + h, z), P(x + w, y, z)], shade(c, -0.28));
    pc.poly([P(x, y, z + ht), P(x + w, y, z + ht), P(x + w, y + h, z + ht), P(x, y + h, z + ht)], shade(c, 0.18));
  }
  /** Desenha na face +y de uma caixa (plano y = const), em coordenadas (u ao longo de x, z). */
  faceY(y: number, x0: number, x1: number, z0: number, z1: number, fn: (u: number, z: number) => number | null, pc = this.base): void {
    const cols = Math.round((x1 - x0) * HW);
    for (let c = 0; c < cols; c++) {
      for (let z = z0; z < z1; z++) {
        const col = fn(c, z - z0);
        if (col === null) continue;
        const [sx, sy] = this.P(x0 + (c + 0.5) / HW, y, z);
        pc.set(sx, sy, col);
      }
    }
  }
  /** Idem na face +x (plano x = const), u ao longo de y. */
  faceX(x: number, y0: number, y1: number, z0: number, z1: number, fn: (u: number, z: number) => number | null, pc = this.base): void {
    const cols = Math.round((y1 - y0) * HW);
    for (let c = 0; c < cols; c++) {
      for (let z = z0; z < z1; z++) {
        const col = fn(c, z - z0);
        if (col === null) continue;
        const [sx, sy] = this.P(x, y0 + (c + 0.5) / HW, z);
        pc.set(sx, sy, col);
      }
    }
  }
  emissiveCanvas(): PixelCanvas {
    return new PixelCanvas(this.base.width, this.base.height);
  }
  done(emissive: PixelCanvas[] = [], withOutline = true): ObjectArt {
    if (withOutline) outline(this.base);
    return { base: this.base, emissive, ox: this.ox, oy: this.oy };
  }
}

export function objectArt(kind: string, w: number, h: number): ObjectArt {
  switch (kind) {
    case 'sofa': {
      const p = new IsoPainter(w, h, 30);
      const c = shade(PAL.coral, -0.2);
      p.box(0, 0.05, w, 0.9, 0, 12, c);
      p.box(0.08, 0.1, w - 0.16, 0.55, 12, 3, shade(c, 0.1)); // assento
      p.box(0, 0.05, 0.28, 0.9, 12, 8, c); // braço
      p.box(w - 0.28, 0.05, 0.28, 0.9, 12, 8, c);
      p.box(0, 0.65, w, 0.3, 12, 16, shade(c, -0.05)); // encosto (lado do observador)
      return p.done();
    }
    case 'coffee-table': {
      const p = new IsoPainter(w, h, 14);
      const wood = shade(PAL.madeira, 0.2);
      for (const [lx, ly] of [[0.15, 0.15], [w - 0.25, 0.15], [0.15, h - 0.25], [w - 0.25, h - 0.25]]) p.box(lx, ly, 0.1, 0.1, 0, 8, wood);
      p.box(0.05, 0.05, w - 0.1, h - 0.1, 8, 3, wood);
      p.box(0.5, 0.35, 0.18, 0.18, 11, 5, PAL.creme); // caneca
      p.box(1.1, 0.3, 0.5, 0.35, 11, 1, PAL.ciano); // livro
      return p.done();
    }
    case 'tv-stand': {
      const p = new IsoPainter(w, h, 46);
      p.box(0.1, 0.1, w - 0.2, 0.6, 0, 12, shade(PAL.grafite, 0.15));
      p.box(1.3, 0.3, 0.4, 0.15, 12, 3, PAL.grafite);
      p.box(0.25, 0.32, w - 0.5, 0.1, 15, 28, 0x0d1118); // TV
      const frames = [0, 1, 2].map((f) => {
        const e = p.emissiveCanvas();
        const cols = [PAL.ciano, 0x8fb8e8, PAL.coral];
        p.faceY(0.42, 0.33, w - 0.33, 17, 41, (u, z) => {
          const band = Math.floor((u + f * 6) / 6) % 3;
          const k = (u + z + f) % 7 === 0 ? 0.35 : 0;
          return shade(cols[band], -0.25 + k + (z > 18 ? 0.1 : 0));
        }, e);
        return e;
      });
      return p.done(frames);
    }
    case 'bookshelf': {
      const p = new IsoPainter(w, h, 50);
      const wood = shade(PAL.madeira, 0.1);
      p.box(0, 0, 0.55, h, 0, 48, wood);
      const books = [PAL.coral, PAL.ciano, PAL.creme, PAL.verdeLima, PAL.ambar, 0x8b6fb0];
      p.faceX(0.55, 0.06, h - 0.06, 2, 46, (u, z) => {
        const row = Math.floor(z / 11);
        const zr = z % 11;
        if (zr < 2) return shade(wood, -0.35); // prateleira
        const slot = Math.floor(u / 3);
        const r = hash(slot * 13 + row * 101);
        const bookH = 5 + Math.floor(r * 4);
        if (r < 0.12 || zr - 2 >= bookH) return shade(wood, -0.55); // fundo
        return shade(books[Math.floor(r * 97) % books.length], u % 3 === 2 ? -0.35 : -0.1);
      });
      return p.done();
    }
    case 'desk': {
      const p = new IsoPainter(w, h, 40);
      const wood = shade(PAL.madeira, 0.25);
      p.box(0.1, 0.1, 0.12, 0.7, 0, 14, PAL.grafite);
      p.box(w - 0.22, 0.1, 0.12, 0.7, 0, 14, PAL.grafite);
      p.box(0.05, 0.05, w - 0.1, 0.8, 14, 3, wood);
      p.box(0.9, 0.2, 0.15, 0.1, 17, 4, PAL.grafite); // pé do monitor
      p.box(0.55, 0.15, 0.85, 0.08, 20, 16, 0x0d1118); // monitor
      p.box(0.6, 0.5, 0.7, 0.15, 17, 1, shade(PAL.grafite, 0.3)); // teclado
      p.box(1.45, 0.5, 0.12, 0.12, 17, 1, shade(PAL.grafite, 0.3)); // mouse
      const e = p.emissiveCanvas();
      p.faceY(0.23, 0.6, 1.35, 22, 35, (u, z) => (z > 9 ? 0x3d6f80 : (u + z) % 5 === 0 ? PAL.creme : shade(PAL.ciano, -0.2 + (z % 3 === 0 ? 0.15 : 0))), e);
      return p.done([e]);
    }
    case 'counter': {
      const p = new IsoPainter(w, h, 32);
      p.box(0.05, 0.05, 0.85, h - 0.1, 0, 18, shade(PAL.madeira, 0.05));
      p.box(0, 0, 0.95, h, 18, 2, PAL.creme);
      p.box(0.2, 0.4, 0.4, 0.4, 20, 9, PAL.grafite); // cafeteira
      p.box(0.3, 1.6, 0.25, 0.25, 20, 5, PAL.coral); // copo
      p.box(0.25, 2.6, 0.5, 0.5, 20, 4, PAL.verdeFloresta); // vaso baixo
      p.box(0.35, 2.7, 0.3, 0.3, 24, 4, shade(PAL.verdeLima, -0.3));
      return p.done();
    }
    case 'floor-lamp': {
      const p = new IsoPainter(w, h, 58);
      p.box(0.3, 0.3, 0.4, 0.4, 0, 2, PAL.grafite);
      p.box(0.46, 0.46, 0.08, 0.08, 2, 40, PAL.grafite);
      p.box(0.22, 0.22, 0.56, 0.56, 40, 14, PAL.creme); // cúpula
      const e = p.emissiveCanvas();
      p.box(0.22, 0.22, 0.56, 0.56, 40, 14, shade(PAL.ambar, 0.35), e);
      p.box(0.22, 0.22, 0.56, 0.56, 40, 3, shade(PAL.ambar, 0.6), e);
      return p.done([e]);
    }
    case 'plant': {
      const p = new IsoPainter(w, h, 40);
      p.box(0.3, 0.3, 0.4, 0.4, 0, 11, shade(PAL.coral, -0.35));
      const [cx, cy] = p.P(0.5, 0.5, 11);
      const leaves = [[0, -12, 8, 6], [-6, -6, 6, 5], [6, -7, 6, 5], [-3, -19, 5, 5], [4, -17, 5, 5], [0, -24, 4, 4]];
      for (const [dx, dy, rx, ry] of leaves) p.base.ellipse(cx + dx, cy + dy, rx, ry, shade(PAL.verdeFloresta, 0.25));
      for (const [dx, dy, rx, ry] of leaves) p.base.ellipse(cx + dx - 1, cy + dy - 1, rx - 2, ry - 2, shade(PAL.verdeFloresta, 0.45));
      for (const [dx, dy] of leaves) p.base.set(cx + dx - 2, cy + dy - 2, PAL.verdeLima);
      return p.done();
    }
    case 'beanbag': {
      const p = new IsoPainter(w, h, 22);
      const [cx, cy] = p.P(0.5, 0.5, 0);
      p.base.ellipse(cx, cy - 7, 17, 10, shade(PAL.azulPetroleo, 0.35));
      p.base.ellipse(cx - 2, cy - 11, 12, 7, shade(PAL.azulPetroleo, 0.5));
      p.base.ellipse(cx - 4, cy - 13, 5, 3, shade(PAL.ciano, -0.2));
      return p.done();
    }
    case 'rug': {
      const p = new IsoPainter(w, h, 0);
      const P = p.P.bind(p);
      p.base.poly([P(0, 0), P(w, 0), P(w, h), P(0, h)], PAL.creme);
      p.base.poly([P(0.12, 0.12), P(w - 0.12, 0.12), P(w - 0.12, h - 0.12), P(0.12, h - 0.12)], shade(PAL.coral, -0.3));
      p.base.poly([P(0.5, 0.5), P(w - 0.5, 0.5), P(w - 0.5, h - 0.5), P(0.5, h - 0.5)], shade(PAL.coral, -0.1));
      const [mx, my] = P(w / 2, h / 2);
      p.base.poly([[mx, my - 12], [mx + 24, my], [mx, my + 12], [mx - 24, my]], PAL.creme);
      return p.done([], false);
    }
    default: {
      const p = new IsoPainter(w, h, 20);
      p.box(0, 0, w, h, 0, 20, 0xff00ff);
      return p.done();
    }
  }
}

// ---------- paredes com janelas ----------

export const WALL_HEIGHT = 104;

export interface WallArt {
  base: PixelCanvas;
  emissive: PixelCanvas;
  /** Posição da imagem em pixels de mundo. */
  x: number;
  y: number;
  /** Retângulos das janelas (pixels de mundo, aproximados) para posicionar luzes. */
  windows: Array<{ x: number; y: number }>;
}

/** Conteúdo visto pela janela: céu, prédios e janelas acesas. */
function cityView(seed: number) {
  return (u: number, z: number, height: number): number => {
    const block = Math.floor((u + seed * 7) / 9);
    const bh = 10 + Math.floor(hash(block * 17 + seed) * (height - 18));
    if (z < bh) {
      const lit = (u % 3 === 1) && (z % 4 === 2) && hash(block * 991 + u * 7 + z * 13) > 0.62;
      if (lit) return [PAL.ambar, PAL.creme, PAL.ciano][Math.floor(hash(u * 3 + z) * 3)];
      return shade(PAL.grafite, block % 2 ? -0.15 : 0.05);
    }
    if (hash(u * 131 + z * 71 + seed) > 0.985) return PAL.creme; // estrela
    const t = (z - bh) / Math.max(1, height - bh);
    const dither = (u + z) % 2 === 0 ? 0.03 : 0;
    return t < 0.35 ? shade(PAL.azulPetroleo, -0.1 + dither) : shade(PAL.azulNoite, 0.08 + dither);
  };
}

export function wallsArt(roomW: number, roomH: number): WallArt {
  const T = 6; // espessura visível no topo
  const left = roomH * HW;
  const x0 = -left - T - 2;
  const y0 = -WALL_HEIGHT - T - 2;
  const width = (roomW + roomH) * HW + 2 * T + 4;
  const height = WALL_HEIGHT + (roomW + roomH) * HH + T + 8;
  const base = new PixelCanvas(width, height);
  const emissive = new PixelCanvas(width, height);
  const P = (gx: number, gy: number, z: number): [number, number] => [-x0 + (gx - gy) * HW, -y0 + (gx + gy) * HH - z];

  const wallR = shade(PAL.azulPetroleo, 0.22); // parede ao longo de x (plano y=0)
  const wallL = shade(PAL.azulPetroleo, 0.32); // parede ao longo de y (plano x=0)
  const t = T / HW;
  // faces
  base.poly([P(0, 0, 0), P(roomW, 0, 0), P(roomW, 0, WALL_HEIGHT), P(0, 0, WALL_HEIGHT)], wallR);
  base.poly([P(0, 0, 0), P(0, roomH, 0), P(0, roomH, WALL_HEIGHT), P(0, 0, WALL_HEIGHT)], wallL);
  // topo (espessura)
  base.poly([P(-t, -t, WALL_HEIGHT), P(roomW, -t, WALL_HEIGHT), P(roomW, 0, WALL_HEIGHT), P(0, 0, WALL_HEIGHT)], shade(PAL.creme, -0.2));
  base.poly([P(-t, -t, WALL_HEIGHT), P(0, 0, WALL_HEIGHT), P(0, roomH, WALL_HEIGHT), P(-t, roomH, WALL_HEIGHT)], shade(PAL.creme, -0.1));

  const onWallR = (gx0: number, gx1: number, z0: number, z1: number, fn: (u: number, z: number) => number | null, pc: PixelCanvas) => {
    for (let c = 0; c < Math.round((gx1 - gx0) * HW); c++) {
      for (let z = z0; z < z1; z++) {
        const col = fn(c, z - z0);
        if (col !== null) pc.set(...P(gx0 + (c + 0.5) / HW, 0, z), col);
      }
    }
  };
  const onWallL = (gy0: number, gy1: number, z0: number, z1: number, fn: (u: number, z: number) => number | null, pc: PixelCanvas) => {
    for (let c = 0; c < Math.round((gy1 - gy0) * HW); c++) {
      for (let z = z0; z < z1; z++) {
        const col = fn(c, z - z0);
        if (col !== null) pc.set(...P(0, gy0 + (c + 0.5) / HW, z), col);
      }
    }
  };

  // rodapé e faixa decorativa
  onWallR(0, roomW, 0, 6, () => shade(PAL.madeira, 0.1), base);
  onWallL(0, roomH, 0, 6, () => shade(PAL.madeira, 0.15), base);
  onWallR(0, roomW, 6, 7, () => shade(PAL.madeira, -0.2), base);
  onWallL(0, roomH, 6, 7, () => shade(PAL.madeira, -0.15), base);

  const windows: Array<{ x: number; y: number }> = [];
  const frame = shade(PAL.creme, -0.15);
  const addWindow = (onWall: typeof onWallR, a0: number, a1: number, seed: number, isR: boolean) => {
    const z0 = 34;
    const z1 = 92;
    const view = cityView(seed);
    const cols = Math.round((a1 - a0) * HW);
    onWall(a0, a1, z0 - 3, z1 + 3, (u, z) => (u < 3 || u >= cols - 3 || z < 3 || z >= z1 - z0 + 3 ? frame : null), base);
    // vidro: emissivo (o lado de fora não é afetado pela escuridão interna)
    onWall(a0 + 3 / HW, a1 - 3 / HW, z0, z1, (u, z) => {
      if (u === Math.floor((cols - 6) / 2)) return frame; // montante central
      return view(u, z, z1 - z0);
    }, emissive);
    onWall(a0 + 3 / HW, a1 - 3 / HW, z0, z1, () => 0x000000, base);
    // parapeito
    onWall(a0 - 2 / HW, a1 + 2 / HW, z0 - 5, z0 - 2, () => shade(PAL.creme, -0.3), base);
    const mid = (a0 + a1) / 2;
    const [sx, sy] = isR ? P(mid, 0, 60) : P(0, mid, 60);
    windows.push({ x: sx + x0, y: sy + y0 });
  };
  addWindow(onWallR, 5.2, 7.8, 3, true);
  addWindow(onWallL, 5.6, 8.6, 11, false);
  // quadro decorativo na parede direita
  onWallR(1.2, 2.4, 50, 80, (u, z) => (u < 2 || u > 35 || z < 2 || z > 27 ? PAL.grafite : (u + z) % 9 < 4 ? PAL.coral : PAL.ambar), base);

  // contorno inferior das paredes junto ao chão (separa parede de piso)
  return { base, emissive, x: x0, y: y0, windows };
}

// ---------- luz ----------

/**
 * Textura de luz radial em faixas quantizadas com dither ordenado:
 * mantém a linguagem de pixel art em vez de um degradê suave.
 * Elipse 2:1 para acompanhar o chão isométrico.
 */
export function lightTexture(rx: number, ry: number, bands = 6): PixelCanvas {
  const pc = new PixelCanvas(rx * 2, ry * 2);
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let y = 0; y < ry * 2; y++) {
    for (let x = 0; x < rx * 2; x++) {
      const dx = (x + 0.5 - rx) / rx;
      const dy = (y + 0.5 - ry) / ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 1) continue;
      const v = (1 - d) ** 1.6 * bands;
      const threshold = bayer[(y % 4) * 4 + (x % 4)] / 16;
      const level = Math.min(bands, Math.floor(v) + (v % 1 > threshold ? 1 : 0)) / bands;
      if (level <= 0) continue;
      const g = Math.round(level * 255);
      pc.set(x, y, (g << 16) | (g << 8) | g);
    }
  }
  return pc;
}
