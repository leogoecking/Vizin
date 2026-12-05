// Carrega as PNGs do catálogo de produção no Node (ferramentas e testes).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { decodePNG, type DecodedImage } from '../../src/avatar/png';
import { catalog, requiredSheets, requiredPortraits } from '../../src/avatar/outfit';
import type { PaletteSpec } from '../../src/avatar/palette';

export const ROOT = 'assets/avatar';
export const palettes = JSON.parse(readFileSync(join(ROOT, 'palettes.json'), 'utf8')) as PaletteSpec;

export const loadPNG = (path: string): DecodedImage => decodePNG(new Uint8Array(readFileSync(path)), (b) => new Uint8Array(inflateSync(b)));

export function loadUrbanSheets(body = 'urban'): Map<string, DecodedImage> {
  const out = new Map<string, DecodedImage>();
  const ids = [...requiredSheets(body, catalog).map((s) => s.sheet), ...requiredPortraits(body, catalog).map((s) => s.sheet)];
  for (const id of ids) {
    const p = join(ROOT, `${id}.png`);
    if (existsSync(p)) out.set(id, loadPNG(p));
  }
  return out;
}
