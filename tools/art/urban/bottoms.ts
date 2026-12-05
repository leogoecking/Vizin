// Partes de baixo e calçados.
import { kf, type KeyFrame } from './legend';

const rows = (from: number, to: number, f: (y: number) => string) => Array.from({ length: to - from + 1 }, (_, i) => f(from + i));
const legs = (near: string, far: string) => `.....K${near}KK${far}K.......`;

// ---------- jeans (cores fixas) ----------
const jeansNear = (y: number) => (y === 50 ? 'JjJJL' : y === 56 ? 'LLLLL' : y === 57 ? 'MMMMM' : 'jJJJL');
const jeansFar = (y: number) => (y >= 56 ? 'MMMMM' : 'LLLLM');

export const JEANS_SE: KeyFrame[] = [kf(42, [
  /* 42 */ '.....KMMMMMMMMMMMMK.......',
  /* 43 */ '.....KjJJJJJMJJJLLK.......',
  /* 44 */ '.....KjJJJJLMLJJLLK.......',
  ...rows(45, 57, (y) => legs(jeansNear(y), jeansFar(y))),
])];

// costas: perna próxima à direita, bolsos traseiros
export const JEANS_NE: KeyFrame[] = [kf(42, [
  /* 42 */ '.....KMMMMMMMMMMMMK.......',
  /* 43 */ '.....KLMMLLJJjMMjJK.......',
  /* 44 */ '.....KLLLLLMMjJJJLK.......',
  ...rows(45, 57, (y) => legs(jeansFar(y), y === 50 ? 'JjJJL' : y === 56 ? 'LLLLL' : y === 57 ? 'MMMMM' : 'jJJJL')),
])];

// ---------- jogger (primária) com cordão (secundária) e punho canelado ----------
const cuffs = (near: string, far: string) => `......K${near}K..K${far}K........`;
export const JOGGERS_SE: KeyFrame[] = [kf(42, [
  /* 42 */ '.....KPQPQPQXQPQPQK.......',
  /* 43 */ '.....KoOOOOOXOOOPPK.......',
  /* 44 */ '.....KoOOOOPQPOOPPK.......',
  ...rows(45, 54, (y) => legs(y === 49 ? 'oOOPP' : 'oOOOP', y === 51 ? 'PPQPQ' : 'PPPPQ')),
  /* 55 */ cuffs('QPQ', 'QQQ'),
  /* 56 */ cuffs('PQP', 'QPQ'),
  /* 57 */ cuffs('QPQ', 'QQQ'),
])];

export const JOGGERS_NE: KeyFrame[] = [kf(42, [
  /* 42 */ '.....KPQPQPQPQPQPQK.......',
  /* 43 */ '.....KPPPPOOOOOOOPK.......',
  /* 44 */ '.....KPPPPPQOOOOOPK.......',
  ...rows(45, 54, (y) => legs(y === 51 ? 'PPQPQ' : 'PPPPQ', y === 49 ? 'oOOPP' : 'oOOOP')),
  /* 55 */ cuffs('QQQ', 'QPQ'),
  /* 56 */ cuffs('QPQ', 'PQP'),
  /* 57 */ cuffs('QQQ', 'QPQ'),
])];

// ---------- tênis: cabedal primário, solado secundário; bico para o lado do olhar ----------
export const SNEAKERS_SE: KeyFrame[] = [kf(58, [
  /* 58 */ '....KPOOQOKKKPPQPPKK......',
  /* 59 */ '....KPOOOOPOKPPPPPQPK.....',
  /* 60 */ '....KYXXXXXXKYXXXXXXK.....',
  /* 61 */ '.....KKKKKKKKKKKKKKK......',
])];

// costas: contraforte do calcanhar, sem bico
export const SNEAKERS_NE: KeyFrame[] = [kf(58, [
  /* 58 */ '....KQPPPQKKKQOOOPKK......',
  /* 59 */ '....KPPPPPPKPOOOOOOPK.....',
  /* 60 */ '....KYXXXXYKYXXXXXXYK.....',
  /* 61 */ '.....KKKKKKKKKKKKKKK......',
])];
