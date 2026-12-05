// Avatar modular provisório 48×64. Cada camada é uma sprite sheet própria
// com o mesmo layout de quadros, desenhada em tons de cinza para receber
// tint (pele, cabelo, roupa) — uma variação de cor não exige nova arte.
//
// Layout: colunas = idle0, idle1, walk0..walk3; linhas = frente (SE), costas (NE).
// SW e NW são obtidos espelhando SE e NE.

import { PixelCanvas } from './pixel';
import { outline } from './env';

export const FRAME_W = 48;
export const FRAME_H = 64;
export const FOOT_Y = 62; // linha dos pés (âncora)
export const COLS = 6;
export const ROWS = 2;
export const IDLE_FRAMES = [0, 1];
export const WALK_FRAMES = [2, 3, 4, 5];

interface Pose {
  bob: number; // deslocamento vertical do tronco/cabeça
  legL: number; // -1 recuada/erguida, 0 neutra, 1 à frente
  legR: number;
  armL: number; // balanço do braço
  armR: number;
}

const POSES: Pose[] = [
  { bob: 0, legL: 0, legR: 0, armL: 0, armR: 0 }, // idle0
  { bob: 1, legL: 0, legR: 0, armL: 0, armR: 0 }, // idle1 (respiração)
  { bob: 0, legL: 1, legR: -1, armL: -1, armR: 1 }, // walk0
  { bob: -1, legL: 0, legR: 0, armL: 0, armR: 0 }, // walk1
  { bob: 0, legL: -1, legR: 1, armL: 1, armR: -1 }, // walk2
  { bob: -1, legL: 0, legR: 0, armL: 0, armR: 0 }, // walk3
];

// Tons de cinza para tint
const MAIN = 0xffffff;
const SHADE = 0xc4c4c4;
const DEEP = 0x8c8c8c;
const DARK = 0x2e2e2e;

type Painter = (pc: PixelCanvas, ox: number, oy: number, pose: Pose, back: boolean) => void;

function sheet(paint: Painter, withOutline = true): PixelCanvas {
  const pc = new PixelCanvas(FRAME_W * COLS, FRAME_H * ROWS);
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const frame = new PixelCanvas(FRAME_W, FRAME_H);
      paint(frame, 0, 0, POSES[col], row === 1);
      if (withOutline) outline(frame);
      pc.blit(frame, col * FRAME_W, row * FRAME_H);
    }
  }
  return pc;
}

/** Posição dos pés de cada perna conforme a pose. */
function leg(side: 'L' | 'R', p: Pose) {
  const step = side === 'L' ? p.legL : p.legR;
  const x = side === 'L' ? 19 : 25;
  return { x: x + step, bottom: FOOT_Y - (step < 0 ? 2 : 0) };
}

function armY(side: 'L' | 'R', p: Pose): number {
  return 29 + p.bob + (side === 'L' ? p.armL : p.armR);
}

// ---------- corpo (pele) ----------

const body: Painter = (pc, _ox, _oy, p, back) => {
  const b = p.bob;
  // pernas (aparecem só se a roupa não cobrir; ficam por baixo da calça)
  for (const s of ['L', 'R'] as const) {
    const l = leg(s, p);
    pc.rect(l.x, 44, 4, l.bottom - 44, SHADE);
  }
  // braços e mãos
  for (const s of ['L', 'R'] as const) {
    const x = s === 'L' ? 13 : 32;
    const y = armY(s, p);
    pc.rect(x, y, 3, 14, s === 'L' ? MAIN : SHADE);
    pc.rect(x, y + 14, 3, 2, MAIN);
  }
  // tronco (coberto pela roupa) e pescoço
  pc.rect(16, 28 + b, 16, 17, SHADE);
  pc.rect(21, 25 + b, 6, 4, SHADE);
  // cabeça
  pc.ellipse(24, 17 + b, 9, 9, MAIN);
  pc.ellipse(26, 22 + b, 6, 3, MAIN); // queixo levemente para o lado da direção
  if (!back) {
    pc.rect(15, 17 + b, 2, 3, SHADE); // orelha
    pc.rect(25, 17 + b, 2, 3, DARK); // olhos
    pc.rect(30, 17 + b, 2, 3, DARK);
    pc.set(25, 17 + b, MAIN); // brilho
    pc.set(30, 17 + b, MAIN);
    pc.rect(23, 21 + b, 2, 1, SHADE); // bochecha
    pc.rect(27, 23 + b, 3, 1, DEEP); // boca
  } else {
    pc.rect(31, 17 + b, 2, 3, SHADE); // orelha do outro lado
  }
};

