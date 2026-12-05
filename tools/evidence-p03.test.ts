// Pranchas de evidência da P0.3 (docs/evidence/p0.3). Uso: npm run evidence:p03
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodePNG } from './png';
import { equip, resolveLayers, resolvePortraitLayers } from '../src/avatar/outfit';
import { defaultLook } from '../src/avatar/looks';
import { composite, RecolorCache, type Rgba } from '../src/avatar/composite';
import { hexToNum, keysOf } from '../src/avatar/palette';
import { loadUrbanSheets, palettes } from './art/load';
import { AMBIENT, AMBIENT_P02, LEGIBILITY_FLOOR } from '../src/render/art/palette';
import type { Dir, Look } from '../src/avatar/types';

const OUT = 'docs/evidence/p0.3';
const BG = 0x2a3044;
const sheets = loadUrbanSheets();
const cache = new RecolorCache(palettes, 1024);

class Board {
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

function looks(): Look[] {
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
const frame = (l: Look, d: Dir, col: number, light = 0xffffff) => composite(resolveLayers(l, d), sheets, cache, { width: 48, height: 64 }, col, light);
const portrait = (l: Look) => composite(resolvePortraitLayers(l), sheets, cache, { width: 96, height: 96 });

test('pranchas P0.3', () => {
  mkdirSync(OUT, { recursive: true });
  const L = looks();
  const dirs: Dir[] = ['SE', 'SW', 'NE', 'NW'];

  // 1) 3 looks × 4 direções × 6 quadros (idle0, idle1, walk0–3), 3×
  const K = 3;
  const b1 = new Board(6 * 48 * K, L.length * 4 * 64 * K);
  L.forEach((l, li) => dirs.forEach((d, di) => { for (let c = 0; c < 6; c++) b1.blit(frame(l, d, c), c * 48 * K, (li * 4 + di) * 64 * K, K); }));
  b1.save('sprites-urban-direcoes-quadros-3x.png');

  // 2) sprite × retrato: mesmos atributos (pele, cabelo, expressão, acessórios)
  const b2 = new Board(L.length * (48 * 3 + 96 * 2 + 40) + 20, 96 * 2 + 40);
  L.forEach((l, i) => {
    const x = 20 + i * (48 * 3 + 96 * 2 + 40);
    b2.blit(frame(l, 'SE', 0), x, 20, 3);
    b2.blit(portrait(l), x + 48 * 3 + 10, 20, 2);
  });
  b2.save('retrato-vs-sprite.png');

  // 3) paleta indexada × multiply (moletom em 7 cores)
  const colors = ['#E88B80', '#B6EF99', '#76CED4', '#F2F2F2', '#F4E9D7', '#252B35', '#8B6FB0'];
  const hoodieOnly = (l: Look) => resolveLayers(l, 'SE').filter((x) => x.layer === 'top');
  const keyBase = hexToNum(keysOf(palettes, 'primary')[1]);
  const lumOf = (n: number) => 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  const b3 = new Board(colors.length * 48 * 3 + 20, 2 * 64 * 3 + 30);
  colors.forEach((c, i) => {
    const l = defaultLook();
    l.items.top!.colors = { primary: c, secondary: '#F4E9D7' };
    const ind = composite(hoodieOnly(l), sheets, cache, { width: 48, height: 64 }, 0);
    // multiply: arte em tons de cinza (base da chave = branco) × cor escolhida
    const key = composite(hoodieOnly(defaultLook()), sheets, cache, { width: 48, height: 64 }, 0);
    const t = hexToNum(c);
    const mul = { ...key, rgba: new Uint8ClampedArray(key.rgba) };
    const primaryKeys = new Set(keysOf(palettes, 'primary').map(hexToNum));
    for (let p = 0; p < mul.rgba.length; p += 4) {
      const n = (mul.rgba[p] << 16) | (mul.rgba[p + 1] << 8) | mul.rgba[p + 2];
      if (!mul.rgba[p + 3] || !primaryKeys.has(n)) continue;
      const g = Math.min(1, lumOf(n) / lumOf(keyBase));
      mul.rgba[p] = (t >> 16) * g; mul.rgba[p + 1] = ((t >> 8) & 255) * g; mul.rgba[p + 2] = (t & 255) * g;
    }
    b3.blit(ind, 10 + i * 48 * 3, 10, 3);
    b3.blit(mul, 10 + i * 48 * 3, 20 + 64 * 3, 3);
  });
  b3.save('indexada-vs-multiply.png');

  // 4) rampas de paleta (cada linha: luz, base, sombra, profunda [, rim])
  const S = 16;
  const tables = Object.entries(palettes.ramps);
  const rows = tables.reduce((n, [, t]) => n + Object.keys(t).length + 1, 0);
  const b4 = new Board(6 * S + 8, rows * S + 8);
  let y = 4;
  for (const [, t] of tables) {
    for (const ramp of Object.values(t)) { ramp.forEach((h, i) => b4.rect(4 + i * S, y, S - 2, S - 2, hexToNum(h))); y += S; }
    y += S;
  }
  b4.save('rampas-paletas.png');

  // 5) luz: dia, noite P0.3 (ambiente #6A789E + piso de legibilidade) e ambiente histórico P0.2
  const lights = [0xffffff, LEGIBILITY_FLOOR, AMBIENT, AMBIENT_P02];
  const b5 = new Board(L.length * lights.length * 48 * 3 + 20, 64 * 3 + 20, 0x1a2032);
  L.forEach((l, li) => lights.forEach((li2, k) => b5.blit(frame(l, 'SE', 0, li2), 10 + (li * lights.length + k) * 48 * 3, 10, 3)));
  b5.save('luz-dia-noite.png');

  // 6) 1× (escala real do mundo) com todas as combinações de cor de uma peça
  const clothing = palettes.ramps.clothing;
  const bases = Object.keys(clothing);
  const b6 = new Board(bases.length * 48 + 8, 64 * 2 + 8);
  bases.forEach((c, i) => {
    const l = equip(defaultLook(), 'torso.crossbody').look;
    l.items.top!.colors = { primary: c, secondary: '#F4E9D7' };
    l.items.torso!.colors = { primary: bases[(i + 3) % bases.length], secondary: '#252B35' };
    b6.blit(frame(l, 'SE', 0), 4 + i * 48, 4);
    b6.blit(frame(l, 'NW', 2), 4 + i * 48, 68);
  });
  b6.save('cores-1x.png');
});
