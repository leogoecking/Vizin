import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { validateAssets, type AssetInput, type AssetManifest } from '../src/avatar/assets';
import { decodePNG, type DecodedImage } from '../src/avatar/png';
import { catalog, validateCatalog } from '../src/avatar/outfit';
import { validatePalettes, type PaletteSpec } from '../src/avatar/palette';

const ROOT = 'assets/avatar';
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const files = walk(ROOT).filter((f) => f.endsWith('.png')).map((f) => relative(ROOT, f));
const decode = (p: string) => decodePNG(new Uint8Array(readFileSync(p)), (b) => new Uint8Array(inflateSync(b)));
const images = new Map(files.map((f) => [f.replace(/\.png$/, ''), decode(join(ROOT, f))]));
const palettes = JSON.parse(readFileSync(join(ROOT, 'palettes.json'), 'utf8')) as PaletteSpec;
const manifest = JSON.parse(readFileSync(join(ROOT, 'ASSETS.json'), 'utf8')) as AssetManifest;
const real: AssetInput = { catalog, palettes, manifest, files, images };

const clone = (img: DecodedImage): DecodedImage => ({ ...img, rgba: new Uint8ClampedArray(img.rgba) });
const withImage = (id: string, f: (img: DecodedImage) => DecodedImage | undefined): AssetInput => {
  const m = new Map(images);
  const next = f(clone(images.get(id)!));
  if (next) m.set(id, next); else m.delete(id);
  return { ...real, images: m };
};
const setPx = (img: DecodedImage, x: number, y: number, rgba: number[]) => img.rgba.set(rgba, (y * img.width + x) * 4);

describe('assets PNG do catálogo de produção', () => {
  it('catálogo e paletas válidos', () => {
    expect(catalog.art).toEqual({ source: 'png', colorMode: 'indexed', root: 'assets/avatar' });
    expect(validateCatalog(catalog)).toEqual([]);
    expect(validatePalettes(palettes, catalog)).toEqual([]);
  });

  it('todos os assets reais passam na validação', () => {
    expect(validateAssets(real)).toEqual([]);
  });

  it('as PNGs são indexadas (tipo 3) e pequenas', () => {
    for (const f of files) {
      const bytes = readFileSync(join(ROOT, f));
      expect(bytes[25], f).toBe(3);
      expect(bytes.length, f).toBeLessThan(8 * 1024);
    }
  });

  it('detecta arquivo obrigatório ausente', () => {
    expect(validateAssets(withImage('urban/head.cap.head', () => undefined))).toContain('urban/head.cap.head.png: arquivo obrigatório ausente');
  });

  it('detecta dimensões erradas (layout de quadros)', () => {
    const e = validateAssets(withImage('urban/body', (i) => ({ ...i, width: 240 })));
    expect(e.some((m) => m.startsWith('urban/body.png: 240×128'))).toBe(true);
  });

  it('detecta peça assimétrica com só 2 direções', () => {
    const e = validateAssets(withImage('urban/torso.crossbody.torso', (i) => ({ ...i, height: 128, rgba: i.rgba.slice(0, 288 * 128 * 4) })));
    expect(e.some((m) => m.includes('torso.crossbody.torso.png: 288×128, esperado 288×256'))).toBe(true);
  });

  it('detecta pixel na borda do quadro e abaixo do pivô', () => {
    const e = validateAssets(withImage('urban/top.hoodie.top', (i) => { setPx(i, 48 + 47, 10, [255, 0, 0, 255]); setPx(i, 10, 63, [255, 0, 0, 255]); return i; }));
    expect(e).toContain('urban/top.hoodie.top.png [linha 0, coluna idle1]: pixels na borda do quadro (seriam cortados)');
    expect(e.some((m) => m.includes('[linha 0, coluna idle0]: desce abaixo do pivô'))).toBe(true);
  });

  it('detecta pés do corpo fora do pivô', () => {
    const e = validateAssets(withImage('urban/body', (i) => {
      for (let x = 0; x < 48; x++) setPx(i, x, 61, [0, 0, 0, 0]);
      return i;
    }));
    expect(e.some((m) => m.includes('urban/body.png [linha 0, coluna idle0]: os pés do corpo devem tocar y=61'))).toBe(true);
  });

  it('detecta semitransparência e transparência quebrada', () => {
    const e = validateAssets(withImage('urban/face.glasses.faceAcc', (i) => { setPx(i, 22, 16, [207, 239, 242, 128]); return i; }));
    expect(e.some((m) => m.includes('face.glasses.faceAcc.png: 1 pixels semitransparentes'))).toBe(true);
  });

  it('detecta peça só de frente com pixels nas costas', () => {
    const e = validateAssets(withImage('urban/expr.happy', (i) => { setPx(i, 20, 64 + 16, [29, 26, 34, 255]); return i; }));
    expect(e).toContain('urban/expr.happy.png [linha 1, coluna idle0]: peça só de frente com pixels na vista de costas');
  });

  it('detecta cor-chave de canal não declarado', () => {
    // jeans é pré-colorido (canal none): uma cor-chave primária nele seria recolorida por engano
    const key = palettes.ramps.clothing[palettes.channels.primary.key][1];
    const n = parseInt(key.slice(1), 16);
    const e = validateAssets(withImage('urban/bottom.jeans.bottom', (i) => { setPx(i, 20, 46, [n >> 16, (n >> 8) & 255, n & 255, 255]); return i; }));
    expect(e).toContain('urban/bottom.jeans.bottom.png: usa cores-chave do canal primary, que a peça não declara');
  });

  it('detecta PNG órfã e falta de origem/licença', () => {
    const e = validateAssets({
      ...real,
      files: [...files, 'urban/top.extra.top.png'],
      manifest: { ...manifest, assets: manifest.assets.filter((a) => a.path !== 'urban/body.png').map((a) => (a.path === 'urban/head.cap.head.png' ? { ...a, license: 'CC-BY-NC-4.0', origin: 'web' } : a)) },
    });
    expect(e).toContain('urban/top.extra.top.png: PNG sem uso no catálogo (órfã)');
    expect(e).toContain('urban/body.png: sem entrada no manifesto ASSETS.json (origem e licença)');
    expect(e).toContain('urban/head.cap.head.png: licença CC-BY-NC-4.0 não aceita');
    expect(e).toContain('urban/head.cap.head.png: origem "web" não aceita');
  });

  it('detecta PNG não indexada', () => {
    const e = validateAssets(withImage('urban/body', (i) => ({ ...i, palette: undefined })));
    expect(e).toContain('urban/body.png: PNG não indexada (tipo 3 com PLTE)');
  });
});
