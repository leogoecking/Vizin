// Pranchas de evidência da P1.5b (docs/evidence/p1.5b). Uso: npm run evidence:p15b
// - poses.png: três looks × 4 direções × as 10 colunas (idle, caminhada, sit, sitLow), com luz
//   do dia e noturna (com o piso de legibilidade);
// - pecas.png: cada peça do catálogo sozinha, nas 4 colunas sentadas e nas 4 direções;
// - peles.png: os 8 tons de pele do catálogo sentados (sit e sitLow), de frente e de costas.
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodePNG } from './png';
import { catalog, equip, resolveLayers } from '../src/avatar/outfit';
import { defaultLook } from '../src/avatar/looks';
import { composite, RecolorCache, type Rgba } from '../src/avatar/composite';
import { loadUrbanSheets, palettes } from './art/load';
import { AMBIENT, LEGIBILITY_FLOOR } from '../src/render/art/palette';
import type { Dir, Look } from '../src/avatar/types';

const OUT = 'docs/evidence/p1.5b';
const BG = 0x2a3044;
const sheets = loadUrbanSheets();
const cache = new RecolorCache(palettes, 2048);
const DIRS: Dir[] = ['SE', 'SW', 'NE', 'NW'];
const COLS = catalog.frame.columns;

export class Board {
  px: Uint8ClampedArray;
  constructor(readonly w: number, readonly h: number, bg = BG) {
    this.px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < this.px.length; i += 4) { this.px[i] = bg >> 16; this.px[i + 1] = (bg >> 8) & 255; this.px[i + 2] = bg & 255; this.px[i + 3] = 255; }
  }
  blit(img: Rgba, ox: number, oy: number, k = 1) {
    for (let y = 0; y < img.height * k; y++) for (let x = 0; x < img.width * k; x++) {
      const s = (Math.floor(y / k) * img.width + Math.floor(x / k)) * 4;
      const a = img.rgba[s + 3];
      if (!a) continue;
      const d = ((oy + y) * this.w + ox + x) * 4;
      for (let c = 0; c < 3; c++) this.px[d + c] = (img.rgba[s + c] * a + this.px[d + c] * (255 - a)) / 255;
    }
  }
  rect(x: number, y: number, w: number, h: number, c: number) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const d = (j * this.w + i) * 4;
      this.px[d] = c >> 16; this.px[d + 1] = (c >> 8) & 255; this.px[d + 2] = c & 255;
    }
  }
  save(name: string) { writeFileSync(`${OUT}/${name}`, encodePNG(this.w, this.h, this.px)); }
}

export function looks(): Look[] {
  const out: Look[] = [defaultLook()];
  let l = defaultLook();
  for (const id of ['hair.curly', 'top.jacket', 'bottom.joggers', 'face.glasses', 'torso.crossbody']) l = equip(l, id).look;
  out.push({ ...l, skin: '#F6D7C3', hairColor: '#D9A55B', expression: 'happy' });
  let m = equip(defaultLook(), 'head.cap').look;
  m = equip(m, 'torso.crossbody').look;
  m.items.top!.colors = { primary: '#B6EF99', secondary: '#252B35' };
  out.push({ ...m, skin: '#4A2C1E', hairColor: '#1E1612', expression: 'surprised' });
  return out;
}
const lit = (c: number) => { const ch = (s: number) => Math.max((c >> s) & 255, (LEGIBILITY_FLOOR >> s) & 255); return (ch(16) << 16) | (ch(8) << 8) | ch(0); };
export const frame = (l: Look, d: Dir, col: number, light = 0xffffff) => composite(resolveLayers(l, d), sheets, cache, { width: 48, height: 64 }, col, light);

test('pranchas P1.5b — avatar', () => {
  mkdirSync(OUT, { recursive: true });
  const K = 3, CW = 48 * K + 6, CH = 64 * K + 6;
  const L = looks();
  // poses.png: por look, 4 linhas (direções) × 10 colunas; dia à esquerda, noite à direita
  const b = new Board(CW * COLS.length * 2 + 30, L.length * DIRS.length * CH + 20);
  L.forEach((l, li) => DIRS.forEach((d, di) => COLS.forEach((_, c) => {
    const y = 10 + (li * DIRS.length + di) * CH;
    b.blit(frame(l, d, c), 10 + c * CW, y, K);
    b.blit(frame(l, d, c, lit(AMBIENT)), 20 + (COLS.length + c) * CW, y, K);
  })));
  b.save('poses.png');

  // pecas.png: cada item sozinho (sobre o corpo, para dar referência) nas colunas sentadas
  const sitCols = COLS.map((n, i) => [n, i] as const).filter(([n]) => n.startsWith('sit')).map(([, i]) => i);
  const items = catalog.items;
  const p = new Board(CW * sitCols.length * DIRS.length + 30, items.length * CH + 20);
  items.forEach((it, ii) => {
    const look = equip(defaultLook(), it.id).look;
    DIRS.forEach((d, di) => sitCols.forEach((c, ci) => p.blit(frame(look, d, c), 10 + (di * sitCols.length + ci) * CW + di * 4, 10 + ii * CH, K)));
  });
  p.save('pecas.png');

  // peles.png: 8 tons, sit e sitLow, SE e NE
  const skins = catalog.palettes.skin;
  const s = new Board(CW * skins.length + 20, CH * 4 + 20);
  const picks: Array<[Dir, number]> = [['SE', COLS.indexOf('sit0')], ['SE', COLS.indexOf('sitLow0')], ['NE', COLS.indexOf('sit0')], ['NE', COLS.indexOf('sitLow0')]];
  skins.forEach((sk, i) => picks.forEach(([d, c], r) => s.blit(frame({ ...defaultLook(), skin: sk }, d, c, lit(AMBIENT)), 10 + i * CW, 10 + r * CH, K)));
  s.save('peles.png');
});
