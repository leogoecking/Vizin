// Validação automatizada dos assets de cenário (P0.4). Pura: recebe o catálogo, o
// manifesto, a lista de PNGs presentes e as imagens decodificadas. Usada no CI.
import { gridToScreen, TILE_H, TILE_W } from '../core/iso';
import type { DecodedImage } from '../avatar/png';
import type { FurnitureCatalog } from './types';
import { mirrorAnchor } from './room';

export interface WorldAssetManifest {
  schema: string;
  licenses: Record<string, string>;
  assets: Array<{ path: string; origin: string; author: string; license: string; source?: string; method?: string }>;
}

export interface WorldAssetInput {
  catalog: FurnitureCatalog;
  manifest: WorldAssetManifest;
  /** PNGs presentes, relativas à raiz (ex.: "furniture/sofa.SE.png"). */
  files: string[];
  images: Map<string, DecodedImage>;
  allowedLicenses?: string[];
}

/** Nome de sprite: pasta/id[.orientação][.N|.W][.emissive|.front], minúsculas, números, '.' e '-'. */
export const SPRITE_NAME = /^(floors|walls|furniture)\/[a-z0-9]+(?:[.-][a-z0-9]+)*(?:\.(?:SE|SW|NE|NW|N|W))?(?:\.emissive|\.front)?$/;
/** Semitransparência só para sombra de contato, vapor e halo: alfa até este valor. Superfícies são opacas. */
export const MAX_SEMI_ALPHA = 160;

