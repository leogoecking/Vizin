// Kit de autoria da arte de cenário (P0.4). Só ferramenta: o jogo lê as PNGs geradas.
// Volumes isométricos com rampas de material (luz quente pela esquerda, sombras frias),
// texturas definidas no espaço da grade, carimbos desenhados pixel a pixel e fonte de
// pixel para letreiros. Tudo em pixel inteiro, sem antialiasing.
import { PixelCanvas } from '../../../src/render/art/pixel';

export const TW = 64;
export const TH = 32;
export const HW = 32;
export const HH = 16;
export const OUTLINE = 0x161b26;
export const WALL_H = 104;
export const WALL_T = 6;

// ---------------------------------------------------------------- rampas de material
// [brilho, luz, base, sombra, profunda]: luz puxa para o quente, sombra para o violeta.
export type Ramp = [number, number, number, number, number];
export const R = {
  woodWarm: [0xd29a66, 0xb07a4c, 0x8c5c3a, 0x67402c, 0x45291f],
  woodDark: [0x8f6a52, 0x6e503f, 0x594237, 0x40302c, 0x2a1f22],
  woodPale: [0xead0a6, 0xd2b287, 0xb59069, 0x8c6b52, 0x5f4740],
  coral: [0xffc0ac, 0xf29c8a, 0xe07c74, 0xb35d67, 0x7c4057],
  teal: [0x5f98a1, 0x427b86, 0x2e5f6b, 0x214653, 0x16303d],
  mustard: [0xffd98a, 0xf0b955, 0xcf923a, 0x9c6a34, 0x664330],
  green: [0xc8f5a6, 0x8fd078, 0x56a35a, 0x2f7347, 0x1a4733],
  leaf: [0x9fd88a, 0x5fae5f, 0x35834a, 0x1f5a3c, 0x123a2c],
  cream: [0xfffaf0, 0xf4e9d7, 0xd8c9b6, 0xb0a092, 0x7f7170],
  graphite: [0x6b7484, 0x4a5262, 0x353c4a, 0x252b35, 0x181c25],
  steel: [0xc7cfd8, 0x9aa5b2, 0x737f8f, 0x535d6e, 0x363e4d],
  brick: [0xd08066, 0xb4624b, 0x94493a, 0x6e3530, 0x4a2427],
  concrete: [0x9ea4ab, 0x858b94, 0x6d727d, 0x555a66, 0x3e424d],
  terracotta: [0xeaa77a, 0xcc8156, 0xa8613f, 0x7b4532, 0x512e28],
  plum: [0xc79ac9, 0xa077ab, 0x7b5a8c, 0x5a4270, 0x3c2c52],
  denim: [0x8fb0d8, 0x6a8cbc, 0x4d6c9c, 0x37507a, 0x253756],
} satisfies Record<string, Ramp>;

export const C = {
  black: 0x0d1118,
  night: 0x111827,
  white: 0xffffff,
  cyan: 0x76ced4,
  cyanHot: 0xd4fbff,
  coral: 0xe88b80,
  neonPink: 0xff7a9c,
  neonPinkHot: 0xffd6e2,
  amber: 0xf5b86b,
  amberHot: 0xfff0c8,
  lime: 0xb6ef99,
  red: 0xe0524f,
  shadow: 0x0b0e16,
};

