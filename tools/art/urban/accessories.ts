// Acessórios: boné (copa primária, aba secundária), óculos (cores fixas) e
// bolsa transversal assimétrica (bolsa primária, alça secundária) nas 4 direções.
import { kf, type KeyFrame } from './legend';

export const CAP_SE: KeyFrame[] = [kf(5, [
  /* 5 */ '.........KKKKKK...........',
  /* 6 */ '.......KKOoooOOKK.........',
  /* 7 */ '.....KKOooOOOOOOPKK.......',
  /* 8 */ '....KOoOOOOOOOOOPPK.......',
  /* 9 */ '...KOOOOOOOOOOOOPPPK......',
  /* 10 */ '...KOOOOOOOOOOOOOPPK......',
  /* 11 */ '..KPOOOOOOOOOOOOOPPQK.....',
  /* 12 */ '..KQPPPPPPPPPPPPPPQQXXXK..',
  /* 13 */ '..KKKKKKKKKKKKKZXXXXXXXK..',
  /* 14 */ '....................KKKK..',
])];

export const CAP_NE: KeyFrame[] = [kf(5, [
  /* 5 */ '.........KKKKKK...........',
  /* 6 */ '.......KKOoooOOKK.........',
  /* 7 */ '.....KKOooOOOOOOPKK.......',
  /* 8 */ '....KOoOOOOOOOOOPPK.......',
  /* 9 */ '...KOOOOOOOOOOOOPPPK......',
  /* 10 */ '...KOOOOOOKKOOOOOPPK......',
  /* 11 */ '..KPOOOOOKXXKOOOOPPQK.....',
  /* 12 */ '..KQPPPPPKXXKPPPPPQQK.....',
  /* 13 */ '..KKKKKKKKKKKKKKKKKKK.....',
])];

export const GLASSES_SE: KeyFrame[] = [kf(14, [
  /* 14 */ '........gggggg.ggggg......',
  /* 15 */ '.........gl..gggl..g......',
  /* 16 */ '.........g...g.g...g......',
  /* 17 */ '.........g...g.g...g......',
  /* 18 */ '.........ggggg.ggggg......',
])];

const strap = (from: number, to: number, x0: number, dx: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => {
    const x = x0 + dx * i;
    return '.'.repeat(x) + (dx > 0 ? 'ZY' : 'YZ') + '.'.repeat(Math.max(0, 24 - x));
  });

const BAG = (x: number) => [
  '.'.repeat(x + 1) + 'KKKKKKK',
  '.'.repeat(x) + 'KoOOOOOPK',
  '.'.repeat(x) + 'KPPPPPPQK',
  '.'.repeat(x) + 'KOOOXOOPK',
  '.'.repeat(x) + 'KOOOOOOPK',
  '.'.repeat(x) + 'KPPPPPPQK',
  '.'.repeat(x + 1) + 'KKKKKKK',
];

// Frente: a alça sai do ombro DIREITO do personagem (esquerda da tela) até o quadril esquerdo dele.
export const CROSSBODY_SE: KeyFrame[] = [kf(26, [...strap(26, 34, 5, 1), ...BAG(12)])];
export const CROSSBODY_SW: KeyFrame[] = [kf(26, [...strap(26, 34, 6, 1), ...BAG(13)])];

// Costas: a alça cruza as costas do ombro direito (direita da tela) ao quadril esquerdo;
// a bolsa aparece só como uma ponta saindo pela lateral esquerda.
const BAG_SIDE = [
  '...KKKK',
  '..KoOPK',
  '..KPPQK',
  '..KOOPK',
  '..KPPQK',
  '...KKKK',
];
export const CROSSBODY_NE: KeyFrame[] = [kf(26, strap(26, 36, 18, -1)), kf(35, BAG_SIDE)];
export const CROSSBODY_NW: KeyFrame[] = [kf(26, strap(26, 36, 17, -1)), kf(35, BAG_SIDE.map((r) => '.' + r))];
