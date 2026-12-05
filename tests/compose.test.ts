// Composição estática (pisos, paredes, emissivos) e posição dos sprites de móveis.
import { describe, expect, it } from 'vitest';
import { composeStatic, spritePlacement, variantOf } from '../src/world/compose';
import { gridToScreen } from '../src/core/iso';
import { decode, scene } from './world-helpers';

const s = scene();
const cache = new Map<string, ReturnType<typeof decode> | undefined>();
const img = (sp: string) => {
  if (!cache.has(sp)) { try { cache.set(sp, decode(`${sp}.png`)); } catch { cache.set(sp, undefined); } }
  return cache.get(sp);
};
const st = composeStatic(s, img);
const alphaAt = (l: typeof st.floor, wx: number, wy: number) => l.rgba[((Math.round(wy) - l.y) * l.width + (Math.round(wx) - l.x)) * 4 + 3];

describe('composição da sala', () => {
  it('nenhum sprite ausente', () => {
    expect(st.missing).toEqual([]);
  });

  it('o piso cobre o centro de todos os tiles', () => {
    for (let y = 0; y < s.def.size.h; y++) for (let x = 0; x < s.def.size.w; x++) {
      const c = gridToScreen(x + 0.5, y + 0.5);
      expect(alphaAt(st.floor, c.x, c.y), `${x},${y}`).toBe(255);
    }
  });

  it('paredes cheias opacas; vidro das janelas e cidade do terraço no emissivo', () => {
    const at = (gx: number, gy: number, z: number) => { const p = gridToScreen(gx, gy); return [p.x, p.y - z] as const; };
    expect(alphaAt(st.walls, ...at(2.5, 0, 50))).toBe(255); // tijolo (N)
    expect(alphaAt(st.walls, ...at(0, 2.5, 20))).toBe(255); // lambri (W)
    expect(alphaAt(st.wallsEmissive, ...at(6.3, 0, 60))).toBe(255); // vidro com a cidade
    expect(alphaAt(st.walls, ...at(6.3, 0, 60))).toBe(0);
    expect(alphaAt(st.walls, ...at(11.5, 0, 10))).toBe(255); // mureta do terraço
    expect(alphaAt(st.walls, ...at(11.5, 0, 60))).toBe(0); // acima dela, aberto
    expect(st.panelLights.length).toBe(4 + 1 + 5); // janelas, porta, terraço
  });

  it('variantes de piso determinísticas e no intervalo', () => {
    for (let i = 0; i < 50; i++) expect(variantOf(i, i * 3, 3)).toBeGreaterThanOrEqual(0);
    expect(variantOf(4, 5, 3)).toBe(variantOf(4, 5, 3));
  });

  it('âncora: o canto do footprint cai no pixel da grade, também espelhado', () => {
    for (const id of ['balcao', 'sofa-telao', 'mesa-1', 'fliper-1', 'rede']) {
      const f = s.furniture.find((o) => o.id === id)!;
      const p = spritePlacement(f, img)!;
      const corner = gridToScreen(f.x, f.y);
      const [ax, ay] = f.rot.mirror ? [p.frameWidth - f.rot.anchor![0], f.rot.anchor![1]] : f.rot.anchor!;
      expect([p.x + ax, p.y + ay], id).toEqual([corner.x, corner.y]);
    }
  });
});