export function mixColor(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Dither ordenado 4×4: true quando o "nível" t (0..1) acende este pixel. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
export const dither = (x: number, y: number, t: number) => t > (BAYER[((y & 3) << 2) | (x & 3)] + 0.5) / 16;

export function hash(n: number): number {
  n = (n ^ 61) ^ (n >>> 16);
  n = (n + (n << 3)) | 0;
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967295;
}

// ---------------------------------------------------------------- canvas isométrico

export type Face = 'top' | 'left' | 'right';
/** Pintor de face: (u, v) em pixels da face; null = usa a cor da rampa. */
export type FacePaint = (u: number, v: number, face: Face) => number | null;

export interface Sprite {
  base: PixelCanvas;
  /** Pixel da imagem que corresponde ao canto superior do footprint (z = 0). */
  anchor: [number, number];
  emissive?: PixelCanvas[];
  frames?: PixelCanvas[];
  /**
   * P1.5b: a FRENTE do móvel para quem senta (braço próximo, encosto visto por trás, borda do
   * puff, beirada da rede): subconjunto exato dos pixels de `base`, com o contorno. O renderer a
   * desenha por cima do avatar sentado, no passe principal e como borracha no passe emissivo.
   */
  front?: PixelCanvas;
}

export class Iso {
  readonly c: PixelCanvas;
  readonly ox: number;
  readonly oy: number;
  /** Canvas do quadro atual de emissivo (quando desenhando emissivos). */
  constructor(readonly w: number, readonly h: number, readonly height: number, pad = 2) {
    this.ox = h * HW + pad;
    this.oy = height + pad;
    this.c = new PixelCanvas((w + h) * HW + pad * 2, (w + h) * HH + height + pad * 2);
  }

  blank(): PixelCanvas {
    return new PixelCanvas(this.c.width, this.c.height);
  }

  /** Grade (x, y) + altura z (px) -> pixel da imagem. */
  P(gx: number, gy: number, z = 0): [number, number] {
    return [this.ox + (gx - gy) * HW, this.oy + (gx + gy) * HH - z];
  }

  px(x: number, y: number, c: number, pc = this.c, a = 255) {
    pc.set(Math.floor(x), Math.floor(y), c, a);
  }

  /**
   * Prisma: topo + face +y (esquerda, frente-esquerda) + face +x (direita).
   * Rampa: topo = luz, esquerda = base, direita = sombra; arestas frontais com brilho
   * e a linha do chão com a cor profunda (oclusão de contato).
   */
  box(x: number, y: number, w: number, h: number, z: number, ht: number, r: Ramp, opts: { paint?: FacePaint; edges?: boolean; pc?: PixelCanvas; top?: boolean } = {}) {
    const pc = opts.pc ?? this.c;
    const paint = opts.paint;
    const edges = opts.edges ?? true;
    // face esquerda (+y): plano y = y + h, u ao longo de x, v ao longo de z (de cima para baixo)
    const cols = Math.round(w * HW);
    for (let u = 0; u < cols; u++) {
      for (let v = 0; v < ht; v++) {
        const [sx, sy] = this.P(x + (u + 0.5) / HW, y + h, z + ht - 1 - v + 0.5);
        let col = paint?.(u, v, 'left') ?? r[2];
        if (edges && v === ht - 1 && ht > 2 && z === 0) col = r[4];
        pc.set(Math.floor(sx), Math.floor(sy), col);
      }
    }
    const rows = Math.round(h * HW);
    for (let u = 0; u < rows; u++) {
      for (let v = 0; v < ht; v++) {
        const [sx, sy] = this.P(x + w, y + (u + 0.5) / HW, z + ht - 1 - v + 0.5);
        let col = paint?.(u, v, 'right') ?? r[3];
        if (edges && v === ht - 1 && ht > 2 && z === 0) col = r[4];
        pc.set(Math.floor(sx), Math.floor(sy), col);
      }
    }
    if (opts.top !== false) this.topFace(x, y, w, h, z + ht, (u, v) => paint?.(u, v, 'top') ?? r[1], pc);
    if (edges) {
      // arestas de brilho: frente do topo (as duas bordas que encostam nas faces) e quina vertical
      this.line(this.P(x, y + h, z + ht), this.P(x + w, y + h, z + ht), r[0], pc);
      this.line(this.P(x + w, y, z + ht), this.P(x + w, y + h, z + ht), mixColor(r[0], r[1], 0.5), pc);
      if (ht > 3) this.vline(this.P(x + w, y + h, z + ht), ht, mixColor(r[1], r[2], 0.5), pc);
    }
  }

  /** Face superior (losango) com pintura por (u, v) na grade: u em [0, w*32), v em [0, h*32). */
  topFace(x: number, y: number, w: number, h: number, z: number, fn: (u: number, v: number) => number | null, pc = this.c) {
    const [x0, y0] = this.P(x, y, z);
    const minX = Math.floor(x0 - h * HW) - 1, maxX = Math.ceil(x0 + w * HW) + 1;
    const minY = Math.floor(y0) - 1, maxY = Math.ceil(y0 + (w + h) * HH) + 1;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        // centro do pixel -> grade relativa
        const a = (px + 0.5 - x0) / HW;
        const b = (py + 0.5 - y0) / HH;
        const gx = (a + b) / 2;
        const gy = (b - a) / 2;
        if (gx < 0 || gy < 0 || gx >= w || gy >= h) continue;
        const col = fn(Math.floor(gx * HW), Math.floor(gy * HW));
        if (col !== null) pc.set(px, py, col);
      }
    }
  }

  /** Pinta no plano vertical y = const (face voltada para +y), u ao longo de x (px), v = altura (px). */
  onFaceY(y: number, x0: number, x1: number, z0: number, z1: number, fn: (u: number, v: number) => number | null, pc = this.c) {
    const cols = Math.round((x1 - x0) * HW);
    for (let u = 0; u < cols; u++) for (let v = 0; v < z1 - z0; v++) {
      const col = fn(u, v);
      if (col === null) continue;
      const [sx, sy] = this.P(x0 + (u + 0.5) / HW, y, z0 + v + 0.5);
      pc.set(Math.floor(sx), Math.floor(sy), col);
    }
  }

  /** Plano x = const (face voltada para +x), u ao longo de y. */
  onFaceX(x: number, y0: number, y1: number, z0: number, z1: number, fn: (u: number, v: number) => number | null, pc = this.c) {
    const cols = Math.round((y1 - y0) * HW);
    for (let u = 0; u < cols; u++) for (let v = 0; v < z1 - z0; v++) {
      const col = fn(u, v);
      if (col === null) continue;
      const [sx, sy] = this.P(x, y0 + (u + 0.5) / HW, z0 + v + 0.5);
      pc.set(Math.floor(sx), Math.floor(sy), col);
    }
  }

  /** Cilindro vertical (vaso, mesa redonda, copo): centro na grade, raio em tiles. */
  cylinder(cx: number, cy: number, r: number, z: number, ht: number, ramp: Ramp, opts: { pc?: PixelCanvas; top?: number | null; band?: (v: number) => number | null; frontSides?: boolean } = {}) {
    const pc = opts.pc ?? this.c;
    const [sx, sy] = this.P(cx, cy, 0);
    const rx = r * TW / Math.SQRT2 * 0.72; // raio horizontal na tela
    const ry = rx / 2;
    // P1.5b: `frontSides` marca só a lateral como frente do móvel (o tampo fica sob quem senta)
    const sides = () => { for (let v = 0; v < ht; v++) {
      const yy = sy - z - v;
      for (let dx = -Math.ceil(rx); dx <= Math.ceil(rx); dx++) {
        const t = dx / rx;
        if (Math.abs(t) > 1) continue;
        const k = Math.sqrt(1 - t * t);
        const yb = Math.round(yy + ry * k);
        // sombreamento por lado: esquerda mais clara (luz pela esquerda)
        let col = t < -0.55 ? ramp[1] : t < 0.1 ? ramp[2] : t < 0.7 ? ramp[3] : ramp[4];
        if (t < -0.75 && v > 0 && v < ht - 1) col = ramp[0];
        const b = opts.band?.(v);
        if (b !== undefined && b !== null) col = mixColor(b, col, 0.35);
        pc.set(Math.floor(sx + dx), yb, col);
      }
    } };
    if (opts.frontSides) this.front(sides);
    else sides();
    if (opts.top !== null) this.ellipse(sx, sy - z - ht, rx, ry, opts.top ?? ramp[1], pc, ramp[0]);
  }

  /** Elipse cheia (2:1) com borda superior opcional de brilho. */
  ellipse(cx: number, cy: number, rx: number, ry: number, col: number, pc = this.c, rim?: number) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      pc.set(x, y, rim !== undefined && d > 0.62 && dy < -0.2 ? rim : col);
    }
  }

  line([x0, y0]: [number, number], [x1, y1]: [number, number], col: number, pc = this.c) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pc.set(Math.floor(x0 + (x1 - x0) * t - (x1 > x0 ? 0 : 0.001)), Math.floor(y0 + (y1 - y0) * t), col);
    }
  }

  vline([x, y]: [number, number], len: number, col: number, pc = this.c) {
    for (let i = 0; i < len; i++) pc.set(Math.floor(x) - 1, Math.floor(y) + i, col);
  }

  /** Carimbo pixel a pixel: linhas de caracteres a partir de (x, y); '.' e ' ' são transparentes. */
  stamp(x: number, y: number, rows: string[], legend: Record<string, number>, pc = this.c) {
    rows.forEach((row, j) => [...row].forEach((ch, i) => {
      if (ch === '.' || ch === ' ') return;
      const col = legend[ch];
      if (col === undefined) throw new Error(`carimbo: letra sem cor '${ch}'`);
      pc.set(Math.floor(x) + i, Math.floor(y) + j, col);
    }));
  }

  /** Sombra de contato (semi-transparente) sob o footprint. */
  contactShadow(x: number, y: number, w: number, h: number, inset = 0.08, alpha = 70) {
    const shadow = new PixelCanvas(this.c.width, this.c.height);
    this.topFace(x - inset, y - inset, w + inset * 2, h + inset * 2, 0, () => C.shadow, shadow);
    // por baixo do que já foi desenhado
    for (let i = 0; i < shadow.data.length; i += 4) {
      if (!shadow.data[i + 3] || this.c.data[i + 3]) continue;
      this.c.data[i] = (C.shadow >> 16) & 255; this.c.data[i + 1] = (C.shadow >> 8) & 255; this.c.data[i + 2] = C.shadow & 255;
      this.c.data[i + 3] = alpha;
    }
  }

  /** Contorno escuro na silhueta externa (só sobre pixels opacos vizinhos de transparentes). */
  outline(col = OUTLINE, pc = this.c) {
    const W = pc.width, H = pc.height;
    const solid = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) solid[i] = pc.data[i * 4 + 3] === 255 ? 1 : 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (solid[y * W + x]) continue;
      const n = (x > 0 && solid[y * W + x - 1]) || (x < W - 1 && solid[y * W + x + 1]) || (y > 0 && solid[(y - 1) * W + x]) || (y < H - 1 && solid[(y + 1) * W + x]);
      if (n) pc.set(x, y, col);
    }
  }

  private frontMask: Uint8Array | null = null;

  /**
   * Pinta `fn` normalmente na base e marca os pixels como frente do móvel (P1.5b). O pixel é da
   * frente se a ÚLTIMA pintura nele veio de dentro de `front()`: o que for pintado depois, fora
   * dela (o afundado do puff por cima da borda, por exemplo), volta a ser só base.
   */
  front(fn: () => void): void {
    const c = this.c;
    if (!this.frontMask) {
      const mask = (this.frontMask = new Uint8Array(c.width * c.height));
      const orig = PixelCanvas.prototype.set;
      c.set = (x: number, y: number, col: number, a = 255) => {
        orig.call(c, x, y, col, a);
        if (x >= 0 && y >= 0 && x < c.width && y < c.height) mask[y * c.width + x] = this.inFront ? 1 : 0;
      };
    }
    this.inFront = true;
    try { fn(); } finally { this.inFront = false; }
  }
  private inFront = false;

  done(extra: Omit<Sprite, 'base' | 'anchor'> = {}, outline = true): Sprite {
    if (outline) this.outline();
    const out: Sprite = { base: this.c, anchor: [this.ox, this.oy], ...extra };
    if (this.frontMask) {
      out.front = this.frontLayer(this.frontMask);
      delete (this.c as { set?: unknown }).set; // a base volta ao PixelCanvas comum
    }
    return out;
  }

  /** Pixels da base marcados como frente, mais o contorno que encosta neles (4-vizinhança). */
  private frontLayer(mask: Uint8Array): PixelCanvas {
    const { width: W, height: H, data } = this.c;
    const f = new PixelCanvas(W, H);
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && data[(y * W + x) * 4 + 3] > 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!opaque(x, y)) continue;
      const i = y * W + x;
      const near = mask[i] || ((data[i * 4] << 16 | data[i * 4 + 1] << 8 | data[i * 4 + 2]) === OUTLINE &&
        [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H && mask[(y + dy) * W + x + dx]));
      if (near) f.data.set(data.subarray(i * 4, i * 4 + 4), i * 4);
    }
    return f;
  }
}

