// As 4 direções isométricas (diagonais na tela = eixos da grade).
//   SE = +x   SW = +y   NW = -x   NE = -y
export type Direction = 'NE' | 'NW' | 'SE' | 'SW';

const EPS = 1e-6;

/**
 * Quantiza um vetor de movimento (em grade) em uma das 4 direções.
 * Em empate (movimento vertical/horizontal puro na tela), mantém a
 * direção anterior se ela for uma das candidatas — evita "piscar".
 */
export function directionFromVector(dx: number, dy: number, prev: Direction): Direction {
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return prev;
  const fromX: Direction = dx > 0 ? 'SE' : 'NW';
  const fromY: Direction = dy > 0 ? 'SW' : 'NE';
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.abs(ax - ay) < EPS) return prev === fromX || prev === fromY ? prev : fromX;
  return ax > ay ? fromX : fromY;
}

/**
 * Teclado em espaço de tela -> vetor em grade.
 * W sobe na tela (-x,-y); D vai à direita (+x,-y). Pares de teclas
 * (W+D etc.) coincidem exatamente com um eixo isométrico.
 */
export function screenKeysToGrid(right: number, down: number): { x: number; y: number } {
  const x = right + down;
  const y = down - right;
  const len = Math.hypot(x, y);
  return len === 0 ? { x: 0, y: 0 } : { x: x / len, y: y / len };
}
