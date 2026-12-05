// Ordenação de profundidade por footprint (caixas no chão da grade).
// Ordenar só pelo "pé" (x+y) falha com objetos de vários tiles: um sofá
// 3×1 tem um único ponto, mas o avatar pode estar à frente de uma ponta
// e atrás da outra. Aqui comparamos footprints par a par e fazemos uma
// ordenação topológica.

export interface DepthBox {
  id: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const EPS = 1e-6;

/** Intervalo horizontal ocupado na tela (em unidades de meio-tile). */
function screenSpan(b: DepthBox): [number, number] {
  return [b.minX - b.maxY, b.maxX - b.minY];
}

function center(b: DepthBox): number {
  return b.minX + b.maxX + b.minY + b.maxY;
}

/**
 * -1 se a está atrás de b, 1 se à frente, 0 se a ordem não importa
 * (não se sobrepõem horizontalmente na tela).
 */
export function compareBoxes(a: DepthBox, b: DepthBox, spriteMargin = 0): number {
  const [a0, a1] = screenSpan(a);
  const [b0, b1] = screenSpan(b);
  if (a1 + spriteMargin <= b0 || b1 + spriteMargin <= a0) return 0;
  if (a.maxX <= b.minX + EPS) return -1;
  if (b.maxX <= a.minX + EPS) return 1;
  if (a.maxY <= b.minY + EPS) return -1;
  if (b.maxY <= a.minY + EPS) return 1;
  // footprints se sobrepõem (ex.: dois avatares no mesmo ponto)
  const d = center(a) - center(b);
  return d < 0 ? -1 : d > 0 ? 1 : 0;
}

/**
 * Retorna os ids do fundo para a frente. O(n²) — suficiente para uma
 * sala; para cenas grandes, particionar por região antes.
 */
export function sortByDepth(boxes: DepthBox[], spriteMargin = 1): string[] {
  const n = boxes.length;
  const inDeg = new Int32Array(n);
  const edges: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const c = compareBoxes(boxes[i], boxes[j], spriteMargin);
      if (c < 0) {
        edges[i].push(j);
        inDeg[j]++;
      } else if (c > 0) {
        edges[j].push(i);
        inDeg[i]++;
      }
    }
  }
  // Kahn: entre os disponíveis, desenha primeiro o de menor centro (estável e previsível).
  const done = new Uint8Array(n);
  const out: string[] = [];
  const centers = boxes.map(center);
  for (let k = 0; k < n; k++) {
    let pick = -1;
    for (let i = 0; i < n; i++) {
      if (done[i] || inDeg[i] > 0) continue;
      if (pick === -1 || centers[i] < centers[pick]) pick = i;
    }
    if (pick === -1) {
      // ciclo (não deveria ocorrer com footprints disjuntos): quebra pelo menor centro
      for (let i = 0; i < n; i++) if (!done[i] && (pick === -1 || centers[i] < centers[pick])) pick = i;
    }
    done[pick] = 1;
    out.push(boxes[pick].id);
    for (const j of edges[pick]) inDeg[j]--;
  }
  return out;
}
