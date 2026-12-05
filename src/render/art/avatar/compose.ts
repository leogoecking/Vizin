// Composição de um avatar em um quadro (sem DOM), aplicando tint e espelhamento
// exatamente como o renderizador: usado para exportar pranchas e para testes.
import { PixelCanvas } from '../pixel';
import { resolveLayers } from '../../../avatar/outfit';
import type { Dir, Look } from '../../../avatar/types';
import { FRAME_H, FRAME_W } from './sheets';

export function composeFrame(sheets: Map<string, PixelCanvas>, look: Look, dir: Dir, col: number, light = 0xffffff): PixelCanvas {
  const out = new PixelCanvas(FRAME_W, FRAME_H);
  for (const L of resolveLayers(look, dir)) {
    const sheet = sheets.get(L.sheet);
    if (!sheet) throw new Error(`Sheet ausente: ${L.sheet}`);
    const tint = L.tint ? parseInt(L.tint.slice(1), 16) : 0xffffff;
    const t = [(tint >> 16) & 255, (tint >> 8) & 255, tint & 255].map((v, i) => (v * ((light >> (16 - i * 8)) & 255)) / 255);
    for (let y = 0; y < FRAME_H; y++) {
      for (let x = 0; x < FRAME_W; x++) {
        const sx = L.mirror ? FRAME_W - 1 - x : x;
        const [r, g, b, a] = sheet.get(col * FRAME_W + sx, L.row * FRAME_H + y);
        if (a === 0) continue;
        const c = (Math.round((r * t[0]) / 255) << 16) | (Math.round((g * t[1]) / 255) << 8) | Math.round((b * t[2]) / 255);
        out.set(x, y, c, a);
      }
    }
  }
  return out;
}

/** Ampliação por vizinho mais próximo (fator inteiro). */
export function upscale(src: PixelCanvas, k: number): PixelCanvas {
  const out = new PixelCanvas(src.width * k, src.height * k);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const [r, g, b, a] = src.get(Math.floor(x / k), Math.floor(y / k));
      if (a) out.set(x, y, (r << 16) | (g << 8) | b, a);
    }
  }
  return out;
}
