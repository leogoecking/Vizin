// As três propostas de corpo da P0.2 e o cálculo dos pontos de ancoragem.
// Quadro 48×64, origem no canto superior esquerdo, pivô (24, 62) = pés no chão.
// Todas as coordenadas abaixo são da vista de frente (SE), sem espelhamento.

export type EyeStyle = 'big' | 'small' | 'block' | 'expressive';
export type OutlineStyle = 'dark' | 'selout' | 'bold';

export interface BodySpec {
  id: string;
  head: { cy: number; rx: number; ry: number };
  neck: { w: number };
  shoulderY: number;
  shoulderHW: number; // meia largura nos ombros
  waistHW: number;
  hipY: number;
  hipHW: number;
  legs: { xl: number; xr: number; w: number };
  arms: { w: number; len: number; hand: number; gap: number };
  faceShift: number; // deslocamento do rosto na direção do olhar (3/4)
  eyes: EyeStyle;
  outline: OutlineStyle;
  /** Rampa em cinza para tint: principal, sombra, sombra profunda. */
  tones: [number, number, number];
  shoeH: number;
  /** Folga das roupas em px (C = oversized). */
  ease: number;
  /** Usa os pintores refinados da P0.2.1 (volume, 3/4, brilho de cabelo). A, B e C ficam como na P0.2. */
  refined?: boolean;
}

export const BODY_SPECS: Record<string, BodySpec> = {
  // A — Compacta Expressiva: cabeça grande (~1:2,9), rosto com olhos grandes, leitura imediata.
  a: {
    id: 'a', head: { cy: 18, rx: 9.5, ry: 9 }, neck: { w: 6 },
    shoulderY: 29, shoulderHW: 8, waistHW: 7, hipY: 44, hipHW: 7,
    legs: { xl: 19, xr: 25, w: 4 }, arms: { w: 3, len: 13, hand: 2, gap: 0 },
    faceShift: 2, eyes: 'big', outline: 'dark', tones: [0xffffff, 0xc4c4c4, 0x8c8c8c], shoeH: 3, ease: 0,
  },
  // B — Esguia Fashion: cabeça menor (~1:4), pernas longas, cintura marcada, contorno colorido (sel-out).
  b: {
    id: 'b', head: { cy: 14, rx: 6.5, ry: 7 }, neck: { w: 3 },
    shoulderY: 22, shoulderHW: 7, waistHW: 5, hipY: 37, hipHW: 6,
    legs: { xl: 20, xr: 25, w: 3 }, arms: { w: 2, len: 15, hand: 2, gap: 1 },
    faceShift: 1, eyes: 'small', outline: 'selout', tones: [0xffffff, 0xd4d4d4, 0xa2a2a2], shoeH: 2, ease: 0,
  },
  // C — Gráfica Street: corpo robusto, ombros largos, roupas oversized, contorno preto forte e sombra chapada.
  c: {
    id: 'c', head: { cy: 17, rx: 8.5, ry: 8 }, neck: { w: 6 },
    shoulderY: 27, shoulderHW: 10, waistHW: 9, hipY: 43, hipHW: 8,
    legs: { xl: 18, xr: 25, w: 5 }, arms: { w: 4, len: 13, hand: 3, gap: 0 },
    faceShift: 2, eyes: 'block', outline: 'bold', tones: [0xffffff, 0xcdcdcd, 0x8a8a8a], shoeH: 4, ease: 2,
  },
  // D — Urban Fashion (P0.2.1): proporções de B um pouco mais compactas (~1:3,6), rosto expressivo
  // de A em 3/4, streetwear de C com ombros contidos, contorno escuro neutro.
  d: {
    id: 'd', head: { cy: 15, rx: 7.5, ry: 7.5 }, neck: { w: 4 },
    shoulderY: 24, shoulderHW: 7, waistHW: 5, hipY: 39, hipHW: 6,
    legs: { xl: 19, xr: 25, w: 4 }, arms: { w: 3, len: 14, hand: 2, gap: 0 },
    faceShift: 2, eyes: 'expressive', outline: 'dark', tones: [0xffffff, 0xcccccc, 0x959595], shoeH: 3, ease: 1,
    refined: true,
  },
};

