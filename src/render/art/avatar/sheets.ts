// Gera as sprite sheets exigidas pelo catálogo, para cada proposta de corpo.
// Layout: 6 colunas (idle0, idle1, walk0..3) × 2 linhas (frente SE, costas NE)
// ou × 4 linhas (SE, SW, NE, NW) para itens assimétricos.
import { PixelCanvas } from '../pixel';
import { outline } from '../env';
import { requiredSheets } from '../../../avatar/outfit';
import type { Catalog } from '../../../avatar/types';
import { anchors, BODY_SPECS, POSES, type BodySpec } from './bodies';
import * as P from './painters';

export const FRAME_W = 48;
export const FRAME_H = 64;
export const COLS = 6;

const PAINTERS: Record<string, P.Painter> = {
  body: P.paintBody,
  'hair.short.hairFront': P.paintHairShort,
  'hair.short.under-hat': P.paintHairShortUnderHat,
  'hair.curly.hairBack': P.paintHairCurlyBack,
  'hair.curly.hairFront': P.paintHairCurlyFront,
  'hair.curly.under-hat-back': P.paintHairCurlyBack,
  'hair.curly.under-hat': P.paintHairCurlyUnderHat,
  'hair.sidepart.hairBack': P.paintHairSidepartBack,
  'hair.sidepart.hairFront': P.paintHairSidepartFront,
  'top.hoodie.top': P.paintHoodie,
  'top.jacket.inner': P.paintJacketInner,
  'top.jacket.shell': P.paintJacketShell,
  'bottom.jeans.bottom': P.paintJeans,
  'bottom.skirt.bottom': P.paintSkirt,
  'shoes.sneakers.upper': P.paintShoesUpper,
  'shoes.sneakers.sole': P.paintShoesSole,
  'head.cap.crown': P.paintCapCrown,
  'head.cap.visor': P.paintCapVisor,
  'face.glasses.faceAcc': P.paintGlasses,
  'back.backpack.pack': P.paintBackpackPack,
  'back.backpack.straps': P.paintBackpackStraps,
  'torso.crossbody.torso': P.paintCrossbody,
};

/** Peças sem contorno: rosto e detalhes finos pré-coloridos. */
const NO_OUTLINE = /^(expr\.|face\.glasses|shoes\.sneakers\.sole)/;

/** Contorno "sel-out": cada pixel de borda recebe uma versão escura do vizinho. */
function selout(pc: PixelCanvas): void {
  const w = pc.width;
  const src = new Uint8ClampedArray(pc.data);
  const alpha = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= pc.height ? 0 : src[(y * w + x) * 4 + 3]);
  for (let y = 0; y < pc.height; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha(x, y) > 0) continue;
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        if (alpha(x + dx, y + dy) === 0) continue;
        const i = ((y + dy) * w + x + dx) * 4;
        const k = 0.42;
        pc.set(x, y, (Math.round(src[i] * k) << 16) | (Math.round(src[i + 1] * k) << 8) | Math.round(src[i + 2] * k));
        break;
      }
    }
  }
}

function applyOutline(pc: PixelCanvas, spec: BodySpec): void {
  if (spec.outline === 'selout') selout(pc);
  else outline(pc, spec.outline === 'bold' ? 0x08090c : 0x161b26);
}

const SYM_ROWS = ['SE', 'NE'] as const;
const ASYM_ROWS = ['SE', 'SW', 'NE', 'NW'] as const;

export function paintSheet(spec: BodySpec, key: string, rows: number): PixelCanvas {
  const painter = key.startsWith('expr.') ? P.paintExpression(key.slice(5)) : PAINTERS[key];
  if (!painter) throw new Error(`Sem pintor para ${key}`);
  const dirs = rows === 4 ? ASYM_ROWS : SYM_ROWS;
  const sheet = new PixelCanvas(FRAME_W * COLS, FRAME_H * dirs.length);
  dirs.forEach((dir, row) => {
    const front = dir === 'SE' || dir === 'SW';
    const mirror = dir === 'SW' || dir === 'NW';
    for (let col = 0; col < COLS; col++) {
      const frame = new PixelCanvas(FRAME_W, FRAME_H);
      painter(frame, { spec, a: anchors(spec, POSES[col], front, mirror), dir });
      if (!NO_OUTLINE.test(key)) applyOutline(frame, spec);
      sheet.blit(frame, col * FRAME_W, row * FRAME_H);
    }
  });
  return sheet;
}

/** Todas as sheets do catálogo, indexadas por "<corpo>/<chave>". */
export function buildAvatarSheets(catalog: Catalog): Map<string, PixelCanvas> {
  const out = new Map<string, PixelCanvas>();
  for (const body of catalog.bodies) {
    const spec = BODY_SPECS[body.id];
    if (!spec) throw new Error(`Sem especificação de arte para o corpo ${body.id}`);
    for (const req of requiredSheets(body.id, catalog)) {
      const key = req.sheet.slice(body.id.length + 1);
      out.set(req.sheet, paintSheet(spec, key, req.rows));
    }
  }
  return out;
}

/** Sombra elíptica no chão, proporcional à largura do corpo. */
export function shadowCanvas(): PixelCanvas {
  const pc = new PixelCanvas(30, 10);
  pc.ellipse(15, 5, 14, 4.5, 0x000000, 90);
  return pc;
}
