import { describe, expect, it } from 'vitest';
import { legacyCatalog as catalog, requiredSheets } from '../src/avatar/outfit';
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

describe('arte procedural das propostas A, B, C e D', () => {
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
    const [a, b, c, d] = stats;
    expect(b.height).toBeGreaterThan(a.height); // B mais alta (cabeça menor, pernas longas)
    expect(c.shoulders).toBeGreaterThan(a.shoulders); // C mais larga
    expect(c.shoulders).toBeGreaterThan(b.shoulders);
    // D: proporções de B um pouco mais compactas, ombros abaixo de C
    expect(d.height).toBeLessThan(b.height);
    expect(d.height).toBeGreaterThan(a.height);
    expect(d.shoulders).toBeLessThan(c.shoulders);
  });

  it('D separa o cabelo escuro do fundo: rim light sem tint nas bordas externas', () => {
    const hair = sheets.get('d/hair.short.hairFront')!;
    const shine = sheets.get('d/hair.short.shine')!;
    const hairPx = frameAlpha(hair, 0, 0);
    const shinePx = frameAlpha(shine, 0, 0);
    expect(shinePx.length).toBeGreaterThan(8);
    // todo brilho fica dentro do cabelo (não vaza para o rosto nem para o fundo)
    const inHair = new Set(hairPx.map(([x, y]) => `${x},${y}`));
    for (const [x, y] of shinePx) expect(inHair.has(`${x},${y}`), `${x},${y}`).toBe(true);
    // e é semitransparente: clareia a cor do cabelo em vez de substituí-la
    const [, , , alpha] = shine.get(shinePx[0][0], shinePx[0][1]);
    expect(alpha).toBeLessThan(255);
  });

  it('D em 3/4: o rosto (olhos) fica deslocado para o lado do olhar', () => {
    const expr = sheets.get('d/expr.neutral')!;
    const xs = frameAlpha(expr, 0, 0).map(([x]) => x);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    expect(mid).toBeGreaterThan(24); // SE olha para a direita da tela
  });
});