export interface Pose {
  bob: number;
  legL: number; // -1 recuada/erguida · 0 · 1 à frente
  legR: number;
  armL: number;
  armR: number;
}

export const POSES: Pose[] = [
  { bob: 0, legL: 0, legR: 0, armL: 0, armR: 0 }, // idle0
  { bob: 1, legL: 0, legR: 0, armL: 0, armR: 0 }, // idle1
  { bob: 0, legL: 1, legR: -1, armL: -1, armR: 1 }, // walk0
  { bob: -1, legL: 0, legR: 0, armL: 0, armR: 0 }, // walk1
  { bob: 0, legL: -1, legR: 1, armL: 1, armR: -1 }, // walk2
  { bob: -1, legL: 0, legR: 0, armL: 0, armR: 0 }, // walk3
];

export interface Rect { x: number; y: number; w: number; h: number }

/** Pontos de ancoragem de um quadro, já em coordenadas de tela (espelhadas se for o caso). */
export interface Anchors {
  front: boolean;
  mirror: boolean;
  bob: number;
  head: { cx: number; cy: number; rx: number; ry: number };
  face: { cx: number; eyeY: number }; // centro do rosto (só vista de frente)
  capY: number; // linha inferior de bonés
  shoulderY: number;
  hipY: number;
  /** Meia largura do tronco na linha y (com folga extra opcional). */
  torsoHW(y: number, extra?: number): number;
  torsoCX: number;
  legs: Array<Rect & { step: number }>; // [esquerda, direita] na tela
  arms: Rect[]; // [esquerda, direita] na tela, sem a mão
  hands: Rect[];
  footY: number;
  /** Converte x da vista sem espelho para a tela. */
  X(x: number, w?: number): number;
}

/** Última linha sólida dos pés = FOOT_Y - 1; o contorno ocupa a linha 61, logo acima do pivô (y = 62). */
export const FOOT_Y = 61;

export function anchors(s: BodySpec, p: Pose, front: boolean, mirror: boolean): Anchors {
  const X = (x: number, w = 0) => (mirror ? 48 - x - w : x);
  const b = p.bob;
  const legRect = (side: 'L' | 'R') => {
    const step = side === 'L' ? p.legL : p.legR;
    const x = (side === 'L' ? s.legs.xl : s.legs.xr) + step;
    const bottom = FOOT_Y - (step < 0 ? 2 : 0);
    return { x: X(x, s.legs.w), y: s.hipY, w: s.legs.w, h: bottom - s.hipY, step };
  };
  const armRect = (side: 'L' | 'R') => {
    const sw = side === 'L' ? p.armL : p.armR;
    const x = side === 'L' ? 24 - s.shoulderHW - s.arms.w - s.arms.gap : 24 + s.shoulderHW + s.arms.gap;
    return { x: X(x, s.arms.w), y: s.shoulderY + 1 + b + sw, w: s.arms.w, h: s.arms.len };
  };
  const legs = [legRect('L'), legRect('R')];
  const arms = [armRect('L'), armRect('R')];
  const torsoHW = (y: number, extra = 0) => {
    const t = (y - (s.shoulderY + b)) / Math.max(1, s.hipY - s.shoulderY);
    const mid = 0.55;
    const hw = t < mid
      ? s.shoulderHW + (s.waistHW - s.shoulderHW) * (t / mid)
      : s.waistHW + (s.hipHW - s.waistHW) * ((t - mid) / (1 - mid));
    return hw + extra;
  };
  const shift = front ? s.faceShift : 0;
  return {
    front, mirror, bob: b,
    head: { cx: mirror ? 48 - 24 : 24, cy: s.head.cy + b, rx: s.head.rx, ry: s.head.ry },
    face: { cx: mirror ? 24 - shift : 24 + shift, eyeY: Math.round(s.head.cy + b + s.head.ry * 0.12) },
    capY: Math.round(s.head.cy + b - s.head.ry * 0.25),
    shoulderY: s.shoulderY + b,
    hipY: s.hipY,
    torsoHW, torsoCX: 24,
    legs, arms,
    hands: arms.map((a) => ({ x: a.x, y: a.y + a.h, w: a.w, h: s.arms.hand })),
    footY: FOOT_Y,
    X,
  };
}
