// Exporta as sheets nativas e pranchas comparativas das 3 propostas.
// Uso: npm run export:sprites  (grava em docs/evidence/p0.2/)
import { test } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { catalog, equip } from '../src/avatar/outfit';
import type { Dir, Look } from '../src/avatar/types';
import { buildAvatarSheets, FRAME_H, FRAME_W } from '../src/render/art/avatar/sheets';
import { composeFrame, upscale } from '../src/render/art/avatar/compose';
import { anchors, BODY_SPECS, POSES } from '../src/render/art/avatar/bodies';
import { PixelCanvas } from '../src/render/art/pixel';
import { COMPARE_LOOKS } from '../src/showcase';
import { encodePNG } from './png';

const OUT = 'docs/evidence/p0.2';
const sheets = buildAvatarSheets(catalog);
const BODIES = catalog.bodies.map((b) => b.id);

function save(path: string, pc: PixelCanvas) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, encodePNG(pc.width, pc.height, pc.data));
}

function board(rows: PixelCanvas[][], bg: number, pad = 4): PixelCanvas {
  const cols = Math.max(...rows.map((r) => r.length));
  const pc = new PixelCanvas(cols * (FRAME_W + pad) + pad, rows.length * (FRAME_H + pad) + pad);
  pc.rect(0, 0, pc.width, pc.height, bg);
  rows.forEach((r, y) => r.forEach((cell, x) => pc.blit(cell, pad + x * (FRAME_W + pad), pad + y * (FRAME_H + pad))));
  return pc;
}

function saveBoard(name: string, rows: PixelCanvas[][], bg = 0x111827) {
  const b = board(rows, bg);
  save(join(OUT, `${name}-1x.png`), b);
  save(join(OUT, `${name}-4x.png`), upscale(b, 4));
}

const withBody = (l: Look, body: string): Look => ({ ...structuredClone(l), body });
function lookOf(body: string, skin: string, hairColor: string, items: string[], expression = 'neutral'): Look {
  let l: Look = { body, skin, hairColor, expression, items: {} };
  for (const id of items) {
    const r = equip(l, id);
    if (r.error) throw new Error(r.error);
    l = r.look;
  }
  return l;
}

test('exportar sprites e pranchas', () => {
  rmSync(OUT + '/sheets', { recursive: true, force: true });
  // 1) sheets nativas (assets provisórios) + âncoras por corpo
  for (const [id, pc] of sheets) save(join(OUT, 'sheets', `${id}.png`), pc);
  for (const b of BODIES) {
    const spec = BODY_SPECS[b];
    const frames = POSES.map((p, col) => {
      const a = anchors(spec, p, true, false);
      return {
        column: catalog.frame.columns[col],
        head: a.head, face: a.face, capY: a.capY, shoulderY: a.shoulderY, hipY: a.hipY,
        legs: a.legs.map(({ x, y, w, h }) => ({ x, y, w, h })), arms: a.arms, hands: a.hands,
      };
    });
    writeFileSync(join(OUT, 'sheets', b, 'anchors.json'),
      JSON.stringify({ body: b, frame: catalog.frame, view: 'SE (frente, sem espelho)', frames }, null, 2) + '\n');
  }

  const dirs: Dir[] = ['SE', 'SW', 'NE', 'NW'];
  // 2) direções: 4 direções (idle) + ciclo de caminhada SE, dois looks por proposta
  const dirRows: PixelCanvas[][] = [];
  for (const b of BODIES) {
    for (const ref of [COMPARE_LOOKS[0].look, COMPARE_LOOKS[2].look]) {
      const l = withBody(ref, b);
      dirRows.push([...dirs.map((d) => composeFrame(sheets, l, d, 0)), ...[2, 3, 4, 5].map((c) => composeFrame(sheets, l, 'SE', c))]);
    }
  }
  saveBoard('compare-directions', dirRows);
  saveBoard('compare-directions-light-bg', dirRows, 0xd9d2c3);

  // 3) tons de pele (8)
  saveBoard('compare-skins', BODIES.map((b) => catalog.palettes.skin.map((skin) =>
    composeFrame(sheets, lookOf(b, skin, '#1E1612', ['hair.short', 'top.hoodie', 'bottom.jeans', 'shoes.sneakers']), 'SE', 0))));

  // 4) cores de cabelo (10), alternando os 3 cortes
  const styles = ['hair.curly', 'hair.short', 'hair.sidepart'];
  saveBoard('compare-hair', BODIES.map((b) => catalog.palettes.hair.map((hc, i) =>
    composeFrame(sheets, lookOf(b, catalog.palettes.skin[i % 8], hc, [styles[i % 3], 'top.jacket', 'bottom.jeans', 'shoes.sneakers']), 'SE', 0))));

  // 5) expressões (3) + óculos
  saveBoard('compare-expressions', BODIES.map((b) => [
    ...['neutral', 'happy', 'surprised'].map((e) => composeFrame(sheets, lookOf(b, catalog.palettes.skin[2], '#3B2418', ['hair.short', 'top.hoodie', 'bottom.jeans', 'shoes.sneakers'], e), 'SE', 0)),
    ...['neutral', 'happy', 'surprised'].map((e) => composeFrame(sheets, lookOf(b, catalog.palettes.skin[6], '#8B6FB0', ['hair.curly', 'top.jacket', 'bottom.skirt', 'shoes.sneakers', 'face.glasses'], e), 'SW', 0)),
  ]));

  // 6) customização: combinações e camadas traseiras/dianteiras
  const combos: Array<[string[], Dir]> = [
    [['hair.curly', 'top.hoodie', 'bottom.jeans', 'shoes.sneakers', 'head.cap'], 'SE'],
    [['hair.short', 'top.jacket', 'bottom.skirt', 'shoes.sneakers', 'back.backpack'], 'SE'],
    [['hair.short', 'top.jacket', 'bottom.skirt', 'shoes.sneakers', 'back.backpack'], 'NE'],
    [['hair.sidepart', 'top.hoodie', 'bottom.skirt', 'shoes.sneakers', 'torso.crossbody'], 'SW'],
    [['hair.sidepart', 'top.hoodie', 'bottom.skirt', 'shoes.sneakers', 'torso.crossbody'], 'NW'],
    [['hair.curly', 'top.jacket', 'bottom.jeans', 'shoes.sneakers', 'face.glasses', 'head.cap'], 'SW'],
  ];
  saveBoard('compare-custom', BODIES.map((b) => combos.map(([items, d], i) =>
    composeFrame(sheets, lookOf(b, catalog.palettes.skin[(i * 3) % 8], catalog.palettes.hair[(i * 2) % 10], items), d, 0))));

  // 7) decomposição em camadas (corpo+rosto -> +baixo/calçado -> +topo -> +cabelo -> +acessórios), frente e costas
  const steps = [[], ['bottom.jeans', 'shoes.sneakers'], ['top.jacket'], ['hair.curly'], ['back.backpack', 'face.glasses']];
  saveBoard('layer-breakdown', BODIES.map((b) => {
    let acc: string[] = [];
    const front = steps.map((s) => {
      acc = [...acc, ...s];
      return composeFrame(sheets, lookOf(b, catalog.palettes.skin[4], '#1E1612', acc), 'SE', 0);
    });
    return [...front, composeFrame(sheets, lookOf(b, catalog.palettes.skin[4], '#1E1612', acc), 'NE', 0)];
  }));
}, 120_000);