// ---------------------------------------------------------------- fonte de pixel 3×5

const FONT3: Record<string, string[]> = {
  A: ['###', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'], C: ['###', '#..', '#..', '#..', '###'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'], E: ['###', '#..', '##.', '#..', '###'], F: ['###', '#..', '##.', '#..', '#..'],
  G: ['###', '#..', '#.#', '#.#', '###'], H: ['#.#', '#.#', '###', '#.#', '#.#'], I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '###'], K: ['#.#', '#.#', '##.', '#.#', '#.#'], L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#.#', '###', '###', '#.#', '#.#'], N: ['##.', '#.#', '#.#', '#.#', '#.#'], O: ['###', '#.#', '#.#', '#.#', '###'],
  P: ['###', '#.#', '###', '#..', '#..'], Q: ['###', '#.#', '#.#', '###', '..#'], R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['###', '#..', '###', '..#', '###'], T: ['###', '.#.', '.#.', '.#.', '.#.'], U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'], W: ['#.#', '#.#', '###', '###', '#.#'], X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'], Z: ['###', '..#', '.#.', '#..', '###'],
  '0': ['###', '#.#', '#.#', '#.#', '###'], '1': ['.#.', '##.', '.#.', '.#.', '###'], '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'], '4': ['#.#', '#.#', '###', '..#', '..#'], '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'], '7': ['###', '..#', '.#.', '.#.', '.#.'], '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'], ' ': ['...', '...', '...', '...', '...'], '.': ['...', '...', '...', '...', '.#.'],
  ',': ['...', '...', '...', '.#.', '#..'], '$': ['.##', '##.', '.#.', '.##', '##.'], '!': ['.#.', '.#.', '.#.', '...', '.#.'],
  '-': ['...', '...', '###', '...', '...'], '+': ['...', '.#.', '###', '.#.', '...'], '/': ['..#', '..#', '.#.', '#..', '#..'],
  ':': ['...', '.#.', '...', '.#.', '...'], '♥': ['...', '#.#', '###', '.#.', '...'],
};
const ACCENTS: Record<string, [string, string]> = { 'É': ['E', '.#.'], 'Á': ['A', '.#.'], 'Ã': ['A', '##.'], 'Õ': ['O', '##.'], 'Ç': ['C', ''], 'Ó': ['O', '.#.'], 'Ê': ['E', '###'] };

