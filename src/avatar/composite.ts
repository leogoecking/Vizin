// Composição em CPU (pura, sem DOM) de avatares de catálogos PNG indexados:
// recolore cada sheet pelas rampas escolhidas e empilha as camadas resolvidas.
// Usada pelo editor (preview ampliado e retrato), pelos testes e pelas pranchas.
import type { DecodedImage } from './png';
import { applyRecolor, recolorMap, type PaletteSpec } from './palette';
import type { ColorChannel, ResolvedLayer } from './types';

export interface Rgba {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** Chave de cache de uma sheet recolorida: sheet + cores dos canais que ela usa. */
export function recolorKey(sheet: string, recolor?: ResolvedLayer['recolor']): string {
  if (!recolor) return sheet;
  const parts = (Object.keys(recolor) as ColorChannel[]).sort().map((ch) => `${ch}=${recolor[ch]!.toUpperCase()}`);
  return parts.length ? `${sheet}|${parts.join(',')}` : sheet;
}

/** Cache de sheets recoloridas (o editor reaproveita ao girar e animar). */
export class RecolorCache {
  private readonly map = new Map<string, Uint8ClampedArray>();
  constructor(private readonly spec: PaletteSpec, private readonly limit = 256) {}

  get(sheet: string, img: DecodedImage, recolor?: ResolvedLayer['recolor']): Uint8ClampedArray {
    if (!recolor || !Object.keys(recolor).length) return img.rgba;
    const key = recolorKey(sheet, recolor);
    let out = this.map.get(key);
    if (!out) {
      const channels = Object.keys(recolor) as ColorChannel[];
      out = applyRecolor(img.rgba, recolorMap(this.spec, channels, recolor));
      if (this.map.size >= this.limit) this.map.delete(this.map.keys().next().value!);
      this.map.set(key, out);
    }
    return out;
  }

  get size(): number {
    return this.map.size;
  }
}

/**
 * Empilha as camadas de um quadro. `col` e `row` escolhem a célula da sheet
 * (retratos: uma célula do tamanho da imagem). `light` multiplica o resultado (0xRRGGBB).
 */
export function composite(
  layers: ResolvedLayer[],
  sheets: Map<string, DecodedImage>,
  cache: RecolorCache,
  cell: { width: number; height: number },
  col = 0,
  light = 0xffffff,
): Rgba {
  const { width: W, height: H } = cell;
  const out = new Uint8ClampedArray(W * H * 4);
  const lr = (light >> 16) & 255, lg = (light >> 8) & 255, lb = light & 255;
  for (const L of layers) {
    const img = sheets.get(L.sheet);
    if (!img) throw new Error(`Sheet ausente: ${L.sheet}`);
    const px = cache.get(L.sheet, img, L.recolor);
    const ox = col * W;
    const oy = L.row * H;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const sx = ox + (L.mirror ? W - 1 - x : x);
        const s = ((oy + y) * img.width + sx) * 4;
        const a = px[s + 3];
        if (a === 0) continue;
        const d = (y * W + x) * 4;
        if (a === 255) {
          out[d] = px[s]; out[d + 1] = px[s + 1]; out[d + 2] = px[s + 2]; out[d + 3] = 255;
        } else {
          const k = a / 255;
          const da = out[d + 3] / 255;
          const oa = k + da * (1 - k);
          for (let c = 0; c < 3; c++) out[d + c] = (px[s + c] * k + out[d + c] * da * (1 - k)) / (oa || 1);
          out[d + 3] = oa * 255;
        }
      }
    }
  }
  if (light !== 0xffffff) {
    for (let i = 0; i < out.length; i += 4) {
      out[i] = (out[i] * lr) / 255; out[i + 1] = (out[i + 1] * lg) / 255; out[i + 2] = (out[i + 2] * lb) / 255;
    }
  }
  return { width: W, height: H, rgba: out };
}
