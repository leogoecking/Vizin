// Gera os assets PNG reais da arte "urban" (proposta D) a partir dos mapas de
// pixels desenhados à mão em tools/art/urban/, mais o manifesto de origem/licença
// e as paletas indexadas. O pipeline de runtime lê só as PNGs + JSONs gerados.
// Uso: npm run art:build
import { test } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { encodeIndexedPNG } from '../png';
import { ramp } from './ramps';
import { FIXED, KEY_LETTERS, type KeyFrame } from './urban/legend';
import { BODY_NE, BODY_SE } from './urban/body';
import { EXPRESSIONS } from './urban/expressions';
import { CURLY_BACK_SE, CURLY_FRONT_NE, CURLY_FRONT_SE, SHORT_NE, SHORT_SE, SHORT_UNDER_HAT_NE, SHORT_UNDER_HAT_SE } from './urban/hair';
import { HOODIE_NE, HOODIE_SE, JACKET_NE, JACKET_SE } from './urban/tops';
import { JEANS_NE, JEANS_SE, JOGGERS_NE, JOGGERS_SE, SNEAKERS_NE, SNEAKERS_SE } from './urban/bottoms';
import { CAP_NE, CAP_SE, CROSSBODY_NE, CROSSBODY_NW, CROSSBODY_SE, CROSSBODY_SW, GLASSES_SE } from './urban/accessories';
import * as PT from './urban/portrait';
import * as SIT from './urban/sit';
import catalogJson from '../../assets/avatar/catalog.json';
import type { Catalog, ColorChannel, Dir } from '../../src/avatar/types';

const catalog = catalogJson as unknown as Catalog;
const ROOT = 'assets/avatar';
const BODY = 'urban';
const FW = 48;
const FH = 64;

// ---------- paletas indexadas ----------
const KIND: Record<string, 'skin' | 'hair' | 'clothing'> = { skin: 'skin', hair: 'hair', clothing: 'clothing' };
const palettes = {
  schema: 'vizin.palettes/0.1',
  channels: {
    skin: { palette: 'skin', steps: ['highlight', 'base', 'shade', 'deep'], key: '#A86B4A' },
    hair: { palette: 'hair', steps: ['highlight', 'base', 'shade', 'deep', 'rim'], key: '#3B2418' },
    primary: { palette: 'clothing', steps: ['highlight', 'base', 'shade', 'deep'], key: '#E88B80' },
    secondary: { palette: 'clothing', steps: ['highlight', 'base', 'shade', 'deep'], key: '#F4E9D7' },
  } as Record<ColorChannel, { palette: string; steps: string[]; key: string }>,
  ramps: Object.fromEntries(Object.entries(catalog.palettes).map(([name, bases]) =>
    [name, Object.fromEntries(bases.map((b) => [b.toUpperCase(), ramp(b, KIND[name])]))])),
};
const keyColor = (ch: ColorChannel, step: number) => {
  const c = palettes.channels[ch];
  return parseInt(palettes.ramps[c.palette][c.key][step].slice(1), 16);
};

function colorOf(ch: string): number | null {
  if (ch === '.' || ch === ' ') return null;
  const k = KEY_LETTERS[ch];
  if (k) return keyColor(k.channel, k.step);
  const f = FIXED[ch];
  if (f === undefined) throw new Error(`letra sem cor: '${ch}'`);
  return f;
}

type Img = { w: number; h: number; px: Uint8ClampedArray };
const img = (w: number, h: number): Img => ({ w, h, px: new Uint8ClampedArray(w * h * 4) });
function put(m: Img, x: number, y: number, c: number) {
  if (x < 0 || y < 0 || x >= m.w || y >= m.h) return;
  const i = (y * m.w + x) * 4;
  m.px[i] = (c >> 16) & 255; m.px[i + 1] = (c >> 8) & 255; m.px[i + 2] = c & 255; m.px[i + 3] = 255;
}
function render(frames: KeyFrame[], w: number, h: number): Img {
  const m = img(w, h);
  for (const f of frames) f.rows.forEach((row, j) => [...row].forEach((ch, i) => {
    const c = colorOf(ch);
    if (c !== null) put(m, f.x0 + i, f.y0 + j, c);
  }));
  return m;
}

// ---------- rig: quadros de idle/caminhada derivados do quadro-chave ----------
const POSES = [
  { bob: 0, legL: 0, legR: 0, armL: 0, armR: 0 },
  { bob: 1, legL: 0, legR: 0, armL: 0, armR: 0 },
  { bob: 0, legL: 1, legR: -1, armL: -1, armR: 1 },
  { bob: -1, legL: 0, legR: 0, armL: 0, armR: 0 },
  { bob: 0, legL: -1, legR: 1, armL: 1, armR: -1 },
  { bob: -1, legL: 0, legR: 0, armL: 0, armR: 0 },
];
const ARMS: Record<Dir, [number, number]> = { SE: [17, 31], NE: [16, 30], SW: [16, 30], NW: [17, 31] };

