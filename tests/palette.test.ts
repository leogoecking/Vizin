import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { applyRecolor, hexToNum, keysOf, rampOf, recolorMap, validatePalettes, type PaletteSpec } from '../src/avatar/palette';
import { decodePNG } from '../src/avatar/png';
import { encodeIndexedPNG, encodePNG } from '../tools/png';
import { catalog } from '../src/avatar/outfit';
import { ramp } from '../tools/art/ramps';

const spec = JSON.parse(readFileSync('assets/avatar/palettes.json', 'utf8')) as PaletteSpec;
const inflate = (b: Uint8Array) => new Uint8Array(inflateSync(b));
const lum = (h: string) => { const n = hexToNum(h); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };

describe('paletas indexadas', () => {
  it('há rampa para toda cor do catálogo, com o degrau base igual à cor', () => {
    for (const [ch, c] of Object.entries(spec.channels)) {
      const bi = c.steps.indexOf('base');
      for (const base of catalog.palettes[c.palette]) {
        const r = rampOf(spec, ch as 'skin', base)!;
        expect(r, `${ch} ${base}`).toHaveLength(c.steps.length);
        expect(r[bi]).toBe(base.toUpperCase());
      }
    }
    expect(validatePalettes(spec, catalog)).toEqual([]);
  });

  it('rampas preservam a tonalidade: luz > base > sombra > profunda', () => {
    for (const [name, table] of Object.entries(spec.ramps)) {
      for (const [base, r] of Object.entries(table)) {
        expect(lum(r[0]), `${name} ${base} luz`).toBeGreaterThan(lum(r[1]));
        expect(lum(r[1]), `${name} ${base} sombra`).toBeGreaterThan(lum(r[2]));
        expect(lum(r[2]), `${name} ${base} profunda`).toBeGreaterThan(lum(r[3]));
      }
    }
  });

  it('palettes.json está em sincronia com o gerador de rampas', () => {
    const kind = { skin: 'skin', hair: 'hair', clothing: 'clothing' } as const;
    for (const [name, table] of Object.entries(spec.ramps)) {
      for (const [base, r] of Object.entries(table)) expect(r, `${name} ${base}`).toEqual(ramp(base, kind[name as 'skin']));
    }
  });

  it('cores-chave não se repetem entre canais (troca sem ambiguidade)', () => {
    const all = (['skin', 'hair', 'primary', 'secondary'] as const).flatMap((ch) => keysOf(spec, ch));
    expect(new Set(all).size).toBe(all.length);
  });

  it('troca só as cores-chave, preserva alfa e cores fixas', () => {
    const keys = keysOf(spec, 'primary').map(hexToNum);
    const px = new Uint8ClampedArray([
      keys[1] >> 16, (keys[1] >> 8) & 255, keys[1] & 255, 255,
      keys[2] >> 16, (keys[2] >> 8) & 255, keys[2] & 255, 77,
      0x16, 0x1b, 0x26, 255, // contorno
      0, 0, 0, 0,
    ]);
    const target = rampOf(spec, 'primary', '#76CED4')!.map(hexToNum);
    const out = applyRecolor(px, recolorMap(spec, ['primary'], { primary: '#76CED4' }));
    expect([...out.slice(0, 4)]).toEqual([target[1] >> 16, (target[1] >> 8) & 255, target[1] & 255, 255]);
    expect([...out.slice(4, 8)]).toEqual([target[2] >> 16, (target[2] >> 8) & 255, target[2] & 255, 77]);
    expect([...out.slice(8)]).toEqual([0x16, 0x1b, 0x26, 255, 0, 0, 0, 0]);
    expect([...px.slice(0, 3)]).toEqual([keys[1] >> 16, (keys[1] >> 8) & 255, keys[1] & 255]); // original intacto
  });

  it('a troca indexada pode clarear (impossível com multiply)', () => {
    const key = keysOf(spec, 'primary')[1]; // coral
    const white = rampOf(spec, 'primary', '#F2F2F2')![1];
    expect(lum(white)).toBeGreaterThan(lum(key));
    // multiply: coral × branco = coral; nunca chega ao branco
    const n = hexToNum(key);
    expect(Math.round(((n >> 16) * 0xf2) / 255)).toBeLessThan(0xf2);
  });

  it('cor sem rampa gera erro claro', () => {
    expect(() => recolorMap(spec, ['primary'], { primary: '#123456' })).toThrow(/sem rampa/);
  });
});

describe('PNG', () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 10, 20, 30, 255, 10, 20, 30, 255, 1, 2, 3, 255, 0, 0, 0, 0]);
  it('indexada: ida e volta sem perda, transparência preservada', () => {
    const img = decodePNG(new Uint8Array(encodeIndexedPNG(3, 2, rgba)), inflate);
    expect(img.width).toBe(3);
    expect([...img.rgba]).toEqual([...rgba]);
    expect(img.palette!.length).toBeLessThanOrEqual(4);
  });
  it('RGBA: ida e volta sem perda', () => {
    expect([...decodePNG(new Uint8Array(encodePNG(3, 2, rgba)), inflate).rgba]).toEqual([...rgba]);
  });
  it('rejeita arquivo que não é PNG', () => {
    expect(() => decodePNG(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), inflate)).toThrow();
  });
});
