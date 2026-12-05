// Combinações de aparência do catálogo de produção: enumeração exaustiva dos
// itens, nas 4 direções, compostas com as PNGs reais e as paletas indexadas.
import { describe, expect, it } from 'vitest';
import { catalog, equip, requiredPortraits, requiredSheets, resolveLayers, resolvePortraitLayers, validateLook } from '../src/avatar/outfit';
import { defaultLook, randomLook } from '../src/avatar/looks';
import { composite, RecolorCache } from '../src/avatar/composite';
import { keysOf, hexToNum, rampOf } from '../src/avatar/palette';
import { loadUrbanSheets, palettes } from '../tools/art/load';
import type { Dir, Look, Slot } from '../src/avatar/types';

const sheets = loadUrbanSheets();
const cache = new RecolorCache(palettes, 1024);
const DIRS: Dir[] = ['SE', 'SW', 'NE', 'NW'];
const of = (slot: Slot) => catalog.items.filter((i) => i.slot === slot).map((i) => i.id);

function* combos(): Generator<{ look: Look; error: string | null }> {
  for (const hair of of('hair')) for (const top of of('top')) for (const bottom of of('bottom')) for (const shoes of of('shoes'))
    for (const head of ['', ...of('head')]) for (const face of ['', ...of('face')]) for (const torso of ['', ...of('torso')]) {
      let look: Look = { ...defaultLook(), items: {} };
      let error: string | null = null;
      for (const id of [hair, top, bottom, shoes, head, face, torso].filter(Boolean)) {
        const r = equip(look, id);
        if (r.error) error ??= r.error;
        look = r.look;
      }
      yield { look, error };
    }
}

const all = [...combos()];
const NON_KEY = { skin: '#6E432C', hair: '#D9A55B', primary: '#76CED4', secondary: '#252B35' };