export function validateWorldAssets(input: WorldAssetInput): string[] {
  const { catalog: c, manifest, images } = input;
  const errs: string[] = [];
  const expected = new Set<string>();
  const licenses = input.allowedLicenses ?? ['LicenseRef-Vizin-AllRightsReserved'];

  const seen = new Map<string, DecodedImage | undefined>();
  const need = (sprite: string, what: string): DecodedImage | undefined => {
    if (seen.has(sprite)) return seen.get(sprite);
    const img = check(sprite, what);
    seen.set(sprite, img);
    return img;
  };
  const check = (sprite: string, what: string): DecodedImage | undefined => {
    if (!SPRITE_NAME.test(sprite)) errs.push(`${sprite}: nome fora do padrão (${what})`);
    expected.add(`${sprite}.png`);
    const img = images.get(sprite);
    if (!img) { errs.push(`${sprite}.png: arquivo ausente (${what})`); return undefined; }
    if (!img.palette) errs.push(`${sprite}.png: PNG não indexada (tipo 3 com PLTE)`);
    let semi = 0, opaque = 0, strong = 0;
    for (let i = 3; i < img.rgba.length; i += 4) {
      const a = img.rgba[i];
      if (a === 255) opaque++;
      else if (a > 0) { semi++; if (a > MAX_SEMI_ALPHA) strong++; }
    }
    if (!opaque && !semi) errs.push(`${sprite}.png: imagem vazia`);
    if (strong) errs.push(`${sprite}.png: ${strong} px com alfa entre ${MAX_SEMI_ALPHA} e 255: superfícies devem ser opacas (semitransparência só em sombra/vapor/halo)`);
    if (semi > opaque && !sprite.endsWith('.emissive')) errs.push(`${sprite}.png: semitransparência maior que a parte opaca (${semi} px)`);
    return img;
  };

  // pisos: sheet de `variants` tiles 64×32; fora do losango é transparente
  for (const m of c.floors) {
    const img = need(m.sprite, `piso ${m.id}`);
    if (!img) continue;
    if (img.width !== TILE_W * m.variants || img.height !== TILE_H) { errs.push(`${m.sprite}.png: ${img.width}×${img.height}, esperado ${TILE_W * m.variants}×${TILE_H}`); continue; }
    let outside = 0, holes = 0;
    for (let v = 0; v < m.variants; v++) for (let y = 0; y < TILE_H; y++) for (let x = 0; x < TILE_W; x++) {
      const inDiamond = Math.abs(x + 0.5 - TILE_W / 2) / (TILE_W / 2) + Math.abs(y + 0.5 - TILE_H / 2) / (TILE_H / 2) <= 1;
      const a = img.rgba[(y * img.width + v * TILE_W + x) * 4 + 3];
      if (!inDiamond && a) outside++;
      if (inDiamond && Math.abs(x + 0.5 - TILE_W / 2) / (TILE_W / 2) + Math.abs(y + 0.5 - TILE_H / 2) / (TILE_H / 2) < 0.9 && a !== 255) holes++;
    }
    if (outside) errs.push(`${m.sprite}.png: ${outside} px opacos fora do losango do tile`);
    if (holes) errs.push(`${m.sprite}.png: ${holes} px transparentes dentro do losango`);
  }

  // painéis de parede: mesma largura por variante, emissivo com o mesmo tamanho, âncora dentro
  for (const p of c.walls) {
    for (const side of ['N', 'W'] as const) {
      const img = need(p.sprite[side], `parede ${p.id} ${side}`);
      if (!img) continue;
      if (img.width % p.variants) errs.push(`${p.sprite[side]}.png: largura ${img.width} não divide em ${p.variants} variantes`);
      const [ax, ay] = p.anchor[side];
      const pw = img.width / p.variants;
      if (ax < 0 || ax > pw || ay < p.height || ay > img.height) errs.push(`${p.sprite[side]}.png: âncora ${ax},${ay} fora do painel`);
      if (p.emissive) {
        const em = need(`${p.sprite[side]}.emissive`, `emissivo da parede ${p.id}`);
        if (em && (em.width !== img.width || em.height !== img.height)) errs.push(`${p.sprite[side]}.emissive.png: tamanho difere do painel`);
      }
    }
  }

  // móveis: âncora e footprint dentro da imagem; quadros e emissivos consistentes
  for (const f of c.furniture) {
    for (const [facing, r] of Object.entries(f.rotations)) {
      if (!r || r.mirrorOf || !r.sprite) continue;
      const img = need(r.sprite, `${f.id} ${facing}`);
      if (!img) continue;
      const frames = f.frames ?? 1;
      if (img.width % frames) { errs.push(`${r.sprite}.png: largura não divide em ${frames} quadros`); continue; }
      const fw = img.width / frames;
      const anchors = [r.anchor!, mirrorAnchor(r.anchor!, fw)];
      for (const [k, [ax, ay]] of anchors.entries()) {
        const [w, h] = k === 0 ? r.footprint : [r.footprint[1], r.footprint[0]];
        // cantos do footprint no chão (z = 0), relativos à âncora
        for (const [gx, gy] of [[0, 0], [w, 0], [w, h], [0, h]]) {
          const s = gridToScreen(gx, gy);
          const x = ax + s.x, y = ay + s.y;
          if (x < -1 || y < -1 || x > fw + 1 || y > img.height + 1) {
            errs.push(`${r.sprite}.png${k ? ' (espelhado)' : ''}: canto ${gx},${gy} do footprint cai fora da imagem (${x.toFixed(0)},${y.toFixed(0)})`);
            break;
          }
        }
      }
      if (r.front && frames > 1) errs.push(`${r.sprite}: frente (P1.5b) em móvel animado não é suportada`);
      else if (r.front) {
        // P1.5b: a frente é um subconjunto EXATO da base (mesmo tamanho; cada pixel opaco igual ao da base)
        const fr = need(`${r.sprite}.front`, `frente de ${f.id}`);
        if (fr && (fr.width !== img.width || fr.height !== img.height)) errs.push(`${r.sprite}.front.png: tamanho difere da base`);
        else if (fr) {
          let diff = 0, n = 0;
          for (let i = 0; i < fr.rgba.length; i += 4) {
            if (!fr.rgba[i + 3]) continue;
            n++;
            if (fr.rgba[i] !== img.rgba[i] || fr.rgba[i + 1] !== img.rgba[i + 1] || fr.rgba[i + 2] !== img.rgba[i + 2] || fr.rgba[i + 3] !== img.rgba[i + 3]) diff++;
          }
          if (!n) errs.push(`${r.sprite}.front.png: vazia`);
          if (diff) errs.push(`${r.sprite}.front.png: ${diff} pixels diferentes da base`);
        }
      }
      if (f.emissiveFrames) {
        const em = need(`${r.sprite}.emissive`, `emissivo de ${f.id}`);
        if (em && (em.width !== fw * f.emissiveFrames || em.height !== img.height)) errs.push(`${r.sprite}.emissive.png: ${em.width}×${em.height}, esperado ${fw * f.emissiveFrames}×${img.height} (${f.emissiveFrames} quadros)`);
      }
    }
  }

  // manifesto: todo arquivo presente declarado, origem e licença aceitas; nada sobrando ou faltando
  const listed = new Map(manifest.assets.map((a) => [a.path, a]));
  for (const file of input.files) {
    if (!expected.has(file)) errs.push(`${file}: PNG não referenciada pelo catálogo (sobrando)`);
    const m = listed.get(file);
    if (!m) { errs.push(`${file}: sem entrada no ASSETS.json`); continue; }
    if (m.origin !== 'original') errs.push(`${file}: origem ${m.origin} não aceita`);
    if (!licenses.includes(m.license) || !manifest.licenses[m.license]) errs.push(`${file}: licença ${m.license} não aceita ou não descrita`);
    if (!m.author) errs.push(`${file}: sem autor`);
  }
  for (const path of listed.keys()) if (!input.files.includes(path)) errs.push(`${path}: está no ASSETS.json mas o arquivo não existe`);
  return errs;
}
