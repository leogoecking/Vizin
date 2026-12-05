// Painéis de parede de 1 tile (P0.4). Cada painel é desenhado no espaço da parede:
// u = coluna ao longo da parede (0..31, um pixel de tela por coluna), v = altura (0 = chão).
// O mesmo desenho gera o lado N (parede de fundo à direita) e o W (à esquerda);
// o W recebe luz um pouco mais forte (convenção de luz pela esquerda).
import { PixelCanvas } from '../../../src/render/art/pixel';
import { C, HH, HW, R, WALL_H, WALL_T, dither, hash, mixColor, strip } from './kit';

export type Side = 'N' | 'W';
/** Pintor da face: (u, v, variante) -> cor (ou null = transparente). Emissivo em canal separado. */
export interface PanelPaint {
  base: (u: number, v: number, variant: number) => number | null;
  emissive?: (u: number, v: number, variant: number) => number | null;
  /** Altura da parede neste painel (guarda-corpo é baixo). */
  height: number;
  /** Pintura da capa (topo da espessura). */
  cap: number;
}

const PAD = 2;
/** Dimensões da imagem de um painel e a âncora (pixel do pé da parede no início do tile). */
export function panelGeom(side: Side) {
  const w = HW + WALL_T + PAD * 2;
  const h = WALL_H + HH + Math.ceil(WALL_T / 2) + PAD * 2 + 30; // folga acima para a vista do terraço
  const top = WALL_H + Math.ceil(WALL_T / 2) + PAD + 30;
  // N: a parede desce para a direita (u cresce -> x cresce, y desce meio pixel)
  // W: desce para a esquerda
  const anchor: [number, number] = side === 'N' ? [PAD, top] : [w - PAD, top];
  return { w, h, anchor };
}

function shadeFor(side: Side, c: number): number {
  return side === 'W' ? mixColor(c, 0xffffff, 0.06) : c;
}

/** Rasteriza um painel (base ou emissivo) para um lado. */
function rasterPanel(side: Side, p: PanelPaint, variant: number, emissive: boolean): PixelCanvas {
  const { w, h, anchor } = panelGeom(side);
  const pc = new PixelCanvas(w, h);
  const [ax, ay] = anchor;
  const fn = emissive ? p.emissive : p.base;
  const at = (u: number, v: number): [number, number] => side === 'N'
    ? [ax + u, Math.floor(ay + (u + 0.5) / 2 - v - 0.5)]
    : [ax - 1 - u, Math.floor(ay + (u + 0.5) / 2 - v - 0.5)];
  if (fn) {
    const vMax = emissive ? WALL_H + 30 : p.height;
    for (let u = 0; u < HW; u++) for (let v = 0; v < vMax; v++) {
      const col = fn(u, v, variant);
      if (col === null) continue;
      const [x, y] = at(u, v);
      pc.set(x, y, emissive ? col : shadeFor(side, col));
    }
  }
  if (!emissive) {
    // capa: espessura no topo, recuando para trás da parede (-y no lado N, -x no lado W)
    const t = WALL_T, H = p.height, d = side === 'N' ? 1 : -1;
    const A: [number, number] = [ax, ay - H];
    const B: [number, number] = [ax + d * HW, ay + HH - H];
    pc.poly([A, B, [B[0] + d * t, B[1] - t / 2], [A[0] + d * t, A[1] - t / 2]], p.cap);
    for (let u = 0; u < HW; u++) { const [x, y] = at(u, H); pc.set(x, y, mixColor(p.cap, 0xffffff, 0.2)); }
  }
  return pc;
}

export function panelSheet(side: Side, p: PanelPaint, variants: number): { base: PixelCanvas; emissive?: PixelCanvas } {
  const base = strip(Array.from({ length: variants }, (_, v) => rasterPanel(side, p, v, false)));
  const emissive = p.emissive ? strip(Array.from({ length: variants }, (_, v) => rasterPanel(side, p, v, true))) : undefined;
  return { base, emissive };
}

// ---------------------------------------------------------------- elementos comuns

const SKIRT = 6; // rodapé
function skirting(v: number): number | null {
  if (v < SKIRT - 1) return R.woodDark[2];
  if (v === SKIRT - 1) return R.woodDark[0];
  if (v === SKIRT) return R.woodDark[4];
  return null;
}

