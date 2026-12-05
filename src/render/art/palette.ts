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
/** Variação mais clara em avaliação na P0.2.1 (mesmo matiz azul, ~+20% de luminância). */
export const AMBIENT_SOFT = 0x6a789e;

/** Luz mínima aplicada aos avatares à noite (modo legibilidade). */
export const LEGIBILITY_FLOOR = 0xb4b9cc;
