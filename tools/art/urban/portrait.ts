// Retrato 96×96 (P0.3, prova de conceito): esboço paramétrico desenhado na
// resolução nativa do retrato, com as MESMAS cores-chave da paleta indexada
// (pele, cabelo, primária, secundária) e os mesmos atributos do sprite.
// Não é ampliação do corpo inteiro; a arte final será redesenhada à mão.
import type { KeyFrame } from './legend';

const N = 96;
type Grid = string[][];
const grid = (): Grid => Array.from({ length: N }, () => Array<string>(N).fill('.'));
const inE = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;

function paint(g: Grid, test: (x: number, y: number) => boolean, color: (x: number, y: number) => string | null) {
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (test(x, y)) { const c = color(x, y); if (c) g[y][x] = c; }
}
function outline(g: Grid) {
  const solid = g.map((r) => r.map((c) => c !== '.'));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (solid[y][x]) continue;
    if ((x > 0 && solid[y][x - 1]) || (x < N - 1 && solid[y][x + 1]) || (y > 0 && solid[y - 1][x]) || (y < N - 1 && solid[y + 1][x])) g[y][x] = 'K';
  }
}
/** Rim light: pixels de cabelo com o vizinho da direita (ou de cima, no lado direito) vazio. */
function rim(g: Grid, isHair: (c: string) => boolean, cx: number) {
  const src = g.map((r) => [...r]);
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    if (!isHair(src[y][x])) continue;
    if (src[y][x + 1] === '.' || (x > cx && src[y - 1][x] === '.')) g[y][x] = 'R';
  }
}
/** Troca o contorno interno da gola por uma sombra do tecido (o pescoço continua visível). */
function collar(g: Grid, hole: (x: number, y: number) => boolean, shade: string) {
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (g[y][x] === 'K' && hole(x, y)) g[y][x] = y > 66 ? shade : '.';
}
const toKF = (g: Grid): KeyFrame => ({ x0: 0, y0: 0, rows: g.map((r) => r.join('')) });

// ---------- geometria comum (3/4 olhando para a direita) ----------
const HEAD = { cx: 47, cy: 42, rx: 19, ry: 21 };
const FACE_CX = 52;
const headTest = (x: number, y: number) => inE(x, y, HEAD.cx, HEAD.cy, HEAD.rx, HEAD.ry) || inE(x, y, 54, 54, 12, 9.5);
const shoulders = (x: number, y: number, grow = 0) => {
  if (y < 72 - grow || y > 95) return false;
  const hw = 20 + grow + Math.min(26, (y - 72) * 1.6);
  return Math.abs(x + 0.5 - 48) <= hw;
};

export function portraitBody(): KeyFrame {
  const g = grid();
  paint(g, (x, y) => shoulders(x, y), (x) => (x > 70 ? 'T' : x < 22 ? 's' : 'S'));
  paint(g, (x, y) => x >= 40 && x <= 56 && y >= 56 && y <= 76, (x, y) => (y <= 62 ? 'U' : x <= 42 ? 'T' : x >= 54 ? 'T' : 'S'));
  paint(g, headTest, (x, y) => {
    if (x < 33 && y > 30) return 'T'; // lateral da cabeça (atrás da orelha)
    if (y > 58 && x < 50) return 'T'; // sombra da mandíbula
    if (inE(x, y, 42, 32, 9, 7)) return 's'; // luz na testa/bochecha
    return 'S';
  });
  paint(g, (x, y) => inE(x, y, 33, 48, 3.5, 6), (x, y) => (inE(x, y, 33.5, 48, 1.6, 3.5) ? 'U' : 'T')); // orelha
  for (const [x, y, c] of [[63, 50, 'T'], [64, 51, 'T'], [64, 52, 'T'], [63, 53, 'U'], [62, 53, 'T']] as const) g[y][x] = c; // nariz
  outline(g);
  return toKF(g);
}

