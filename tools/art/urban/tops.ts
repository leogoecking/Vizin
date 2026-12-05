// Topos. Primária: o luz · O base · P sombra · Q profunda. Secundária: x X Y Z.
// Silhueta comum (linhas 27–40): contorno, manga próxima (3 px), tronco (13 px),
// manga distante recuada (2 px), contorno. Nas costas a manga próxima fica à direita.
import { kf, type KeyFrame } from './legend';

const front = (near: string, torso: string, far: string) => `..K${near}${torso}${far}K....`;
const back = (far: string, torso: string, near: string) => `..K${far}${torso}${near}K....`;
const rows = (from: number, to: number, f: (y: number) => string) => Array.from({ length: to - from + 1 }, (_, i) => f(from + i));

// ---------- moletom ----------
const HOODIE_TORSO: Record<number, string> = {
  27: 'OooOOQOOQOPPQ', 28: 'OooOOQOOQOPPQ', 29: 'OoOOOQOOQOPPQ', 30: 'OOOOOXOOXOPPQ',
  31: 'POOOOOOOOOPPQ', 32: 'POOOOPOOOOPPQ', 33: 'POQQQQQQQQPPQ', 34: 'POQOOOOOPQPPQ',
  35: 'POQOOOOOPQPPQ', 36: 'POOOOOOOPPPPQ', 37: 'POOOOOOOOOPPQ', 38: 'POOOOOOOOOPPQ',
  39: 'POOOOOOOOOPPQ', 40: 'POOOOOOOOOPPQ',
};
const hoodieSleeve = (y: number) => (y === 33 ? 'oOQ' : y === 38 ? 'PQP' : 'oOP');
const hoodieFar = (y: number) => (y === 38 ? 'QQ' : 'PQ');

export const HOODIE_SE: KeyFrame[] = [kf(24, [
  /* 24 */ '.......KKPPQ....QPPKK.....',
  /* 25 */ '.....KKOOOPPQ..QPPOKK.....',
  /* 26 */ '...KoOOOOOPPQQPPOOOOPK....',
  ...rows(27, 38, (y) => front(hoodieSleeve(y), HOODIE_TORSO[y], hoodieFar(y))),
  /* 39 */ '......' + HOODIE_TORSO[39] + '.......',
  /* 40 */ '......' + HOODIE_TORSO[40] + '.......',
  /* 41 */ '.....KQPQPQPQPQPQPQK......',
  /* 42 */ '......KKKKKKKKKKKKK.......',
])];

const HOODIE_BACK: Record<number, string> = {
  27: 'oOPPPPPPPPOPQ', 28: 'oOPPPPPPPPOPQ', 29: 'oOOPPPPPPOOPQ', 30: 'oOOQPPPPQOOPQ',
  31: 'OOOOQQQQOOOPQ', 32: 'OOOOOOOOOOOPQ', 33: 'OOOOOOOOOOOPQ', 34: 'OOOOOOOOOOOPQ',
  35: 'OOOOPOOOOOOPQ', 36: 'OOOOOPOOOOOPQ', 37: 'OOOOOOOOOOOPQ', 38: 'OOOOOOOOOOOPQ',
  39: 'OOOOOOOOOOOPQ', 40: 'OOOOOOOOOOOPQ',
};
const backNear = (y: number) => (y === 33 ? 'QOP' : y === 38 ? 'PQP' : 'OOP');
const backFar = (y: number) => (y === 38 ? 'QQ' : 'QP');

export const HOODIE_NE: KeyFrame[] = [kf(24, [
  /* 24 */ '.......KKPPPPPPPPPPKK.....',
  /* 25 */ '.....KKOPPPPPPPPPPPOKK....',
  /* 26 */ '...KoOOPPPPPPPPPPOOOPK....',
  ...rows(27, 38, (y) => back(backFar(y), HOODIE_BACK[y], backNear(y))),
  /* 39 */ '......' + HOODIE_BACK[39] + '.......',
  /* 40 */ '......' + HOODIE_BACK[40] + '.......',
  /* 41 */ '.....KQPQPQPQPQPQPQK......',
  /* 42 */ '......KKKKKKKKKKKKK.......',
])];

// ---------- jaqueta aberta + camiseta (secundária) ----------
const JACKET_TORSO: Record<number, string> = {
  27: 'OooOOQXXYQPPQ', 28: 'OooOOQXXYQPPQ', 29: 'OoOOOQXXYQPPQ', 30: 'OOOOOQXXYQPPQ',
  31: 'OOOOQXXXYQPPQ', 32: 'OOOOQXXXYYQPQ', 33: 'OOOOQXXXYYQPQ', 34: 'OOOOQXXXYYQPQ',
  35: 'OQOOQXXXYYQQQ', 36: 'OOQOQXXXYYQPQ', 37: 'OOOOQXXXYYQPQ', 38: 'OOOOQXXXYYQPQ',
  39: 'OOOOQXXXYYQPQ', 40: 'OOOOQXXXYYQPQ',
};
const jacketSleeve = (y: number) => (y === 33 ? 'oOQ' : y === 38 ? 'PPP' : 'oOP');
const jacketFar = (y: number) => (y === 38 ? 'QQ' : 'PQ');

export const JACKET_SE: KeyFrame[] = [kf(24, [
  /* 24 */ '.......KKOPQ....QPOKK.....',
  /* 25 */ '.....KKOOOPQZ..ZQPOKK.....',
  /* 26 */ '...KoOOOOOPQYXXYQOOOPK....',
  ...rows(27, 38, (y) => front(jacketSleeve(y), JACKET_TORSO[y], jacketFar(y))),
  /* 39 */ '......' + JACKET_TORSO[39] + '.......',
  /* 40 */ '......' + JACKET_TORSO[40] + '.......',
  /* 41 */ '.....KQQQQQXXYYQQQQK......',
  /* 42 */ '......KKKKKKKKKKKKK.......',
])];

const JACKET_BACK: Record<number, string> = {
  27: 'oOOOOOOOOOOPQ', 28: 'oOOOOOOOOOOPQ', 29: 'PPPPPPPPPPPPQ', 30: 'OOOOOOPOOOOPQ',
  31: 'OOOOOOPOOOOPQ', 32: 'OOOOOOPOOOOPQ', 33: 'OOOOOOPOOOOPQ', 34: 'OOOOOOPOOOOPQ',
  35: 'OOOOOOPOOOOPQ', 36: 'OOOOOOPOOOOPQ', 37: 'OOOOOOPOOOOPQ', 38: 'OOOOOOPOOOOPQ',
  39: 'OOOOOOPOOOOPQ', 40: 'OOOOOOPOOOOPQ',
};

export const JACKET_NE: KeyFrame[] = [kf(24, [
  /* 24 */ '.......KKOOOPPPPPPPKK.....',
  /* 25 */ '.....KKOOOOPPPPPPPPOKK....',
  /* 26 */ '...KoOOOOOOOOOOOOOOPK.....',
  ...rows(27, 38, (y) => back(backFar(y), JACKET_BACK[y], y === 33 ? 'QOP' : y === 38 ? 'PPP' : 'OOP')),
  /* 39 */ '......' + JACKET_BACK[39] + '.......',
  /* 40 */ '......' + JACKET_BACK[40] + '.......',
  /* 41 */ '.....KQQQQQQQQQQQQQK......',
  /* 42 */ '......KKKKKKKKKKKKK.......',
])];