function deriveColumn(src: Img, dir: Dir, col: number): Img {
  const p = POSES[col];
  const out = img(FW, FH);
  const [armL, armR] = ARMS[dir];
  const moves: Array<[number, number, number, number, boolean]> = [];
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const i = (y * FW + x) * 4;
    if (src.px[i + 3] === 0) continue;
    let dx = 0, dy = 0, late = false;
    if (y <= 41) {
      dy = p.bob;
      if (y >= 25 && x <= armL) dy += p.armL;
      if (y >= 25 && x >= armR) dy += p.armR;
    } else if (y >= 45) {
      const step = x <= 23 ? p.legL : p.legR;
      dx = step;
      if (step < 0 && y >= 50) { dy = -2; late = true; }
    }
    moves.push([x, y, dx, dy, late]);
  }
  for (const pass of [false, true]) for (const [x, y, dx, dy, late] of moves) {
    if (late !== pass) continue;
    const s = (y * FW + x) * 4;
    const d = ((y + dy) * FW + x + dx) * 4;
    if (x + dx < 0 || x + dx >= FW || y + dy < 0 || y + dy >= FH) continue;
    out.px.set(src.px.subarray(s, s + 4), d);
  }
  return out;
}

// ---------- P1.5b: colunas sentadas (sit0, sit1, sitLow0, sitLow1) ----------
// Cabeça, tronco, braços e acessórios: os pixels do quadro-chave em pé, intactos (y < LOWER_FROM
// nas peças com parte de baixo própria; todos nas demais, que não descem da cintura). Respiração:
// o mesmo +1 px de `idle1` acima da cintura. Quadril, pernas e pés: a arte sentada de SIT.
type Lower = Partial<Record<Dir, KeyFrame[]>>;
type Sitting = { sit: Lower; sitLow: Lower; keepFrom: number };
const SIT_COLS: Array<{ pose: SIT.SitPose; bob: number }> = [
  { pose: 'sit', bob: 0 }, { pose: 'sit', bob: 1 }, { pose: 'sitLow', bob: 0 }, { pose: 'sitLow', bob: 1 },
];
export const COLUMNS = 6 + SIT_COLS.length;

function sitColumn(key: Img, lower: KeyFrame[] | undefined, keepFrom: number, bob: number): Img {
  const out = img(FW, FH);
  for (let y = 0; y < Math.min(keepFrom, FH); y++) for (let x = 0; x < FW; x++) {
    const i = (y * FW + x) * 4;
    if (key.px[i + 3] === 0) continue;
    const ty = y <= 41 ? y + bob : y;
    if (ty >= FH) continue;
    out.px.set(key.px.subarray(i, i + 4), (ty * FW + x) * 4);
  }
  if (lower) {
    const l = render(lower, FW, FH);
    for (let i = 0; i < l.px.length; i += 4) if (l.px[i + 3]) out.px.set(l.px.subarray(i, i + 4), i);
  }
  return out;
}

function sheet(byDir: Partial<Record<Dir, KeyFrame[]>>, rows: Dir[], sitting?: Sitting): Img {
  const m = img(FW * COLUMNS, FH * rows.length);
  const blit = (f: Img, r: number, c: number) => {
    for (let y = 0; y < FH; y++) m.px.set(f.px.subarray(y * FW * 4, (y + 1) * FW * 4), ((r * FH + y) * FW * COLUMNS + c * FW) * 4);
  };
  rows.forEach((dir, r) => {
    const frames = byDir[dir];
    if (!frames) return; // linha vazia (peça só de frente)
    const key = render(frames, FW, FH);
    for (let c = 0; c < 6; c++) blit(deriveColumn(key, dir, c), r, c);
    // SW/NW de peças simétricas não existem como linha; assimétricas sem arte sentada própria
    // (bolsa transversal) não descem da cintura e usam os próprios quadros-chave das 4 direções
    const view: Dir = dir === 'SW' ? 'SE' : dir === 'NW' ? 'NE' : dir;
    SIT_COLS.forEach((sc, k) => blit(sitColumn(key, sitting?.[sc.pose][view], sitting?.keepFrom ?? FH, sc.bob), r, 6 + k));
  });
  return m;
}

const SYM: Dir[] = ['SE', 'NE'];
const ASYM: Dir[] = ['SE', 'SW', 'NE', 'NW'];

