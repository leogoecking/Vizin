// Paletas indexadas (P0.3): a arte PNG é desenhada com cores-chave por canal
// (a rampa de uma cor de referência) e cada chave é trocada pela rampa da cor
// escolhida. Diferente do tint por multiplicação, cada cor do catálogo tem uma
// rampa própria (com deslocamento de matiz) e pode ficar mais clara que a chave.
// Lógica pura: sem DOM e sem PixiJS.
import type { Catalog, ColorChannel } from './types';

export interface ChannelSpec {
  /** Paleta do catálogo que alimenta o canal (skin, hair, clothing). */
  palette: string;
  /** Nome de cada degrau da rampa, do mais claro ao mais escuro; 'base' é a cor exibida no seletor. */
  steps: string[];
  /** Cor-base cuja rampa é a cor-chave usada na arte. */
  key: string;
}

export interface PaletteSpec {
  schema: string;
  channels: Record<ColorChannel, ChannelSpec>;
  /** paleta -> cor-base -> rampa (mesmo número de degraus do canal). */
  ramps: Record<string, Record<string, string[]>>;
}

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
export const hexToNum = (h: string) => parseInt(h.slice(1), 16);
export const numToHex = (n: number) => `#${n.toString(16).padStart(6, '0').toUpperCase()}`;

export const COLOR_CHANNELS: ColorChannel[] = ['skin', 'hair', 'primary', 'secondary'];

/** Cores-chave (rampa da cor de referência) de um canal. */
export function keysOf(spec: PaletteSpec, ch: ColorChannel): string[] {
  const c = spec.channels[ch];
  return spec.ramps[c.palette]?.[c.key] ?? [];
}

export function rampOf(spec: PaletteSpec, ch: ColorChannel, base: string): string[] | null {
  const c = spec.channels[ch];
  const table = spec.ramps[c.palette] ?? {};
  return table[base] ?? table[base.toUpperCase()] ?? null;
}

/** Mapa cor-chave -> cor final para os canais usados por uma peça. */
export function recolorMap(spec: PaletteSpec, channels: ColorChannel[], choice: Partial<Record<ColorChannel, string>>): Map<number, number> {
  const map = new Map<number, number>();
  for (const ch of channels) {
    const base = choice[ch];
    if (!base) continue;
    const ramp = rampOf(spec, ch, base);
    if (!ramp) throw new Error(`cor ${base} sem rampa no canal ${ch}`);
    keysOf(spec, ch).forEach((k, i) => map.set(hexToNum(k), hexToNum(ramp[i])));
  }
  return map;
}

/** Troca as cores-chave (pixels opacos ou não) preservando o alfa. Devolve uma cópia. */
export function applyRecolor(rgba: Uint8ClampedArray, map: Map<number, number>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  if (map.size === 0) return out;
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    const to = map.get((out[i] << 16) | (out[i + 1] << 8) | out[i + 2]);
    if (to === undefined) continue;
    out[i] = (to >> 16) & 255;
    out[i + 1] = (to >> 8) & 255;
    out[i + 2] = to & 255;
  }
  return out;
}

/** Erros estruturais das paletas em relação a um catálogo indexado (vazio = válido). */
export function validatePalettes(spec: PaletteSpec, catalog: Catalog): string[] {
  const errs: string[] = [];
  const seen = new Map<string, string>();
  for (const ch of COLOR_CHANNELS) {
    const c = spec.channels[ch];
    if (!c) { errs.push(`canal ${ch} sem especificação`); continue; }
    if (!c.steps.includes('base')) errs.push(`canal ${ch}: falta o degrau 'base'`);
    const bases = catalog.palettes[c.palette];
    if (!bases) { errs.push(`canal ${ch}: paleta ${c.palette} não existe no catálogo`); continue; }
    if (!bases.includes(c.key)) errs.push(`canal ${ch}: cor-chave ${c.key} fora da paleta ${c.palette}`);
    for (const base of bases) {
      const ramp = spec.ramps[c.palette]?.[base];
      if (!ramp) { errs.push(`canal ${ch}: ${base} sem rampa`); continue; }
      if (ramp.length !== c.steps.length) errs.push(`canal ${ch}: rampa de ${base} com ${ramp.length} degraus (esperado ${c.steps.length})`);
      for (const col of ramp) if (!HEX_RE.test(col)) errs.push(`canal ${ch}: cor inválida ${col}`);
      if (ramp[c.steps.indexOf('base')]?.toUpperCase() !== base.toUpperCase()) errs.push(`canal ${ch}: o degrau 'base' de ${base} deve ser a própria cor`);
    }
    // chaves distintas entre si e entre canais: senão a troca seria ambígua
    for (const k of keysOf(spec, ch)) {
      const K = k.toUpperCase();
      if (seen.has(K)) errs.push(`cor-chave ${K} repetida (${seen.get(K)} e ${ch})`);
      seen.set(K, ch);
    }
  }
  return errs;
}
