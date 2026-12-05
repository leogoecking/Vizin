// Legenda dos mapas de pixels da arte "urban" (proposta D em PNG).
// Letras de canal viram as cores-chave da paleta indexada (degrau da rampa);
// as demais são cores fixas. '.' é transparente.
import type { ColorChannel } from '../../../src/avatar/types';

export type KeyRef = { channel: ColorChannel; step: number };

export const KEY_LETTERS: Record<string, KeyRef> = {
  // pele: luz, base, sombra, sombra profunda
  s: { channel: 'skin', step: 0 }, S: { channel: 'skin', step: 1 }, T: { channel: 'skin', step: 2 }, U: { channel: 'skin', step: 3 },
  // cabelo: luz, base, sombra, profunda, rim light
  W: { channel: 'hair', step: 0 }, A: { channel: 'hair', step: 1 }, B: { channel: 'hair', step: 2 }, C: { channel: 'hair', step: 3 }, R: { channel: 'hair', step: 4 },
  // cor primária
  o: { channel: 'primary', step: 0 }, O: { channel: 'primary', step: 1 }, P: { channel: 'primary', step: 2 }, Q: { channel: 'primary', step: 3 },
  // cor secundária
  x: { channel: 'secondary', step: 0 }, X: { channel: 'secondary', step: 1 }, Y: { channel: 'secondary', step: 2 }, Z: { channel: 'secondary', step: 3 },
};

export const FIXED: Record<string, number> = {
  K: 0x161b26, // contorno escuro neutro (Art Bible)
  E: 0x1d1a22, // olho
  w: 0xffffff, // brilho do olho
  i: 0x3a3346, // íris (parte baixa)
  b: 0x2a1d18, // sobrancelha
  m: 0x5a2630, // boca
  t: 0xb5525a, // língua
  p: 0xc86c5c, // bochecha
  g: 0x14161c, // armação dos óculos
  l: 0xcfeff2, // reflexo da lente
  j: 0x4a6496, J: 0x34466a, L: 0x27314f, M: 0x1a2238, // jeans
};

/** Um quadro-chave: linhas de caracteres a partir de (x0, y0) no quadro 48×64 (ou 96×96). */
export interface KeyFrame {
  x0: number;
  y0: number;
  rows: string[];
}

export const kf = (y0: number, rows: string[], x0 = 12): KeyFrame => ({ x0, y0, rows });

/** Espelha um quadro-chave no eixo vertical do quadro (x -> W-1-x). */
export function mirrorKF(f: KeyFrame, W = 48): KeyFrame {
  const width = Math.max(...f.rows.map((r) => r.length));
  return {
    x0: W - f.x0 - width,
    y0: f.y0,
    rows: f.rows.map((r) => [...r.padEnd(width, '.')].reverse().join('')),
  };
}

/** Sobrepõe quadros (os posteriores por cima, '.' não apaga). */
export function stack(...frames: KeyFrame[]): KeyFrame[] {
  return frames;
}
