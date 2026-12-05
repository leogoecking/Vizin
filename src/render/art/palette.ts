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

/** Cor ambiente noturna padrão, aplicada por multiplicação (mapa de luz). Consolidada na P0.3. */
export const AMBIENT = 0x6a789e;
/** Variação clara avaliada na P0.2.1; virou o padrão na P0.3 (mesmo valor de AMBIENT). */
export const AMBIENT_SOFT = AMBIENT;
/** Ambiente histórico da P0.1–P0.2.1, mais escuro. Disponível pela tecla N para comparação. */
export const AMBIENT_P02 = 0x56648a;

/** Luz mínima aplicada aos avatares à noite (modo legibilidade). */
export const LEGIBILITY_FLOOR = 0xb4b9cc;