// ---------- cabelo (atrás e na frente do corpo) ----------

function faceMask(x: number, y: number, b: number): boolean {
  const dx = (x + 0.5 - 26) / 7.5;
  const dy = (y + 0.5 - (20.5 + b)) / 6.5;
  return dx * dx + dy * dy <= 1;
}

function hairBlob(pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number, c: number, mask: (x: number, y: number) => boolean) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1 && !mask(x, y)) pc.set(x, y, c);
    }
  }
}

const hairFront: Record<string, Painter> = {
  short: (pc, _x, _y, p, back) => {
    const b = p.bob;
    const none = () => false;
    if (back) {
      hairBlob(pc, 24, 15 + b, 10, 9, MAIN, (_x, y) => y > 22 + b);
      hairBlob(pc, 24, 20 + b, 8, 3, SHADE, (_x, y) => y < 21 + b || y > 22 + b);
      return;
    }
    hairBlob(pc, 24, 13 + b, 10, 6, MAIN, (x, y) => y > 14 + b && x > 18);
    hairBlob(pc, 17, 16 + b, 3, 4, SHADE, none); // costeleta
    for (let x = 19; x < 32; x++) pc.set(x, 14 + b + (x % 3 === 0 ? 1 : 0), MAIN); // franja
    pc.rect(20, 9 + b, 6, 1, 0xffffff);
  },
  curly: (pc, _x, _y, p, back) => {
    const b = p.bob;
    const mask = back ? (_x: number, y: number) => y > 24 + b : (x: number, y: number) => faceMask(x, y, b) || y > 23 + b;
    hairBlob(pc, 24, 14 + b, 12, 10, SHADE, mask);
    for (const [dx, dy] of [[-10, -4], [-6, -9], [0, -11], [6, -9], [10, -4], [12, 2], [-12, 2]]) {
      hairBlob(pc, 24 + dx, 14 + b + dy, 3.5, 3.5, MAIN, mask);
    }
    hairBlob(pc, 22, 9 + b, 7, 4, MAIN, mask);
  },
  long: (pc, _x, _y, p, back) => {
    const b = p.bob;
    if (back) {
      hairBlob(pc, 24, 15 + b, 10, 9, MAIN, () => false);
      pc.rect(14, 18 + b, 20, 15, MAIN);
      pc.rect(16, 30 + b, 16, 4, SHADE);
      return;
    }
    // risca lateral: franja cai para a esquerda — assimétrico de propósito,
    // para evidenciar o limite do espelhamento SE->SW.
    hairBlob(pc, 24, 13 + b, 10, 6, MAIN, (x, y) => y > 13 + b && x > 21);
    hairBlob(pc, 19, 15 + b, 5, 5, MAIN, (x, y) => faceMask(x, y, b));
    pc.rect(14, 16 + b, 4, 14, MAIN); // mecha lateral sobre o ombro
    pc.rect(14, 28 + b, 4, 2, SHADE);
    pc.rect(29, 9 + b, 1, 1, 0xffffff);
    pc.set(28, 10 + b, SHADE);
  },
};

