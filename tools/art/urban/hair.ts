// Cabelos. W luz · A base · B sombra · C profunda · R rim light frio (silhueta à noite).
import { kf, type KeyFrame } from './legend';

export const SHORT_SE: KeyFrame[] = [kf(6, [
  /* 6 */ '........KKKKKKK...........',
  /* 7 */ '......KKWWWWAAAKK.........',
  /* 8 */ '.....KWWWWWAAAAARK........',
  /* 9 */ '....KAWWWAAAAAAAARK.......',
  /* 10 */ '...KAAWWAAAABAAAAARK......',
  /* 11 */ '...KBAAAAAAABAAAAAARK.....',
  /* 12 */ '..KBBAAAABAAAABAAAAARK....',
  /* 13 */ '..KCBAAAAAAABAAAABAARK....',
  /* 14 */ '..KCBAAABA....A...........',
  /* 15 */ '..KCBBB...................',
  /* 16 */ '..KCBBB...................',
  /* 17 */ '..KCCBB...................',
  /* 18 */ '...KCCK...................',
  /* 19 */ '....KK....................',
])];

export const SHORT_NE: KeyFrame[] = [kf(6, [
  /* 6 */ '.........KKKKKKK..........',
  /* 7 */ '.......KKWWWWAAKK.........',
  /* 8 */ '......KWWWWAAAAAAK........',
  /* 9 */ '.....KWWWAAAAAAAAAK.......',
  /* 10 */ '....KAWWAAAAAAAAAAAK......',
  /* 11 */ '....KAAAAAABAAAAAAARK.....',
  /* 12 */ '...KAAAABAAAAABAAAAARK....',
  /* 13 */ '...KBAAAAAAAAAAAABARK.....',
  /* 14 */ '...KBAAAABAAAAAABAARK.....',
  /* 15 */ '...KBAAAAAAAABAAAAARK.....',
  /* 16 */ '...KCBAAAAAAAAAAAABRK.....',
  /* 17 */ '...KCBBAAAABAAAABBBRK.....',
  /* 18 */ '....KCBBBBBBBBBBBBCK......',
  /* 19 */ '.....KKCCCCCCCCCCKK.......',
  /* 20 */ '.......KKKKKKKKKK.........',
])];

/** Sob o boné: só a lateral, a nuca e a costeleta (a copa cobre o resto). */
export const SHORT_UNDER_HAT_SE: KeyFrame[] = [kf(13, [
  /* 13 */ '..KCBAAAAB................',
  /* 14 */ '..KCBAAAB.................',
  /* 15 */ '..KCBBB...................',
  /* 16 */ '..KCBBB...................',
  /* 17 */ '..KCCBB...................',
  /* 18 */ '...KCCK...................',
  /* 19 */ '....KK....................',
])];

export const SHORT_UNDER_HAT_NE: KeyFrame[] = [kf(13, [
  /* 13 */ '...KBAAAAAAAAAAAAABARK.....',
  /* 14 */ '...KBAAAABAAAAAABAARK.....',
  /* 15 */ '...KBAAAAAAAABAAAAARK.....',
  /* 16 */ '...KCBAAAAAAAAAAAABRK.....',
  /* 17 */ '...KCBBAAAABAAAABBBRK.....',
  /* 18 */ '....KCBBBBBBBBBBBBCK......',
  /* 19 */ '.....KKCCCCCCCCCCKK.......',
  /* 20 */ '.......KKKKKKKKKK.........',
])];

export const CURLY_FRONT_SE: KeyFrame[] = [kf(4, [
  /* 4 */ '.........KKKKKK...........',
  /* 5 */ '.......KKWAWWAAKK.........',
  /* 6 */ '.....KKWAWAWAAAABKK.......',
  /* 7 */ '....KWAWAAWAAAABAABRK.....',
  /* 8 */ '...KAWAAWAAAABAAABAABRK...',
  /* 9 */ '..KBAAWAAABAAAABAABAABRK..',
  /* 10 */ '..KBAABAAAABAABAAABAAABRK.',
  /* 11 */ '.KCBAAABAABAAAABAABAAABRK.',
  /* 12 */ '.KCBABAAAABAABAAABAABABRK.',
  /* 13 */ '.KCBAABAABAABAABAABAABBRK.',
  /* 14 */ '.KCBABAB.A.....A....ABRK..',
  /* 15 */ '.KCBAAB.............ABRK..',
  /* 16 */ '.KCBABB.............ABRK..',
  /* 17 */ '..KCBAB.............BBRK..',
  /* 18 */ '..KCCBK.............KCK...',
  /* 19 */ '...KKK..............KKK...',
])];

/** Volume atrás da cabeça e do pescoço (desenhado antes do corpo). */
export const CURLY_BACK_SE: KeyFrame[] = [kf(12, [
  /* 12 */ '.KCCCCCCCCCCCCCCCCCCCCCK..',
  /* 13 */ '.KCBCCCCCCCCCCCCCCCCCBCK..',
  /* 14 */ '.KCBCCCCCCCCCCCCCCCCCBCK..',
  /* 15 */ '.KCCBCCCCCCCCCCCCCCCCBCK..',
  /* 16 */ '.KCBCCCCCCCCCCCCCCCCCCCK..',
  /* 17 */ '.KCCBCCCCCCCCCCCCCCCCCCK..',
  /* 18 */ '.KCCCBCCCCCCCCCCCCCCCCCK..',
  /* 19 */ '..KCCBCCCCCCCCCCCCCCCCK...',
  /* 20 */ '...KCCCBCCK...............',
  /* 21 */ '....KKKKKK................',
])];

export const CURLY_FRONT_NE: KeyFrame[] = [kf(4, [
  /* 4 */ '..........KKKKKK..........',
  /* 5 */ '........KKWAWWAAKK........',
  /* 6 */ '......KKWAWAWAAAABKK......',
  /* 7 */ '.....KWAWAAWAAAABAABRK....',
  /* 8 */ '....KAWAAWAAAABAAABAABRK..',
  /* 9 */ '...KBAAWAAABAAAABAABAABRK.',
  /* 10 */ '..KBAABAAAABAABAAABAAABRK.',
  /* 11 */ '..KCBAAABAABAAAABAABAABRK.',
  /* 12 */ '..KCBABAAAABAABAAABAABARK.',
  /* 13 */ '..KCBAABAABAABAABAABAABRK.',
  /* 14 */ '..KCBABAABAABAABAABAABBRK.',
  /* 15 */ '..KCBAABAABAABAABAABABBRK.',
  /* 16 */ '..KCCBAABAABAABAABAABBRK..',
  /* 17 */ '...KCCBBABBABBABBABBBRK...',
  /* 18 */ '....KCCCBBBBBBBBBBBCCK....',
  /* 19 */ '.....KKCCCCCCCCCCCCKK.....',
  /* 20 */ '.......KKKKKKKKKKKK.......',
])];
