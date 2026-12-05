// Amostra de arte final da proposta D (P0.2.1): sprite desenhado pixel a pixel,
// sem gerador procedural. Um quadro SE (idle0) no mesmo quadro 48×64 e pivô
// (24, 62) do catálogo; o idle1 é derivado deslocando o tronco 1 px (como o bob).
// Rampas com deslocamento de matiz (sombras para o vermelho/magenta, luz quente,
// rim light frio no cabelo), o que o tint por multiplicação não permite.
//
// Cada linha cobre x = 12..37 (26 colunas); '.' é transparente.

export const SAMPLE_X0 = 12;
export const SAMPLE_Y0 = 5;

export const SAMPLE_PALETTE: Record<string, number> = {
  K: 0x161b26, // contorno escuro neutro
  // cabelo castanho-escuro
  C: 0x150f0d, B: 0x2a1e19, A: 0x45332a, W: 0x6e5242, R: 0x56607e,
  // pele (#A86B4A do catálogo, com sombra puxada para o vermelho)
  s: 0xc48a62, S: 0xa86b4a, T: 0x8a5138, U: 0x66392c,
  // rosto
  E: 0x1d1a22, w: 0xffffff, b: 0x2a1d18, m: 0x5a2630, p: 0xc86c5c,
  // moletom coral (#E88B80), sombra para o magenta
  o: 0xf6ab9c, O: 0xe88b80, P: 0xc76b6e, Q: 0x9a4f5e,
  // creme (ponteira, tênis) e solado
  n: 0xf4e9d7, N: 0xc9bfb4, z: 0xede6da, V: 0x9e968d,
  // jeans
  j: 0x4a6496, J: 0x34466a, L: 0x27314f, M: 0x1a2238,
};

const near = (r: number) => (r === 33 ? 'oOQ' : r === 38 ? 'PQP' : 'oOP');
const far = (r: number) => (r === 38 ? 'QQ' : 'PQ');
const TORSO: Record<number, string> = {
  27: 'OooOOQOOQOPPQ', 28: 'OooOOQOOQOPPQ', 29: 'OoOOOQOOQOPPQ', 30: 'OOOOOnOOnOPPQ',
  31: 'POOOOOOOOOPPQ', 32: 'POOOOPOOOOPPQ', 33: 'POQQQQQQQQPPQ', 34: 'POQOOOOOPQPPQ',
  35: 'POQOOOOOPQPPQ', 36: 'POOOOOOOPPPPQ', 37: 'POOOOOOOOOPPQ', 38: 'POOOOOOOOOPPQ',
  39: 'POOOOOOOOOPPQ', 40: 'POOOOOOOOOPPQ',
};
const body = (r: number) =>
  r <= 38 ? `..K${near(r)}${TORSO[r]}${far(r)}K....`
    : `..K${r === 39 ? 'sST' : 'STT'}${TORSO[r]}${r === 39 ? 'TT' : 'UT'}K....`;
const leg = (r: number) => {
  const n = r === 50 ? 'JjJJL' : r === 56 ? 'LLLLL' : r === 57 ? 'MMMMM' : 'jJJJL';
  const f = r === 56 || r === 57 ? 'MMMMM' : 'LLLLM';
  return `.....K${n}KK${f}K.......`;
};

export const SAMPLE_ROWS: string[] = [
  /* 5 */ '..........................',
  /* 6 */ '........KKKKKKK...........',
  /* 7 */ '......KKAAWWAABKK.........',
  /* 8 */ '.....KAAWWWAABBBRK........',
  /* 9 */ '....KBAAWAAABBBBBRK.......',
  /* 10 */ '...KBBAAAABBBBBBBBRK......',
  /* 11 */ '...KCBBBBBBBCBBBBBBRK.....',
  /* 12 */ '..KCCBBBBCBBBBBCBBBBRK....',
  /* 13 */ '..KCCBBBBBBBBBBBBBBBRK....',
  /* 14 */ '..KCBBBBCBbbbSBSbbSSK.....',
  /* 15 */ '..KCBBBTSsEEwSSSEwSSK.....',
  /* 16 */ '..KCBBBTUSSEESSSEESTK.....',
  /* 17 */ '..KCCBBTSSSEESSSEESSK.....',
  /* 18 */ '...KCCKTSSppSSSSSSTSK.....',
  /* 19 */ '....KKTTSSSSSSSSmSSSK.....',
  /* 20 */ '.....KTTSSSSSSmmSSSK......',
  /* 21 */ '......KTTSSSSSSSSSTK......',
  /* 22 */ '.......KUTTSSSSSTTK.......',
  /* 23 */ '...........KUUUUK.........',
  /* 24 */ '.......KKPPQTTUUQPPKK.....',
  /* 25 */ '.....KKOOOPPQUUQPPOKK.....',
  /* 26 */ '...KoOOOOOPPQQPPOOOOPK....',
  ...[27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40].map(body),
  /* 41 */ '...KKKQPQPQPQPQPQPQKK.....',
  /* 42 */ '.....KMMMMMMMMMMMMK.......',
  /* 43 */ '.....KjJJJJJMJJJLLK.......',
  /* 44 */ '.....KjJJJJLMLJJLLK.......',
  ...Array.from({ length: 13 }, (_, i) => leg(45 + i)),
  /* 58 */ '....KNnnnnKKKNNNNNKK......',
  /* 59 */ '....KNnnnnNnKNNNNNVNK.....',
  /* 60 */ '....KVzzzzzzKVzzzzzzK.....',
  /* 61 */ '.....KKKKKKKKKKKKKKK......',
];

/** Converte a amostra em quadros RGBA 48×64: [idle0, idle1]. */
export function sampleFrames(): Array<Array<number | null>> {
  const W = 48;
  const H = 64;
  const frame0: Array<number | null> = new Array(W * H).fill(null);
  SAMPLE_ROWS.forEach((row, j) => {
    if (row.length !== 26) throw new Error(`linha ${SAMPLE_Y0 + j} com ${row.length} colunas`);
    [...row].forEach((ch, i) => {
      if (ch === '.') return;
      const c = SAMPLE_PALETTE[ch];
      if (c === undefined) throw new Error(`cor desconhecida '${ch}' na linha ${SAMPLE_Y0 + j}`);
      frame0[(SAMPLE_Y0 + j) * W + SAMPLE_X0 + i] = c;
    });
  });
  // idle1: cabeça e tronco (até a barra, y ≤ 41) descem 1 px; pernas e pés ficam
  const frame1: Array<number | null> = frame0.slice();
  for (let y = 41; y >= 5; y--) {
    for (let x = 0; x < W; x++) {
      frame1[(y + 1) * W + x] = frame0[y * W + x] ?? (y + 1 > 41 ? frame0[(y + 1) * W + x] : null);
    }
  }
  for (let x = 0; x < W; x++) frame1[5 * W + x] = null;
  return [frame0, frame1];
}