describe('combinações de aparência (catálogo de produção)', () => {
  it('enumera todas as combinações e só cabelo cacheado + boné é incompatível', () => {
    expect(all.length).toBe(2 * 2 * 2 * 1 * 2 * 2 * 2);
    const bad = all.filter((c) => c.error);
    expect(bad.length).toBe(all.length / 4); // metade tem boné; metade dessas, cacheado
    for (const b of bad) expect(b.error).toMatch(/Boné exige cabelo com variante "underHat" \(Cacheado volumoso não tem\)/);
  });

  it('toda combinação aceita é um look válido e compõe nas 4 direções e 6 quadros', () => {
    for (const { look, error } of all) {
      if (error) continue;
      expect(validateLook(look)).toEqual([]);
      for (const dir of DIRS) {
        const layers = resolveLayers(look, dir);
        for (const L of layers) expect(sheets.has(L.sheet), L.sheet).toBe(true);
        for (const col of [0, 3]) {
          const f = composite(layers, sheets, cache, { width: 48, height: 64 }, col);
          let maxY = 0;
          for (let i = 3; i < f.rgba.length; i += 4) if (f.rgba[i]) maxY = Math.max(maxY, Math.floor(i / 4 / 48));
          expect(maxY).toBe(61);
        }
      }
      expect(() => composite(resolvePortraitLayers(look), sheets, cache, { width: 96, height: 96 })).not.toThrow();
    }
  });

  it('a troca recolore todo pixel de cor-chave de cada sheet (por canal declarado)', () => {
    // A troca é feita por sheet, antes da composição: uma cor final igual à chave de outro
    // canal (ex.: sombra profunda de uma pele = chave do cabelo) não é retrocada.
    const reqs = [...requiredSheets('urban'), ...requiredPortraits('urban')];
    for (const r of reqs) {
      const channels = (r.piece ? r.piece.channels ?? [r.piece.channel] : r.sheet.endsWith('/body') ? ['skin'] : []).filter((c) => c !== 'none') as Array<keyof typeof NON_KEY>;
      if (!channels.length) continue;
      const img = sheets.get(r.sheet)!;
      const choice = Object.fromEntries(channels.map((c) => [c, NON_KEY[c]]));
      const out = cache.get(r.sheet, img, choice);
      const expected = new Map<number, number>();
      for (const ch of channels) {
        const to = rampOf(palettes, ch, NON_KEY[ch])!;
        keysOf(palettes, ch).forEach((k, i) => expected.set(hexToNum(k), hexToNum(to[i])));
      }
      let changed = 0;
      for (let i = 0; i < img.rgba.length; i += 4) {
        if (!img.rgba[i + 3]) continue;
        const from = (img.rgba[i] << 16) | (img.rgba[i + 1] << 8) | img.rgba[i + 2];
        const want = expected.get(from) ?? from;
        expect((out[i] << 16) | (out[i + 1] << 8) | out[i + 2], r.sheet).toBe(want);
        expect(out[i + 3]).toBe(img.rgba[i + 3]);
        if (want !== from) changed++;
      }
      expect(changed, r.sheet).toBeGreaterThan(0);
    }
  });

  it('boné troca o cabelo curto pela variante sob o boné, no sprite e no retrato', () => {
    const look = equip(defaultLook(), 'head.cap').look;
    expect(resolveLayers(look, 'SE').map((l) => l.sheet)).toContain('urban/hair.short.under-hat');
    expect(resolvePortraitLayers(look).map((l) => l.sheet)).toContain('urban/portrait/hair.short.under-hat');
  });

  it('retrato compartilha os atributos do sprite (pele, cabelo, expressão, acessórios)', () => {
    let look = equip(defaultLook(), 'face.glasses').look;
    look = { ...look, skin: '#C68A5E', hairColor: '#8B6FB0', expression: 'happy' };
    const p = resolvePortraitLayers(look);
    const s = resolveLayers(look, 'SE');
    expect(p.find((l) => l.layer === 'body')!.recolor).toEqual(s.find((l) => l.layer === 'body')!.recolor);
    expect(p.find((l) => l.layer === 'hairFront')!.recolor).toEqual({ hair: '#8B6FB0' });
    expect(p.map((l) => l.sheet)).toEqual(expect.arrayContaining(['urban/portrait/expr.happy', 'urban/portrait/face.glasses.faceAcc']));
    expect(s.map((l) => l.sheet)).toEqual(expect.arrayContaining(['urban/expr.happy', 'urban/face.glasses.faceAcc']));
  });

  it('peças simétricas espelham em SW/NW; a bolsa assimétrica usa linha própria', () => {
    const look = equip(defaultLook(), 'torso.crossbody').look;
    const sw = resolveLayers(look, 'SW');
    expect(sw.find((l) => l.layer === 'top')!.mirror).toBe(true);
    expect(sw.find((l) => l.layer === 'torso')).toMatchObject({ mirror: false, row: 1 });
    expect(resolveLayers(look, 'NW').find((l) => l.layer === 'torso')).toMatchObject({ mirror: false, row: 3 });
  });

  it('expressão e óculos não aparecem de costas', () => {
    const look = equip(defaultLook(), 'face.glasses').look;
    const ne = resolveLayers(look, 'NE');
    expect(ne.map((l) => l.layer)).not.toContain('face');
    // os óculos têm a linha de costas vazia (o validador de assets garante)
    const glasses = ne.find((l) => l.layer === 'faceAcc')!;
    const f = composite([glasses], sheets, cache, { width: 48, height: 64 }, 0);
    expect(f.rgba.some((v, i) => i % 4 === 3 && v > 0)).toBe(false);
  });

  it('looks aleatórios são sempre válidos', () => {
    let s = 1;
    const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 300; i++) expect(validateLook(randomLook(rand))).toEqual([]);
  });

  it('cache de recolor reaproveita sheets entre direções e quadros', () => {
    const c = new RecolorCache(palettes);
    const look = defaultLook();
    for (const d of DIRS) for (let col = 0; col < 6; col++) composite(resolveLayers(look, d), sheets, c, { width: 48, height: 64 }, col);
    expect(c.size).toBeLessThanOrEqual(5); // corpo, cabelo, topo, tênis (jeans e expressão não recolorem)
  });
});
