// Carregamento no navegador dos assets PNG do catálogo de produção.
// As PNGs viram URLs com hash no build (import.meta.glob); a decodificação usa
// o decodificador próprio (src/avatar/png.ts) + DecompressionStream nativo, e
// não createImageBitmap/canvas, para ler as cores-chave exatas (sem gestão de
// cor nem pré-multiplicação de alfa alterando os valores).
import { decodePNGAsync, type DecodedImage } from '../avatar/png';
import { catalog, requiredPortraits, requiredSheets } from '../avatar/outfit';
import type { PaletteSpec } from '../avatar/palette';
import type { Catalog } from '../avatar/types';
import palettesJson from '../../assets/avatar/palettes.json';

const URLS = import.meta.glob('../../assets/avatar/**/*.png', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export const palettes = palettesJson as PaletteSpec;

export interface AvatarAssets {
  /** Sheets e retratos decodificados por id ("urban/body", "urban/portrait/body"). */
  images: Map<string, DecodedImage>;
  palettes: PaletteSpec;
  bytes: number;
  ms: number;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function assetUrl(sheet: string): string | undefined {
  return URLS[`../../assets/avatar/${sheet}.png`];
}

export async function loadAvatarAssets(c: Catalog = catalog): Promise<AvatarAssets> {
  const t0 = performance.now();
  const ids = c.bodies.flatMap((b) => [...requiredSheets(b.id, c), ...requiredPortraits(b.id, c)].map((r) => r.sheet));
  let bytes = 0;
  const entries = await Promise.all(ids.map(async (id) => {
    const url = assetUrl(id);
    if (!url) throw new Error(`asset ausente no build: ${id}.png`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`falha ao carregar ${id}.png (${res.status})`);
    const buf = new Uint8Array(await res.arrayBuffer());
    bytes += buf.length;
    return [id, await decodePNGAsync(buf, inflate)] as const;
  }));
  return { images: new Map(entries), palettes, bytes, ms: performance.now() - t0 };
}

/** Copia RGBA para um canvas (texturas do PixiJS e preview do editor). */
export function rgbaToCanvas(rgba: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = height;
  cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return cv;
}
