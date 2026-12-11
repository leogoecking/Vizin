// Validação automatizada dos assets PNG de um catálogo (pura: recebe as imagens
// já decodificadas e o manifesto). Usada nos testes/CI e pelo build da arte.
import type { DecodedImage } from './png';
import { keysOf, COLOR_CHANNELS, hexToNum, type PaletteSpec } from './palette';
import { requiredPortraits, requiredSheets } from './outfit';
import type { Catalog, Channel, ColorChannel } from './types';

export interface AssetEntry {
  path: string;
  origin: string;
  author: string;
  license: string;
  source?: string;
  method?: string;
}
export interface AssetManifest {
  schema: string;
  licenses: Record<string, string>;
  assets: AssetEntry[];
}

export interface AssetInput {
  catalog: Catalog;
  palettes: PaletteSpec;
  manifest: AssetManifest;
  /** Caminhos (relativos a art.root) de todas as PNGs presentes. */
  files: string[];
  /** Imagens decodificadas por id de sheet ("urban/body", "urban/portrait/body"). */
  images: Map<string, DecodedImage>;
  /** Licenças aceitas no repositório. */
  allowedLicenses?: string[];
  allowedOrigins?: string[];
}

export const FOOT_ROW = 61;
const DEFAULT_LICENSES = ['LicenseRef-Vizin-AllRightsReserved'];
const DEFAULT_ORIGINS = ['original'];

