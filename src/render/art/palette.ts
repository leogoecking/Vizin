// Paleta do Art Bible (seção 03).
export const PAL = {
  azulNoite: 0x111827,
  azulPetroleo: 0x203b46,
  grafite: 0x252b35,
  madeira: 0x594237,
  ambar: 0xf5b86b,
  creme: 0xf4e9d7,
  ciano: 0x76ced4,
  coral: 0xe88b80,
  verdeFloresta: 0x182f26,
  verdeLima: 0xb6ef99,
} as const;

/** Cor ambiente noturna aplicada por multiplicação (mapa de luz). */
export const AMBIENT = 0x56648a;

// Variações para a POC de avatar modular (aplicadas por tint).
export const SKIN_TONES = [0xf3cfb3, 0xd9a07a, 0xa86b4a, 0x6e432c];
export const HAIR_COLORS = [0x2b1d16, 0x6b3e26, 0xd9a55b, PAL.coral, PAL.ciano];
export const OUTFIT_COLORS = [PAL.coral, PAL.verdeLima, PAL.ciano, PAL.creme, PAL.ambar];
export const HAIR_STYLES = ['short', 'curly', 'long'] as const;
export const OUTFIT_STYLES = ['hoodie', 'tee'] as const;