const SPRITES: Record<string, { frames: Partial<Record<Dir, KeyFrame[]>>; rows: Dir[]; source: string; sitting?: Sitting }> = {
  body: { frames: { SE: BODY_SE, NE: BODY_NE }, rows: SYM, source: 'tools/art/urban/body.ts', sitting: { sit: SIT.lowerBody('sit'), sitLow: SIT.lowerBody('sitLow'), keepFrom: SIT.LOWER_FROM } },
  ...Object.fromEntries(Object.entries(EXPRESSIONS).map(([e, f]) => [`expr.${e}`, { frames: { SE: f }, rows: SYM, source: 'tools/art/urban/expressions.ts' }])),
  'hair.short.hairFront': { frames: { SE: SHORT_SE, NE: SHORT_NE }, rows: SYM, source: 'tools/art/urban/hair.ts' },
  'hair.short.under-hat': { frames: { SE: SHORT_UNDER_HAT_SE, NE: SHORT_UNDER_HAT_NE }, rows: SYM, source: 'tools/art/urban/hair.ts' },
  'hair.curly.hairBack': { frames: { SE: CURLY_BACK_SE }, rows: SYM, source: 'tools/art/urban/hair.ts' },
  'hair.curly.hairFront': { frames: { SE: CURLY_FRONT_SE, NE: CURLY_FRONT_NE }, rows: SYM, source: 'tools/art/urban/hair.ts' },
  'top.hoodie.top': { frames: { SE: HOODIE_SE, NE: HOODIE_NE }, rows: SYM, source: 'tools/art/urban/tops.ts' },
  'top.jacket.top': { frames: { SE: JACKET_SE, NE: JACKET_NE }, rows: SYM, source: 'tools/art/urban/tops.ts' },
  'bottom.jeans.bottom': { frames: { SE: JEANS_SE, NE: JEANS_NE }, rows: SYM, source: 'tools/art/urban/bottoms.ts', sitting: { sit: SIT.lowerJeans('sit'), sitLow: SIT.lowerJeans('sitLow'), keepFrom: SIT.LOWER_FROM } },
  'bottom.joggers.bottom': { frames: { SE: JOGGERS_SE, NE: JOGGERS_NE }, rows: SYM, source: 'tools/art/urban/bottoms.ts', sitting: { sit: SIT.lowerJoggers('sit'), sitLow: SIT.lowerJoggers('sitLow'), keepFrom: SIT.LOWER_FROM } },
  'shoes.sneakers.shoes': { frames: { SE: SNEAKERS_SE, NE: SNEAKERS_NE }, rows: SYM, source: 'tools/art/urban/bottoms.ts', sitting: { sit: SIT.sneakers('sit'), sitLow: SIT.sneakers('sitLow'), keepFrom: 0 } },
  'head.cap.head': { frames: { SE: CAP_SE, NE: CAP_NE }, rows: SYM, source: 'tools/art/urban/accessories.ts' },
  'face.glasses.faceAcc': { frames: { SE: GLASSES_SE }, rows: SYM, source: 'tools/art/urban/accessories.ts' },
  'torso.crossbody.torso': { frames: { SE: CROSSBODY_SE, SW: CROSSBODY_SW, NE: CROSSBODY_NE, NW: CROSSBODY_NW }, rows: ASYM, source: 'tools/art/urban/accessories.ts' },
};

const curly = PT.portraitHairCurly();
const PORTRAITS: Record<string, KeyFrame> = {
  body: PT.portraitBody(),
  ...Object.fromEntries(['neutral', 'happy', 'surprised'].map((e) => [`expr.${e}`, PT.portraitExpression(e)])),
  'hair.short.hairFront': PT.portraitHairShort(),
  'hair.short.under-hat': PT.portraitHairShort(true),
  'hair.curly.hairBack': curly.back,
  'hair.curly.hairFront': curly.front,
  'top.hoodie.top': PT.portraitHoodie(),
  'top.jacket.top': PT.portraitJacket(),
  'head.cap.head': PT.portraitCap(),
  'face.glasses.faceAcc': PT.portraitGlasses(),
};

const LICENSE = 'LicenseRef-Vizin-AllRightsReserved';

test('gerar assets urban', () => {
  rmSync(join(ROOT, BODY), { recursive: true, force: true });
  const write = (rel: string, m: Img) => {
    const path = join(ROOT, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, encodeIndexedPNG(m.w, m.h, m.px));
  };
  const assets: Array<Record<string, string>> = [];
  for (const [key, s] of Object.entries(SPRITES)) {
    const rel = `${BODY}/${key}.png`;
    write(rel, sheet(s.frames, s.rows, s.sitting));
    assets.push({ path: rel, origin: 'original', author: 'Projeto Vizin', license: LICENSE, source: s.sitting ? `${s.source}; tools/art/urban/sit.ts` : s.source, method: s.sitting ? 'pixel a pixel (quadros-chave SE/NE em pé e sentados) + rig de idle/caminhada/respiração' : 'pixel a pixel (quadros-chave SE/NE) + rig de idle/caminhada; sentado: o mesmo quadro-chave (não desce da cintura)' });
  }
  for (const [key, f] of Object.entries(PORTRAITS)) {
    const rel = `${BODY}/portrait/${key}.png`;
    write(rel, render([f], 96, 96));
    assets.push({ path: rel, origin: 'original', author: 'Projeto Vizin', license: LICENSE, source: 'tools/art/urban/portrait.ts', method: 'esboço paramétrico 96×96 (prova de conceito)' });
  }
  writeFileSync(join(ROOT, 'palettes.json'), JSON.stringify(palettes, null, 2) + '\n');
  writeFileSync(join(ROOT, 'ASSETS.json'), JSON.stringify({
    schema: 'vizin.asset-manifest/0.1',
    licenses: {
      [LICENSE]: 'Arte original do projeto Vizin. Todos os direitos reservados até o proprietário definir uma licença.',
    },
    assets,
  }, null, 2) + '\n');
});
