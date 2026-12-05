// Regressão P0.3: o brilho do cabelo sob o boné (`*.under-hat-shine`, proposta D)
// recebia contorno porque NO_OUTLINE só cobria nomes terminados em ".shine".
import { describe, expect, it } from 'vitest';
import { legacyCatalog, requiredSheets } from '../src/avatar/outfit';
import { NO_OUTLINE, paintSheet } from '../src/render/art/avatar/sheets';
import { BODY_SPECS } from '../src/render/art/avatar/bodies';

const OUTLINE = [0x16, 0x1b, 0x26];
const shineSheets = requiredSheets('d', legacyCatalog).filter((r) => /shine$/.test(r.sheet));

describe('brilhos sem contorno (regressão under-hat-shine)', () => {
  it('o catálogo histórico tem os dois tipos de brilho', () => {
    expect(shineSheets.map((s) => s.sheet)).toEqual(expect.arrayContaining(['d/hair.short.shine', 'd/hair.short.under-hat-shine', 'd/hair.curly.under-hat-shine']));
  });

  it('NO_OUTLINE cobre .shine e .under-hat-shine, mas não peças comuns', () => {
    for (const k of ['hair.short.shine', 'hair.short.under-hat-shine', 'hair.curly.under-hat-shine']) expect(NO_OUTLINE.test(k), k).toBe(true);
    for (const k of ['hair.short.under-hat', 'hair.short.hairFront', 'head.cap.crown', 'body']) expect(NO_OUTLINE.test(k), k).toBe(false);
  });

  for (const req of shineSheets) {
    it(`${req.sheet}: nenhum pixel de contorno e transparência preservada`, () => {
      const pc = paintSheet(BODY_SPECS.d, req.sheet.slice(2), req.rows);
      let visible = 0;
      for (let y = 0; y < pc.height; y++) for (let x = 0; x < pc.width; x++) {
        const [r, g, b, a] = pc.get(x, y);
        if (a === 0) continue;
        visible++;
        expect([r, g, b], `${req.sheet} (${x},${y}) é cor de contorno`).not.toEqual(OUTLINE);
        expect(a, `${req.sheet} (${x},${y}) ficou opaco`).toBeLessThan(255);
      }
      expect(visible).toBeGreaterThan(0);
    });
  }
});