const hairBack: Record<string, Painter> = {
  short: () => {},
  curly: (pc, _x, _y, p, back) => {
    if (back) return;
    hairBlob(pc, 23, 18 + p.bob, 12, 8, DEEP, () => false); // volume atrás da cabeça
  },
  long: (pc, _x, _y, p, back) => {
    if (back) return;
    pc.rect(16, 16 + p.bob, 18, 18, DEEP); // cabelo atrás das costas, visível nas laterais
  },
};

// ---------- roupa ----------

const top: Record<string, Painter> = {
  tee: (pc, _x, _y, p, back) => {
    const b = p.bob;
    pc.rect(16, 28 + b, 16, 17, MAIN);
    pc.rect(28, 29 + b, 4, 16, SHADE); // lado em sombra
    for (const s of ['L', 'R'] as const) pc.rect(s === 'L' ? 12 : 32, armY(s, p) - 1, 5, 6, s === 'L' ? MAIN : SHADE);
    if (!back) {
      pc.rect(21, 28 + b, 6, 1, DEEP); // gola
      pc.rect(22, 33 + b, 6, 4, SHADE); // estampa
    }
  },
  hoodie: (pc, _x, _y, p, back) => {
    const b = p.bob;
    pc.rect(15, 28 + b, 18, 18, MAIN);
    pc.rect(29, 29 + b, 4, 17, SHADE);
    for (const s of ['L', 'R'] as const) {
      const x = s === 'L' ? 12 : 32;
      pc.rect(x, armY(s, p) - 1, 5, 15, s === 'L' ? MAIN : SHADE);
      pc.rect(x, armY(s, p) + 13, 5, 1, DEEP); // punho
    }
    if (back) {
      pc.rect(18, 26 + b, 12, 8, SHADE); // capuz nas costas
      pc.rect(19, 33 + b, 10, 1, DEEP);
    } else {
      pc.rect(17, 26 + b, 14, 3, SHADE); // capuz dobrado
      pc.set(22, 29 + b, DEEP); pc.set(22, 30 + b, DEEP); // cordões
      pc.set(26, 29 + b, DEEP); pc.set(26, 30 + b, DEEP);
      pc.rect(19, 38 + b, 10, 4, SHADE); // bolso
    }
  },
};

// Parte de baixo pré-colorida (não recebe tint): demonstra que camadas
// podem misturar as duas estratégias.
const DENIM = 0x34466a;
const DENIM_SHADE = 0x26324d;
const SHOE = 0xf4e9d7;
const SOLE = 0x8d8275;

const bottom: Painter = (pc, _x, _y, p) => {
  pc.rect(17, 44, 14, 4, DENIM);
  for (const s of ['L', 'R'] as const) {
    const l = leg(s, p);
    pc.rect(l.x, 46, 4, l.bottom - 46 - 3, s === 'L' ? DENIM : DENIM_SHADE);
    pc.rect(l.x - 1, l.bottom - 3, 6, 2, SHOE);
    pc.rect(l.x - 1, l.bottom - 1, 6, 1, SOLE);
  }
};

// ---------- API ----------

export type LayerSheets = Record<string, PixelCanvas>;

/** Gera todas as sheets: body, bottom, top:<estilo>, hairBack:<estilo>, hairFront:<estilo>. */
export function avatarSheets(): LayerSheets {
  const out: LayerSheets = { body: sheet(body), bottom: sheet(bottom) };
  for (const [k, fn] of Object.entries(top)) out[`top:${k}`] = sheet(fn);
  for (const [k, fn] of Object.entries(hairFront)) out[`hairFront:${k}`] = sheet(fn);
  for (const [k, fn] of Object.entries(hairBack)) out[`hairBack:${k}`] = sheet(fn, false);
  return out;
}

/** Sombra elíptica no chão (com alpha), sob os pés. */
export function shadowCanvas(): PixelCanvas {
  const pc = new PixelCanvas(28, 10);
  pc.ellipse(14, 5, 13, 4.5, 0x000000, 90);
  return pc;
}
