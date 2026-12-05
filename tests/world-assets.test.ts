// Validação dos assets de cenário (PNGs indexadas, dimensões, âncoras, manifesto).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPRITE_NAME, validateWorldAssets, type WorldAssetInput, type WorldAssetManifest } from '../src/world/assets';
import type { DecodedImage } from '../src/avatar/png';
import { catalog, clone, decode, pngFiles, ROOT } from './world-helpers';

const files = pngFiles();
const images = new Map(files.map((f) => [f.replace(/\.png$/, ''), decode(f)]));
const manifest = JSON.parse(readFileSync(join(ROOT, 'ASSETS.json'), 'utf8')) as WorldAssetManifest;
const real: WorldAssetInput = { catalog: catalog(), manifest, files, images };
const img = (id: string) => images.get(id)!;
const withImage = (id: string, f: (i: DecodedImage) => DecodedImage | undefined): WorldAssetInput => {
  const m = new Map(images);
  const src = img(id);
  const next = f({ ...src, rgba: new Uint8ClampedArray(src.rgba) });
  if (next) m.set(id, next); else m.delete(id);
  return { ...real, images: m };
};

describe('assets de cenário', () => {
  it('todos os assets reais passam', () => {
    expect(validateWorldAssets(real)).toEqual([]);
  });

  it('volume: PNGs indexadas pequenas', () => {
    expect(files.length).toBeGreaterThanOrEqual(50);
    expect([...images.values()].every((i) => i.palette && i.palette.length <= 256)).toBe(true);
  });

  it('nomenclatura', () => {
    expect(SPRITE_NAME.test('furniture/counter.cafe.SE.emissive')).toBe(true);
    expect(SPRITE_NAME.test('walls/brick.N')).toBe(true);
    expect(SPRITE_NAME.test('furniture/Sofa Coral.png')).toBe(false);
    expect(SPRITE_NAME.test('props/sofa.SE')).toBe(false);
  });

  const cases: Array<[string, () => WorldAssetInput, RegExp]> = [
    ['arquivo ausente', () => withImage('furniture/sofa.SE', () => undefined), /sofa\.SE\.png: arquivo ausente/],
    ['PNG não indexada', () => withImage('furniture/arcade.SW', (i) => ({ ...i, palette: undefined })), /não indexada/],
    ['piso com tamanho errado', () => withImage('floors/taco', (i) => ({ ...i, width: 64 })), /esperado 192×32/],
    ['piso vazando do losango', () => withImage('floors/deck', (i) => { i.rgba.set([255, 0, 0, 255], 0); return i; }), /fora do losango/],
    ['piso com buraco', () => withImage('floors/cimento', (i) => { i.rgba[(16 * i.width + 32) * 4 + 3] = 0; return i; }), /transparentes dentro do losango/],
    ['emissivo com quadros errados', () => withImage('furniture/arcade.SW.emissive', (i) => ({ ...i, width: i.width / 2, rgba: i.rgba.slice(0, i.rgba.length / 2) })), /4 quadros/],
    ['superfície translúcida', () => withImage('furniture/stool.SE', (i) => { for (let k = 3; k < i.rgba.length; k += 4) if (i.rgba[k] === 255) i.rgba[k] = 200; return i; }), /devem ser opacas/],
    ['quase tudo translúcido', () => withImage('furniture/stool.SE', (i) => { for (let k = 3; k < i.rgba.length; k += 4) if (i.rgba[k]) i.rgba[k] = 100; return i; }), /maior que a parte opaca/],
    ['âncora deslocada', () => { const c = clone(real.catalog); c.furniture.find((f) => f.id === 'sofa')!.rotations.SE!.anchor = [400, 10]; return { ...real, catalog: c }; }, /footprint cai fora/],
    ['PNG sobrando', () => ({ ...real, files: [...files, 'furniture/velho.SE.png'] }), /velho\.SE\.png: PNG não referenciada/],
    ['licença não aceita', () => { const m = clone(manifest); m.assets[0].license = 'CC-BY-4.0'; return { ...real, manifest: m }; }, /licença CC-BY-4.0/],
    ['origem não aceita', () => { const m = clone(manifest); m.assets[1].origin = 'internet'; return { ...real, manifest: m }; }, /origem internet/],
    ['sem entrada no manifesto', () => { const m = clone(manifest); m.assets = m.assets.slice(1); return { ...real, manifest: m }; }, /sem entrada no ASSETS\.json/],
  ];
  it.each(cases)('detecta: %s', (_n, make, re) => {
    expect(validateWorldAssets(make()).join('\n')).toMatch(re);
  });
});
