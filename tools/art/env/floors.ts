// Pisos 64×32 (um tile), desenhados no espaço da grade: cada material é uma função
// (u, v) -> cor numa grade de 32×32 texels por tile, rasterizada no losango.
// O padrão é contínuo entre tiles; as variantes mudam só a "sorte" das peças.
import { PixelCanvas } from '../../../src/render/art/pixel';
import { R, dither, hash, Iso, mixColor, strip } from './kit';

type Tex = (u: number, v: number, variant: number) => number;

function tile(fn: Tex, variant: number): PixelCanvas {
  const iso = new Iso(1, 1, 0, 0);
  iso.topFace(0, 0, 1, 1, 0, (u, v) => fn(u, v, variant));
  return iso.c;
}

// Taco de madeira em "espinha quadrada": quadrados de 16 texels com 4 réguas, alternando a direção.
const taco: Tex = (u, v, variant) => {
  const cu = u >> 4, cv = v >> 4;
  const horiz = (cu + cv) % 2 === 0;
  const along = horiz ? u & 15 : v & 15; // ao longo da régua
  const across = horiz ? v & 15 : u & 15; // através
  const plank = across >> 2;
  const id = variant * 97 + cu * 13 + cv * 31 + plank * 7;
  const tone = hash(id);
  const base = tone < 0.33 ? R.woodWarm[2] : tone < 0.75 ? mixColor(R.woodWarm[2], R.woodWarm[3], 0.35) : mixColor(R.woodWarm[1], R.woodWarm[2], 0.5);
  if ((across & 3) === 3) return R.woodWarm[4]; // junta entre réguas
  if (along === 15) return mixColor(R.woodWarm[3], R.woodWarm[4], 0.5); // topo da régua
  if ((across & 3) === 0 && dither(along, across, 0.45)) return mixColor(base, R.woodWarm[1], 0.45); // brilho da borda
  // veio: traços curtos ao longo da régua
  const grain = hash(id * 5 + (along >> 2)) > 0.72 && (across & 3) === 1 + (hash(id + along) > 0.5 ? 1 : 0);
  return grain ? mixColor(base, R.woodWarm[3], 0.55) : base;
};

// Ladrilho hidráulico: um ladrilho de 32×32 por tile; quadrante 16×16 espelhado nos 4 cantos.
const LADRILHO_Q = [
  'gggggggggggggggg',
  'gccccccccccccccc',
  'gcmmmmcccccccccc',
  'gcmttmccccccrrcc',
  'gcmttmcccccrttrc',
  'gcmmmmccccrttrrc',
  'gccccccccrttrcc.',
  'gcccccccrttrcccc',
  'gccccccrttrccmmc',
  'gcccccrttrcccmyc',
  'gccccrttrccccmmc',
  'gcccrttrcccccccc',
  'gccrrrrcccccccmm',
  'gcccccccccmmmmmy',
  'gccccccccccmyyyy',
  'gccccccccccmyyyy',
];
const LAD: Record<string, number> = {
  g: 0x5b6470, // rejunte
  c: 0xe9dcc6, // fundo creme
  m: 0x2e6b6f, // verde-petróleo
  t: 0xd77a5e, // terracota
  r: 0x9c4a3c, // contorno terracota
  y: 0xd9a441, // mostarda
  '.': 0xe9dcc6,
};
const ladrilho: Tex = (u, v, variant) => {
  const qu = u < 16 ? u : 31 - u;
  const qv = v < 16 ? v : 31 - v;
  let col = LAD[LADRILHO_Q[qv][qu]];
  // desgaste leve e variação de lote entre peças
  const wear = hash(variant * 131 + u * 7 + v * 29);
  if (col === LAD.c && wear > 0.93) col = 0xd9cab2;
  if (variant === 1 && col === LAD.c) col = 0xe4d6bf;
  return col;
};

// Cimento queimado: base fria com manchas em dither e junta de dilatação a cada tile.
const cimento: Tex = (u, v, variant) => {
  if (u === 0 || v === 0) return R.concrete[3];
  const n = hash(variant * 71 + (u >> 2) * 17 + (v >> 2) * 59);
  const m = hash(variant * 11 + (u >> 3) * 5 + (v >> 3) * 3);
  let col = R.concrete[2];
  if (dither(u, v, n * 0.5)) col = mixColor(R.concrete[2], R.concrete[1], 0.45);
  if (m > 0.8 && dither(u + 1, v, 0.5)) col = mixColor(R.concrete[2], R.concrete[3], 0.4);
  if (hash(u * 37 + v * 101 + variant) > 0.985) col = R.concrete[1];
  return col;
};

// Deck do terraço: réguas ao longo de x, 5 texels, com fresta escura e pregos.
const deck: Tex = (u, v, variant) => {
  const board = Math.floor(v / 5);
  const inB = v % 5;
  if (inB === 4) return 0x2a1f22;
  const id = variant * 41 + board * 9 + (Math.floor((u + board * 11) / 32));
  const base = hash(id) > 0.5 ? mixColor(R.woodPale[3], R.woodWarm[3], 0.3) : mixColor(R.woodPale[3], R.woodPale[2], 0.35);
  if (inB === 0 && dither(u, v, 0.5)) return mixColor(base, R.woodPale[1], 0.4);
  if ((u + board * 11) % 32 === 3 && inB === 2) return R.woodDark[4]; // prego
  if ((u + board * 11) % 32 === 31) return R.woodDark[3]; // emenda
  return base;
};

export const FLOORS: Record<string, { name: string; tex: Tex; variants: number }> = {
  taco: { name: 'Taco de madeira', tex: taco, variants: 3 },
  ladrilho: { name: 'Ladrilho hidráulico', tex: ladrilho, variants: 2 },
  cimento: { name: 'Cimento queimado', tex: cimento, variants: 3 },
  deck: { name: 'Deck de madeira', tex: deck, variants: 3 },
};

export function floorSheet(id: string): PixelCanvas {
  const f = FLOORS[id];
  return strip(Array.from({ length: f.variants }, (_, v) => tile(f.tex, v)));
}