/** Vista noturna da cidade (céu, prédios, janelas acesas). `seed` muda o recorte. */
export function city(u: number, v: number, height: number, seed: number, horizon = 0): number | null {
  const gu = u + seed * 32;
  const block = Math.floor(gu / 7);
  const bh = horizon + 8 + Math.floor(hash(block * 17 + 3) * (height - horizon - 14));
  const far = horizon + 4 + Math.floor(hash(block * 23 + 9) * (height - horizon) * 0.8);
  if (v < bh) {
    const inB = gu % 7;
    if (inB === 6) return 0x18202c;
    const lit = inB % 2 === 1 && v % 3 === 1 && hash(block * 991 + gu * 7 + v * 13) > 0.55;
    if (lit) return [C.amber, C.amberHot, C.cyan, 0xf7d58b][Math.floor(hash(gu * 3 + v) * 4)];
    if (v === bh - 1) return 0x3a4558;
    return block % 2 ? 0x1d2533 : 0x232c3c;
  }
  if (v < far) return dither(gu, v, 0.5) ? 0x1a2230 : 0x202a3a; // prédios distantes
  if (hash(gu * 131 + v * 71) > 0.988) return C.amberHot; // estrela
  const t = (v - far) / Math.max(1, height - far);
  // céu: petróleo no horizonte (luz da cidade) -> azul-noite
  return t < 0.3 ? (dither(gu, v, 0.5) ? 0x2b3f55 : 0x24364b) : t < 0.6 ? 0x1d2a3d : 0x172234;
}

// ---------------------------------------------------------------- painéis

/** Tijolinho aparente sobre rodapé de madeira. */
export const brick: PanelPaint = {
  height: WALL_H,
  cap: R.cream[3],
  base: (u, v, variant) => {
    const s = skirting(v);
    if (s !== null) return s;
    const row = Math.floor((v - SKIRT - 1) / 5);
    const inR = (v - SKIRT - 1) % 5;
    if (inR === 4) return 0x5a4a48; // argamassa horizontal
    const off = row % 2 ? 4 : 0;
    const col = Math.floor((u + off + variant * 3) / 8);
    if ((u + off + variant * 3) % 8 === 7) return 0x5a4a48; // argamassa vertical
    const n = hash(row * 31 + col * 7 + variant * 101);
    let c = n < 0.3 ? R.brick[2] : n < 0.8 ? mixColor(R.brick[2], R.brick[3], 0.3) : R.brick[1];
    if (inR === 0) c = mixColor(c, R.brick[0], 0.3);
    if (inR === 3) c = mixColor(c, R.brick[4], 0.35);
    // luz quente subindo da altura das mesas (arandela imaginária): leve gradiente
    if (v > 80 && dither(u, v, (v - 80) / 40)) c = mixColor(c, R.brick[4], 0.3);
    return c;
  },
};

/** Parede pintada verde-petróleo com meia-parede de lambri e faixa de madeira. */
export const plaster: PanelPaint = {
  height: WALL_H,
  cap: R.cream[3],
  base: (u, v) => {
    const s = skirting(v);
    if (s !== null) return s;
    if (v < 40) { // lambri vertical
      if (u % 8 === 7) return mixColor(R.teal[3], R.teal[4], 0.5);
      if (u % 8 === 0) return R.teal[1];
      return R.teal[2];
    }
    if (v < 43) return v === 42 ? R.woodWarm[1] : R.woodWarm[3]; // faixa
    const top = mixColor(R.teal[1], R.cream[2], 0.18);
    return dither(u, v, (v - 43) / 120) ? mixColor(top, R.teal[2], 0.3) : top;
  },
};

/** Janela industrial (serralheria preta) com a cidade noturna no vidro. */
const WIN_Z0 = 22;
const WIN_Z1 = 96;
export const windowPanel: PanelPaint = {
  height: WALL_H,
  cap: R.cream[3],
  base: (u, v) => {
    const s = skirting(v);
    if (s !== null) return s;
    if (v < WIN_Z0 - 4) return plaster.base(u, v, 0); // peitoril em lambri
    if (v < WIN_Z0 - 1) return v === WIN_Z0 - 2 ? R.cream[1] : R.cream[3]; // parapeito
    if (v >= WIN_Z1 + 1) return mixColor(R.teal[1], R.cream[2], 0.18);
    // esquadria: montantes nas bordas e no meio, travessas a cada 25 px
    const frame = u <= 1 || u >= 30 || u === 15 || u === 16 || v === WIN_Z0 - 1 || v >= WIN_Z1 - 1 || (v - WIN_Z0) % 25 === 24;
    if (frame) return u === 1 || v === WIN_Z1 - 1 ? R.graphite[2] : R.graphite[4];
    return null; // vidro: emissivo
  },
  emissive: (u, v, variant) => {
    if (v < WIN_Z0 || v >= WIN_Z1 - 1) return null;
    if (u <= 1 || u >= 30 || u === 15 || u === 16 || (v - WIN_Z0) % 25 === 24) return null;
    const c = city(u, v - WIN_Z0, WIN_Z1 - WIN_Z0, variant * 2 + 1);
    // reflexo diagonal no vidro
    const refl = (u + (v - WIN_Z0)) % 23 < 2 ? 0.18 : 0;
    return c === null ? null : mixColor(c, 0x9fc4d8, refl);
  },
};

