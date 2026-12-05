import { describe, expect, it } from 'vitest';
import { catalog, requiredSheets } from '../src/avatar/outfit';
import { buildAvatarSheets, COLS, FRAME_H, FRAME_W } from '../src/render/art/avatar/sheets';
import type { PixelCanvas } from '../src/render/art/pixel';

const sheets = buildAvatarSheets(catalog);

function frameAlpha(pc: PixelCanvas, row: number, col: number) {
  const px: Array<[number, number]> = [];
  for (let y = 0; y < FRAME_H; y++) {
    for (let x = 0; x < FRAME_W; x++) {
      if (pc.get(col * FRAME_W + x, row * FRAME_H + y)[3] > 0) px.push([x, y]);
    }
  }
  return px;
}

describe('arte procedural das 3 propostas', () => {
  it('gera todas as sheets exigidas pelo catálogo, com o layout padrão', () => {
    for (const b of catalog.bodies) {
      for (const req of requiredSheets(b.id)) {
        const pc = sheets.get(req.sheet);
        expect(pc, req.sheet).toBeDefined();
        expect(pc!.width).toBe(FRAME_W * COLS);
        expect(pc!.height).toBe(FRAME_H * req.rows);
      }
    }
  });

  it('os pés tocam o pivô (linha 61) em todas as propostas', () => {
    for (const b of catalog.bodies) {
      const body = sheets.get(`${b.id}/body`)!;
      const maxY = Math.max(...frameAlpha(body, 0, 0).map(([, y]) => y));
      expect(maxY, b.id).toBe(61);
    }
  });

  it('nenhuma peça encosta na borda do quadro (seria cortada)', () => {
    for (const [id, pc] of sheets) {
      for (let row = 0; row < pc.height / FRAME_H; row++) {
        for (let col = 0; col < COLS; col++) {
          for (const [x, y] of frameAlpha(pc, row, col)) {
            if (x === 0 || x === FRAME_W - 1 || y === 0) throw new Error(`${id} r${row} c${col} toca a borda em (${x},${y})`);
          }
        }
      }
    }
  });

  it('itens assimétricos têm arte própria: SW não é o espelho de SE', () => {
    for (const b of catalog.bodies) {
      for (const id of [`${b.id}/torso.crossbody.torso`, `${b.id}/hair.sidepart.hairFront`]) {
        const pc = sheets.get(id)!;
        let diff = 0;
        for (let y = 0; y < FRAME_H; y++) {
          for (let x = 0; x < FRAME_W; x++) {
            const se = pc.get(x, y)[3] > 0;
            const swMirrored = pc.get(FRAME_W - 1 - x, FRAME_H + y)[3] > 0;
            if (se !== swMirrored) diff++;
          }
        }
        expect(diff, id).toBeGreaterThan(10);
      }
    }
  });

  it('as três propostas têm silhuetas distintas (altura da cabeça e largura dos ombros)', () => {
    const stats = catalog.bodies.map((b) => {
      const px = frameAlpha(sheets.get(`${b.id}/body`)!, 0, 0);
      const top = Math.min(...px.map(([, y]) => y));
      const widthAt = (yy: number) => px.filter(([, y]) => y === yy).length;
      return { id: b.id, height: 62 - top, shoulders: Math.max(...[30, 31, 32].map(widthAt)) };
    });
    const [a, b, c] = stats;
    expect(b.height).toBeGreaterThan(a.height); // B mais alta (cabeça menor, pernas longas)
    expect(c.shoulders).toBeGreaterThan(a.shoulders); // C mais larga
    expect(c.shoulders).toBeGreaterThan(b.shoulders);
  });
});