/** Lista de problemas (vazio = válido). Cada mensagem começa pelo arquivo. */
export function validateAssets(input: AssetInput): string[] {
  const { catalog: c, palettes, manifest, images } = input;
  const errs: string[] = [];
  const W = c.frame.width;
  const H = c.frame.height;
  const cols = c.frame.columns.length;
  const allKeys = new Map<number, ColorChannel>();
  for (const ch of COLOR_CHANNELS) for (const k of keysOf(palettes, ch)) allKeys.set(hexToNum(k), ch);

  // P1.5b: colunas de sentar precisam do pivô do quadril; as de pé seguem a regra dos pés
  const seated = c.frame.columns.map((n) => n.startsWith('sit'));
  const hip = c.frame.seatPivot;
  if (seated.some(Boolean) && !hip) errs.push('catalog.json: colunas de sentar sem frame.seatPivot (pivô do quadril)');
  const expected = new Set<string>();
  const licenses = input.allowedLicenses ?? DEFAULT_LICENSES;
  const origins = input.allowedOrigins ?? DEFAULT_ORIGINS;

  const checkColors = (file: string, img: DecodedImage, channels: Channel[]) => {
    if (c.art?.colorMode === 'indexed' && !img.palette) errs.push(`${file}: PNG não indexada (tipo 3 com PLTE)`);
    const declared = new Set(channels.filter((ch): ch is ColorChannel => ch !== 'none'));
    const bad = new Set<string>();
    let semi = 0;
    for (let i = 0; i < img.rgba.length; i += 4) {
      const a = img.rgba[i + 3];
      if (a === 0) continue;
      if (a !== 255) semi++;
      const rgb = (img.rgba[i] << 16) | (img.rgba[i + 1] << 8) | img.rgba[i + 2];
      const ch = allKeys.get(rgb);
      if (ch && !declared.has(ch)) bad.add(ch);
    }
    if (semi) errs.push(`${file}: ${semi} pixels semitransparentes (a arte de produção é opaca ou transparente)`);
    for (const ch of bad) errs.push(`${file}: usa cores-chave do canal ${ch}, que a peça não declara`);
    // canal declarado sem nenhuma cor-chave: o seletor de cor não teria efeito
    for (const ch of declared) {
      const keys = new Set(keysOf(palettes, ch).map(hexToNum));
      let found = false;
      for (let i = 0; i < img.rgba.length && !found; i += 4) {
        if (img.rgba[i + 3] && keys.has((img.rgba[i] << 16) | (img.rgba[i + 1] << 8) | img.rgba[i + 2])) found = true;
      }
      if (!found) errs.push(`${file}: declara o canal ${ch} mas não usa nenhuma de suas cores-chave`);
    }
  };

  for (const b of c.bodies) {
    for (const req of requiredSheets(b.id, c)) {
      const file = `${req.sheet}.png`;
      expected.add(file);
      const img = images.get(req.sheet);
      if (!img) { errs.push(`${file}: arquivo obrigatório ausente`); continue; }
      if (img.width !== W * cols || img.height !== H * req.rows) {
        errs.push(`${file}: ${img.width}×${img.height}, esperado ${W * cols}×${H * req.rows} (${cols} colunas × ${req.rows} direções)`);
        continue;
      }
      const isBody = req.item === null && req.sheet.endsWith('/body');
      const isFrontOnly = req.sheet.includes('/expr.') || req.piece?.layer === 'faceAcc';
      for (let row = 0; row < req.rows; row++) {
        for (let col = 0; col < cols; col++) {
          let n = 0, maxY = -1, edge = false, onHip = false;
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const a = img.rgba[(((row * H + y) * img.width) + col * W + x) * 4 + 3];
            if (!a) continue;
            n++;
            if (y > maxY) maxY = y;
            if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
            if (hip && y === hip[1] && Math.abs(x - hip[0]) <= 2) onHip = true;
          }
          const at = `${file} [linha ${row}, coluna ${c.frame.columns[col]}]`;
          if (edge) errs.push(`${at}: pixels na borda do quadro (seriam cortados)`);
          if (maxY > FOOT_ROW) errs.push(`${at}: desce abaixo do pivô (y=${maxY} > ${FOOT_ROW})`);
          if (isBody && !seated[col] && maxY !== FOOT_ROW) errs.push(`${at}: os pés do corpo devem tocar y=${FOOT_ROW} (pivô ${c.frame.pivot.join(',')}), estão em ${maxY}`);
          // sentado: o corpo apoia na linha do quadril (sobre o pivô) e não sobe acima dela com a base
          if (isBody && seated[col] && hip && (!onHip || maxY < hip[1])) errs.push(`${at}: o corpo sentado deve ocupar a linha do quadril (${hip.join(',')})`);
          const expectEmpty = isFrontOnly && row === 1;
          // sentado de costas, os pés ficam sob o assento (P1.5b): tênis podem não aparecer
          const hiddenFeet = seated[col] && row === 1 && req.piece?.layer === 'shoes';
          if (!expectEmpty && !hiddenFeet && n === 0 && !(req.item?.asymmetric === false && row === 1 && req.piece?.layer === 'hairBack')) {
            errs.push(`${at}: quadro vazio`);
          }
          if (expectEmpty && n > 0) errs.push(`${at}: peça só de frente com pixels na vista de costas`);
        }
      }
      // simetria: peças simétricas usam 2 linhas (o renderizador espelha); assimétricas, 4
      if (req.item && req.rows !== (req.item.asymmetric ? 4 : 2)) errs.push(`${file}: número de direções incompatível com asymmetric=${req.item.asymmetric}`);
      checkColors(file, img, req.piece ? req.piece.channels ?? [req.piece.channel] : req.sheet.endsWith('/body') ? ['skin'] : ['none']);
    }
    for (const req of requiredPortraits(b.id, c)) {
      const file = `${req.sheet}.png`;
      expected.add(file);
      const img = images.get(req.sheet);
      if (!img) { errs.push(`${file}: arquivo obrigatório ausente`); continue; }
      if (img.width !== c.portrait!.width || img.height !== c.portrait!.height) {
        errs.push(`${file}: ${img.width}×${img.height}, esperado ${c.portrait!.width}×${c.portrait!.height}`);
        continue;
      }
      checkColors(file, img, req.piece ? req.piece.channels ?? [req.piece.channel] : req.sheet.endsWith('/body') ? ['skin'] : ['none']);
    }
  }

  // arquivos sobrando e manifesto de origem/licença
  for (const f of input.files) if (!expected.has(f)) errs.push(`${f}: PNG sem uso no catálogo (órfã)`);
  const byPath = new Map(manifest.assets.map((a) => [a.path, a]));
  for (const f of expected) {
    const e = byPath.get(f);
    if (!e) { errs.push(`${f}: sem entrada no manifesto ASSETS.json (origem e licença)`); continue; }
    if (!licenses.includes(e.license)) errs.push(`${f}: licença ${e.license} não aceita`);
    if (!manifest.licenses[e.license]) errs.push(`${f}: licença ${e.license} sem descrição no manifesto`);
    if (!origins.includes(e.origin)) errs.push(`${f}: origem "${e.origin}" não aceita`);
    if (!e.author?.trim()) errs.push(`${f}: autor não informado`);
  }
  for (const e of manifest.assets) if (!expected.has(e.path)) errs.push(`${e.path}: entrada do manifesto sem arquivo correspondente`);
  return errs;
}