/** Porta de entrada: vidro e serralheria, luz quente da rua; capacho fica no chão. */
export const doorPanel: PanelPaint = {
  height: WALL_H,
  cap: R.cream[3],
  base: (u, v) => {
    if (v >= 78) {
      if (v < 80) return R.graphite[4];
      return brick.base(u, v, 1);
    }
    if (u <= 2 || u >= 29) return u === 2 || u === 29 ? R.graphite[2] : R.graphite[4]; // batentes
    if (v === 0) return R.steel[3]; // soleira
    if (u === 15 || u === 16) return R.graphite[3]; // encontro das folhas
    if (v >= 30 && v <= 33 && (u === 12 || u === 19)) return R.steel[0]; // puxadores
    if (v === 77 || v === 1) return R.graphite[3];
    return null; // vidro (emissivo)
  },
  emissive: (u, v) => {
    if (v >= 77 || v < 2 || u <= 2 || u >= 29 || u === 15 || u === 16) return null;
    if (v >= 30 && v <= 33 && (u === 12 || u === 19)) return null;
    // rua iluminada: chão quente embaixo, poste e fachada vizinha
    if (v < 14) return dither(u, v, 0.5) ? 0xd9a46a : 0xc28d58; // calçada iluminada
    if (u >= 22 && u <= 23 && v < 62) return 0x2a2f3a; // poste
    if (u >= 19 && u <= 26 && v >= 60 && v <= 64) return C.amberHot;
    const t = (v - 14) / 63;
    return dither(u, v, t) ? 0x40405a : 0x9a7a5a; // fachada vizinha: quente embaixo, noite em cima
  },
};

/** Guarda-corpo do terraço: mureta de concreto + corrimão; acima, a cidade (emissiva). */
const PARAPET = 24;
export const terracePanel: PanelPaint = {
  height: PARAPET,
  cap: R.concrete[1],
  base: (u, v) => {
    if (v < PARAPET) {
      if (v === PARAPET - 1) return R.concrete[1];
      if (v < 3) return R.concrete[4];
      const n = hash(u * 13 + v * 7);
      return dither(u, v, n * 0.4) ? R.concrete[3] : R.concrete[2];
    }
    return null;
  },
  emissive: (u, v, variant) => {
    if (v < PARAPET + 1) return null;
    // corrimão de metal (não emite, mas fica sobre a cidade: desenhado no emissivo escuro)
    if (v === PARAPET + 22 || v === PARAPET + 23) return v === PARAPET + 22 ? 0x55606f : 0x2b313c;
    if (u === 18 && v < PARAPET + 22) return 0x2b313c; // montante do corrimão
    if (u === 2 && v < PARAPET + 62) return v > PARAPET + 59 ? 0x55606f : 0x2b313c; // poste do varal
    // varal de luzes: fio em catenária entre os postes, lâmpadas a cada 8 px
    const sag = Math.round(6 * Math.sin((((u - 2 + 32) % 32) / 32) * Math.PI));
    const wireV = PARAPET + 60 - sag;
    if (v === wireV) return 0x1b1f28;
    if ((u % 8) === 6 && (v === wireV - 1 || v === wireV - 2)) return v === wireV - 2 ? C.amberHot : C.amber;
    // a cidade fica longe: silhuetas de prédios sobre a névoa do horizonte; acima, só estrelas
    const h = v - PARAPET - 1;
    const gu = u + variant * 32;
    const block = Math.floor(gu / 6);
    const bh = 6 + Math.floor(hash(block * 29 + 7) * 34) + (hash(block * 5) > 0.85 ? 12 : 0);
    if (h < bh) {
      const inB = gu % 6;
      if (inB === 5) return 0x141b26;
      if (h === bh - 1) return 0x34405a; // borda iluminada do topo
      const lit = inB % 2 === 0 && h % 3 === 1 && hash(block * 977 + gu * 5 + h * 11) > 0.6;
      if (lit) return [C.amber, C.amberHot, C.cyan, 0xf7d58b][Math.floor(hash(gu * 3 + h) * 4)];
      return block % 2 ? 0x19212e : 0x1e2736;
    }
    if (block % 7 === 3 && h === bh + 3 && inBlockCenter(gu)) return C.red; // luz de antena
    if (h < 18) return dither(gu, v, 1 - h / 18) ? 0x2b3f55 : 0x1f2d40; // névoa do horizonte
    if (h < 30 && dither(gu, v, (30 - h) / 24)) return 0x1a2537;
    return hash(gu * 131 + v * 71) > 0.985 ? C.amberHot : null;
  },
};

const inBlockCenter = (gu: number) => gu % 6 === 2;

export const PANELS: Record<string, { name: string; paint: PanelPaint; variants: number; light?: { color: string; intensity: number } }> = {
  brick: { name: 'Tijolinho aparente', paint: brick, variants: 3 },
  plaster: { name: 'Parede pintada com lambri', paint: plaster, variants: 1 },
  window: { name: 'Janela industrial', paint: windowPanel, variants: 4, light: { color: '#6F8FC4', intensity: 0.32 } },
  door: { name: 'Porta de vidro', paint: doorPanel, variants: 1, light: { color: '#F5B86B', intensity: 0.35 } },
  terrace: { name: 'Guarda-corpo do terraço', paint: terracePanel, variants: 4, light: { color: '#F5B86B', intensity: 0.22 } },
};
