import { describe, expect, it } from 'vitest';
import { directionFromVector, screenKeysToGrid } from '../src/core/direction';

describe('direções isométricas', () => {
  it('eixos da grade mapeiam nas 4 direções', () => {
    expect(directionFromVector(1, 0, 'NE')).toBe('SE');
    expect(directionFromVector(-1, 0, 'NE')).toBe('NW');
    expect(directionFromVector(0, 1, 'NE')).toBe('SW');
    expect(directionFromVector(0, -1, 'SE')).toBe('NE');
  });

  it('empate mantém a direção anterior quando ela é candidata', () => {
    // W puro: (-1,-1) -> candidatas NW e NE
    expect(directionFromVector(-1, -1, 'NE')).toBe('NE');
    expect(directionFromVector(-1, -1, 'NW')).toBe('NW');
    expect(directionFromVector(-1, -1, 'SE')).toBe('NW');
  });

  it('vetor nulo mantém a direção', () => {
    expect(directionFromVector(0, 0, 'SW')).toBe('SW');
  });

  it('teclas em tela: W sobe, pares de teclas seguem o eixo isométrico', () => {
    const w = screenKeysToGrid(0, -1);
    expect(w.x).toBeCloseTo(-Math.SQRT1_2);
    expect(w.y).toBeCloseTo(-Math.SQRT1_2);
    const wd = screenKeysToGrid(1, -1); // W+D -> NE (= -y)
    expect(wd.x).toBeCloseTo(0);
    expect(wd.y).toBeCloseTo(-1);
    expect(screenKeysToGrid(0, 0)).toEqual({ x: 0, y: 0 });
  });
});