export function portraitExpression(expr: string): KeyFrame {
  const g = grid();
  const set = (x: number, y: number, c: string) => { g[y][x] = c; };
  const rect = (x: number, y: number, w: number, h: number, c: string) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, c); };
  const surprised = expr === 'surprised';
  const happy = expr === 'happy';
  // sobrancelhas
  const by = surprised ? 37 : 39;
  rect(38, by + 1, 7, 1, 'b'); rect(39, by, 5, 1, 'b');
  rect(54, by + 1, 5, 1, 'b'); rect(55, by, 3, 1, 'b');
  if (happy) {
    for (const [x, y] of [[41, 45], [42, 45], [40, 46], [43, 46], [39, 47], [44, 47], [56, 45], [55, 46], [57, 46], [54, 47], [58, 47]]) set(x, y, 'E');
  } else {
    const top = surprised ? 43 : 44;
    const h = surprised ? 8 : 6;
    rect(40, top, 4, h, 'E'); rect(55, top, 3, h, 'E');
    rect(42, top, 2, 2, 'w'); set(57, top, 'w');
    rect(40, top + h - 2, 2, 2, 'i'); set(55, top + h - 1, 'i');
    set(39, top, 'E'); set(38, top - 1, 'E'); // cílio
  }
  paint(g, (x, y) => inE(x, y, 38.5, 54.5, 3, 1.5) || inE(x, y, 59.5, 54.5, 2, 1.5), () => 'p');
  if (happy) {
    set(49, 59, 'm'); set(57, 59, 'm');
    rect(50, 60, 7, 1, 'm'); rect(51, 61, 5, 1, 'm'); rect(52, 61, 3, 1, 't'); rect(52, 62, 3, 1, 'm');
  } else if (surprised) {
    paint(g, (x, y) => inE(x, y, 53.5, 61.5, 2.5, 3), (x, y) => (inE(x, y, 53.5, 62, 1.2, 1.6) ? 't' : 'm'));
  } else {
    rect(51, 60, 5, 1, 'm'); set(56, 59, 'm');
  }
  return toKF(g);
}

export function portraitGlasses(): KeyFrame {
  const g = grid();
  const box = (x0: number, x1: number) => {
    for (let x = x0; x <= x1; x++) { g[41][x] = 'g'; g[52][x] = 'g'; }
    for (let y = 41; y <= 52; y++) { g[y][x0] = 'g'; g[y][x1] = 'g'; }
  };
  box(37, 46); box(52, 60);
  for (let x = 47; x <= 51; x++) g[44][x] = 'g';
  for (let x = 31; x <= 36; x++) g[44][x] = 'g';
  for (const [x, y] of [[39, 43], [40, 43], [39, 44], [54, 43], [54, 44]]) g[y][x] = 'l';
  return toKF(g);
}

// ---------- cabelos ----------
const shortMask = (x: number, y: number) => {
  if (!inE(x, y, 46, 33, 24, 20)) return false;
  if (y <= 35) return true;
  if (x <= 29) return y <= 50; // lateral/nuca, sem cobrir a orelha
  const tip = (x % 6 < 3 ? 3 : 0) - (x > 60 ? 2 : 0);
  return y <= 35 + tip;
};
const hairTone = (x: number, y: number) => {
  if (inE(x, y, 38, 20, 12, 5)) return 'W';
  if (y > 33 && x < 32) return 'C';
  if (x > 58 || (y > 30 && x < 36)) return 'B';
  if ((((x * 2 - y) % 7) + 7) % 7 === 0) return 'B';
  return 'A';
};
const isHair = (c: string) => 'WABC'.includes(c);

export function portraitHairShort(underHat = false): KeyFrame {
  const g = grid();
  paint(g, (x, y) => shortMask(x, y) && (!underHat || (y >= 33 && x <= 33)), hairTone);
  rim(g, isHair, 47);
  outline(g);
  return toKF(g);
}

