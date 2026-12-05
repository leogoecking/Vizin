// Pranchas de revisão (ferramenta): junta canvases numa imagem ampliada.
import { PixelCanvas } from '../../../src/render/art/pixel';

export function board(items: PixelCanvas[], scale = 3, bg = 0x2a3346, gap = 6): PixelCanvas {
  const W = items.reduce((s, c) => s + c.width + gap, gap);
  const H = Math.max(...items.map((c) => c.height)) + gap * 2;
  const out = new PixelCanvas(W * scale, H * scale);
  for (let i = 0; i < out.data.length; i += 4) { out.data[i] = (bg >> 16) & 255; out.data[i + 1] = (bg >> 8) & 255; out.data[i + 2] = bg & 255; out.data[i + 3] = 255; }
  let x0 = gap;
  for (const c of items) {
    const y0 = H - gap - c.height;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const s = (y * c.width + x) * 4;
      const a = c.data[s + 3] / 255;
      if (!a) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const d = (((y0 + y) * scale + dy) * out.width + (x0 + x) * scale + dx) * 4;
        for (let k = 0; k < 3; k++) out.data[d + k] = Math.round(c.data[s + k] * a + out.data[d + k] * (1 - a));
      }
    }
    x0 += c.width + gap;
  }
  return out;
}