/** Mede e desenha texto 3×5 (com acentos de 1 linha acima). put(x, y) recebe pixels acesos. */
export function text3(s: string, put: (x: number, y: number) => void, spacing = 1): number {
  let x = 0;
  for (const raw of s.toUpperCase()) {
    const acc = ACCENTS[raw];
    const g = FONT3[acc ? acc[0] : raw] ?? FONT3[' '];
    g.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '#') put(x + i, j); }));
    if (acc?.[1]) [...acc[1]].forEach((ch, i) => { if (ch === '#') put(x + i, -2); });
    if (raw === 'Ç') put(x + 1, 5);
    x += 3 + spacing;
  }
  return x - spacing;
}

// Fonte 5×7 grossa para letreiros de neon (só as letras usadas).
const FONT5: Record<string, string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  V: ['#...#', '#...#', '#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  'Í': ['..#..', '#####', '..#..', '..#..', '..#..', '..#..', '#####'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
};
export function text5(s: string, put: (x: number, y: number) => void, spacing = 1): number {
  let x = 0;
  for (const ch of s.toUpperCase()) {
    const g = FONT5[ch] ?? FONT5[' '];
    g.forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') put(x + i, j); }));
    x += g[0].length + spacing;
  }
  return x - spacing;
}

/** Espelha um canvas na horizontal. */
export function mirrorCanvas(pc: PixelCanvas): PixelCanvas {
  const out = new PixelCanvas(pc.width, pc.height);
  for (let y = 0; y < pc.height; y++) for (let x = 0; x < pc.width; x++) {
    const s = (y * pc.width + x) * 4, d = (y * pc.width + (pc.width - 1 - x)) * 4;
    out.data.set(pc.data.subarray(s, s + 4), d);
  }
  return out;
}

/** Junta quadros lado a lado (sheet horizontal). */
export function strip(frames: PixelCanvas[]): PixelCanvas {
  const w = frames[0].width, h = frames[0].height;
  const out = new PixelCanvas(w * frames.length, h);
  frames.forEach((f, i) => {
    for (let y = 0; y < h; y++) out.data.set(f.data.subarray(y * w * 4, (y + 1) * w * 4), (y * w * frames.length + i * w) * 4);
  });
  return out;
}

/** Brilho (halo) suave de neon em volta dos pixels acesos de um emissivo. */
export function glow(pc: PixelCanvas, col: number, alpha = 60, radius = 1) {
  const W = pc.width, H = pc.height;
  const lit = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) lit[i] = pc.data[i * 4 + 3] === 255 ? 1 : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (lit[y * W + x]) continue;
    let near = false;
    for (let dy = -radius; dy <= radius && !near; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && lit[yy * W + xx]) { near = true; break; }
    }
    if (near) {
      const i = (y * W + x) * 4;
      pc.data[i] = (col >> 16) & 255; pc.data[i + 1] = (col >> 8) & 255; pc.data[i + 2] = col & 255; pc.data[i + 3] = alpha;
    }
  }
}
