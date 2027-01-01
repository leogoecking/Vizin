import { describe, expect, it } from 'vitest';
import { clampZoom, computeInitialZoom, MAX_ZOOM, MIN_ZOOM } from '../src/render/camera';

// Dimensões reais de A Resenha (sceneBounds).
const RESENHA = { boundsWidth: 820, boundsHeight: 554 };

describe('câmera e zoom inicial da sala', () => {
  it('aproxima a sala em desktops comuns (DPR 1) sem cair para 1× com margens escuras largas', () => {
    for (const [viewportWidth, viewportHeight] of [
      [1280, 720],
      [1280, 800],
      [1366, 768],
      [1440, 900],
    ]) {
      const zoom = computeInitialZoom({ viewportWidth, viewportHeight, ...RESENHA, dpr: 1 });
      expect(zoom, `${viewportWidth}x${viewportHeight}`).toBe(2);
    }
  });

  it('mantém escala CSS legível em telas Full HD, QHD e HiDPI', () => {
    const cases: Array<[number, number, number, number]> = [
      [1920, 960, 1, 3],
      [2560, 1320, 1, 3],
      [1536, 780, 1.25, 3],
      [1280, 660, 1.5, 3],
      [1440, 820, 2, 4],
      [1920, 980, 2, 5],
    ];
    for (const [viewportWidth, viewportHeight, dpr, expected] of cases) {
      const zoom = computeInitialZoom({ viewportWidth, viewportHeight, ...RESENHA, dpr });
      expect(zoom, `${viewportWidth}x${viewportHeight}@${dpr}`).toBe(expected);
      expect(zoom / dpr).toBeGreaterThanOrEqual(1.5);
    }
  });

  it('mantém escala utilizável (~1× CSS) em viewports estreitos inclusive com HiDPI', () => {
    expect(computeInitialZoom({ viewportWidth: 390, viewportHeight: 680, ...RESENHA, dpr: 1 })).toBe(1);
    expect(computeInitialZoom({ viewportWidth: 390, viewportHeight: 844, ...RESENHA, dpr: 2 })).toBe(2);
    expect(computeInitialZoom({ viewportWidth: 390, viewportHeight: 844, ...RESENHA, dpr: 3 })).toBe(3);
  });

  it('aplica teto vertical confortável em janelas baixas e ultrawide', () => {
    expect(computeInitialZoom({ viewportWidth: 700, viewportHeight: 320, ...RESENHA, dpr: 1 })).toBe(1);
    const ultrawide = computeInitialZoom({ viewportWidth: 3440, viewportHeight: 1320, ...RESENHA, dpr: 1 });
    expect(ultrawide).toBe(4);
    expect(1320 / (RESENHA.boundsHeight * ultrawide)).toBeGreaterThanOrEqual(0.55);
  });

  it('respeita os limites de clampZoom', () => {
    expect(clampZoom(-5)).toBe(MIN_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(3)).toBe(3);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(4.6)).toBe(5);
  });
});
