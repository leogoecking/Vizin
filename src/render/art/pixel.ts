// Rasterizador mínimo para arte provisória gerada por código.
// Escreve pixels inteiros (sem antialiasing do canvas 2D), para que
// a arte provisória respeite as mesmas regras da pixel art definitiva.

export type RGBA = [number, number, number, number];

export function hex(c: number, a = 255): RGBA {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255, a];
}

/** Clareia (f>0) ou escurece (f<0) uma cor. */
export function shade(c: number, f: number): number {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return (ch((c >> 16) & 255) << 16) | (ch((c >> 8) & 255) << 8) | ch(c & 255);
}

export class PixelCanvas {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  set(x: number, y: number, c: number, a = 255): void {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    if (a >= 255) {
      this.data[i] = (c >> 16) & 255;
      this.data[i + 1] = (c >> 8) & 255;
      this.data[i + 2] = c & 255;
      this.data[i + 3] = 255;
      return;
    }
    // composição "over" simples
    const sa = a / 255;
    const da = this.data[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa === 0) return;
    const mix = (s: number, d: number) => (s * sa + d * da * (1 - sa)) / oa;
    this.data[i] = mix((c >> 16) & 255, this.data[i]);
    this.data[i + 1] = mix((c >> 8) & 255, this.data[i + 1]);
    this.data[i + 2] = mix(c & 255, this.data[i + 2]);
    this.data[i + 3] = oa * 255;
  }

  get(x: number, y: number): RGBA {
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }

  rect(x: number, y: number, w: number, h: number, c: number, a = 255): void {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c, a);
  }

  /** Preenche polígono testando o centro de cada pixel (bordas 2:1 limpas). */
  poly(pts: Array<[number, number]>, c: number, a = 255): void {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    for (let y = Math.floor(minY); y < Math.ceil(maxY); y++) {
      for (let x = Math.floor(minX); x < Math.ceil(maxX); x++) {
        if (inside(pts, x + 0.5, y + 0.5)) this.set(x, y, c, a);
      }
    }
  }

  /** Elipse preenchida (centro e raios em px). */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: number, a = 255): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c, a);
      }
    }
  }

  /** Copia outro PixelCanvas, opcionalmente espelhado na horizontal. */
  blit(src: PixelCanvas, dx: number, dy: number, flip = false): void {
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const [r, g, b, a] = src.get(flip ? src.width - 1 - x : x, y);
        if (a > 0) this.set(dx + x, dy + y, (r << 16) | (g << 8) | b, a);
      }
    }
  }

  toCanvas(): HTMLCanvasElement {
    const cv = document.createElement('canvas');
    cv.width = this.width;
    cv.height = this.height;
    const ctx = cv.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(this.data), this.width, this.height), 0, 0);
    return cv;
  }
}

function inside(pts: Array<[number, number]>, x: number, y: number): boolean {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}