const curlyFront = (x: number, y: number) => {
  const crown = inE(x, y, 46, 30, 27, 19);
  let bump = false;
  for (let k = 0; k < 11; k++) {
    const t = Math.PI * (0.92 + k * 0.12);
    if (inE(x, y, 46 + Math.cos(t) * 27, 30 + Math.sin(t) * 19, 5, 5)) bump = true;
  }
  const side = (x <= 30 && y <= 60 && inE(x, y, 28, 42, 9, 20)) || (x >= 64 && inE(x, y, 68, 40, 7, 13));
  if (!(crown || bump || side)) return false;
  if (y > 34 && inE(x, y, FACE_CX, 50, 16, 17)) return false; // rosto livre
  if (y > 36 && inE(x, y, 33, 48, 4.5, 7)) return false; // orelha visível
  return y <= 62;
};
const curlTone = (x: number, y: number) => {
  const row = Math.floor(y / 5);
  const lx = (((x + (row % 2) * 2.5) % 5) + 5) % 5;
  const ly = ((y % 5) + 5) % 5;
  const base = x > 60 || y > 40 ? 'B' : 'A';
  if (lx < 2 && ly < 2) return base === 'A' ? 'W' : 'A';
  if (lx >= 3.5 && ly >= 3) return base === 'A' ? 'B' : 'C';
  return base;
};

export function portraitHairCurly(): { back: KeyFrame; front: KeyFrame } {
  const b = grid();
  paint(b, (x, y) => inE(x, y, 44, 44, 31, 30) && y <= 74, (x, y) => ((x + y) % 9 === 0 ? 'B' : 'C'));
  outline(b);
  const f = grid();
  paint(f, curlyFront, curlTone);
  rim(f, isHair, 47);
  outline(f);
  return { back: toKF(b), front: toKF(f) };
}

// ---------- topos ----------
export function portraitHoodie(): KeyFrame {
  const g = grid();
  const neckHole = (x: number, y: number) => inE(x, y, 49, 74, 10, 6) && y >= 68;
  paint(g, (x, y) => shoulders(x, y, 2) && !neckHole(x, y), (x, y) => {
    if (x < 16 && y < 88) return 'o';
    if (x > 74) return 'P';
    if ((x === 30 || x === 66) && y > 82) return 'Q'; // dobras
    return 'O';
  });
  // capuz enrolado em volta do pescoço
  paint(g, (x, y) => inE(x, y, 48, 76, 24, 9) && !neckHole(x, y) && y >= 66, (x, y) =>
    y >= 82 ? 'Q' : x > 62 ? 'Q' : inE(x, y, 44, 71, 10, 3) ? 'o' : 'P');
  for (let y = 82; y <= 93; y++) { g[y][44] = 'Y'; g[y][54] = 'Y'; }
  for (const x of [44, 54]) { g[94][x] = 'X'; g[95][x] = 'x'; }
  outline(g);
  collar(g, neckHole, 'Q');
  return toKF(g);
}

export function portraitJacket(): KeyFrame {
  const g = grid();
  const neckHole = (x: number, y: number) => inE(x, y, 49, 73, 9, 5) && y >= 68;
  paint(g, (x, y) => shoulders(x, y, 2) && !neckHole(x, y), (x, y) => {
    const open = 7 + Math.floor((y - 72) / 4);
    const d = x + 0.5 - 50;
    if (Math.abs(d) < open) return y < 76 && Math.abs(d) > open - 3 ? 'Y' : d > open - 4 ? 'Y' : 'X'; // camiseta
    if (Math.abs(Math.abs(d) - open) < 1.5) return 'Q'; // lapela
    if (x < 16 && y < 88) return 'o';
    if (x > 74) return 'P';
    return 'O';
  });
  // gola levantada
  paint(g, (x, y) => y >= 66 && y <= 74 && ((x >= 34 && x <= 40) || (x >= 58 && x <= 64)) && !neckHole(x, y), (x) => (x > 50 ? 'P' : 'O'));
  outline(g);
  collar(g, neckHole, 'Q');
  return toKF(g);
}

export function portraitCap(): KeyFrame {
  const g = grid();
  paint(g, (x, y) => inE(x, y, 46, 29, 25, 19) && y <= 31, (x, y) =>
    inE(x, y, 38, 16, 9, 4) ? 'o' : x > 60 ? 'P' : y === 31 ? 'Q' : 'O');
  paint(g, (x, y) => y >= 31 && y <= 34 && x >= 22 && x <= 70, (x, y) => (y === 31 ? 'Q' : x > 60 ? 'P' : 'O'));
  paint(g, (x, y) => inE(x, y, 68, 34, 16, 4) && y >= 33, (x, y) => (y >= 36 ? 'Z' : x > 76 ? 'Y' : 'X')); // aba
  g[10][46] = 'Q';
  outline(g);
  return toKF(g);
}
