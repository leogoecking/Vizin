// Corpo (pele). Tronco, braços e pernas ficam dentro da silhueta das roupas
// obrigatórias (topo, parte de baixo e calçados); aparecem o rosto, o pescoço e as mãos.
import { kf, mirrorKF, type KeyFrame } from './legend';

const TORSO = 'TSSSSSSSSSSTT';
const arms = (y: number) =>
  y <= 38 ? `..KsSS${TORSO}TUK....` : y === 39 ? `..KsST${TORSO}TTK....` : `..KSTT${TORSO}UTK....`;
const leg = (y: number) => (y >= 55 ? '......KSSTK..KTTTK........' : '.....KsSSSTKKTTTTUK.......');

const HEAD_SE = [
  /* 8 */ '........KKKKKK............',
  /* 9 */ '......KKSSSSSSKK..........',
  /* 10 */ '.....KSSSSSSSSSSKK........',
  /* 11 */ '....KSSSSSSSSSSSSSK.......',
  /* 12 */ '....KSSSSSSSSSSSSSSK......',
  /* 13 */ '...KTSSSSSSSSSSSSSSSK.....',
  /* 14 */ '...KTSSSSSSSSSSSSSSSK.....',
  /* 15 */ '...KTSSTsSSSSSSSSSSSK.....',
  /* 16 */ '...KTSSTUSSSSSSSSSSTK.....',
  /* 17 */ '...KTSSTSSSSSSSSSSSSK.....',
  /* 18 */ '...KTTSSSSSSSSSSSSTSK.....',
  /* 19 */ '....KKTTSSSSSSSSSSSSK.....',
  /* 20 */ '.....KTTSSSSSSSSSSSK......',
  /* 21 */ '......KTTSSSSSSSSSTK......',
  /* 22 */ '.......KUTTSSSSSTTK.......',
  /* 23 */ '...........KUUUUK.........',
  /* 24 */ '...........KTTUUK.........',
];

const REST = [
  /* 25 */ '......KSSSSSSSSSSSSK......',
  /* 26 */ '...KsSSSSSSSSSSSSSTK......',
  ...Array.from({ length: 15 }, (_, i) => arms(26 + i + 1)).slice(0, 14),
  /* 41 */ '...KKKTSSSSSSSSSSTTKK.....',
  /* 42 */ '.....KSSSSSSSSSSSSK.......',
  /* 43 */ '.....KsSSSSSTSSSTTK.......',
  /* 44 */ '.....KsSSSSTKTSSTTK.......',
  ...Array.from({ length: 13 }, (_, i) => leg(45 + i)),
  /* 58 */ '....KSSSSSKKKTTTTTKK......',
  /* 59 */ '....KSSSSSSSKTTTTTTTK.....',
  /* 60 */ '....KTTTTTTTKUUUUUUUK.....',
  /* 61 */ '.....KKKKKKKKKKKKKKK......',
];

export const BODY_SE: KeyFrame[] = [kf(8, [...HEAD_SE, ...REST])];

// Costas: a silhueta 3/4 se inverte (ombro e perna próximos à direita); sem rosto.
const HEAD_NE_INNER = HEAD_SE.map((r, j) => {
  const y = 8 + j;
  if (y < 13 || y > 18) return r;
  // remove sombra de rosto e orelha esquerda; o espelho leva a orelha para o lado do olhar
  return r.replace(/^(\.\.\.K)T/, '$1S').replace(/STs|STU|STS/, (m) => m);
});
export const BODY_NE: KeyFrame[] = [mirrorKF(kf(8, [...HEAD_NE_INNER, ...REST]))];
