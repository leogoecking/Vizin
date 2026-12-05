// Mapa de tiles e objetos com footprint retangular na grade.

export interface Footprint {
  x: number; // tile mínimo
  y: number;
  w: number; // largura no eixo x da grade
  h: number; // largura no eixo y da grade
}

export interface WorldObject extends Footprint {
  id: string;
  /** Tipo visual; a lógica não interpreta, só o renderizador. */
  kind: string;
  /** Bloqueia passagem? Tapetes, por exemplo, não bloqueiam. */
  blocking: boolean;
  /** Objetos no chão não participam da ordenação de profundidade. */
  floor?: boolean;
}

export class TileMap {
  readonly width: number;
  readonly height: number;
  readonly objects: WorldObject[] = [];
  private readonly blocked: Uint8Array;

  constructor(width: number, height: number, objects: WorldObject[] = []) {
    this.width = width;
    this.height = height;
    this.blocked = new Uint8Array(width * height);
    for (const o of objects) this.addObject(o);
  }

  addObject(o: WorldObject): void {
    if (o.x < 0 || o.y < 0 || o.x + o.w > this.width || o.y + o.h > this.height) {
      throw new Error(`Objeto ${o.id} fora dos limites do mapa`);
    }
    this.objects.push(o);
    if (!o.blocking) return;
    for (let y = o.y; y < o.y + o.h; y++) {
      for (let x = o.x; x < o.x + o.w; x++) this.blocked[y * this.width + x] = 1;
    }
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  /** Fora dos limites conta como bloqueado. */
  isWalkable(tx: number, ty: number): boolean {
    return this.inBounds(tx, ty) && this.blocked[ty * this.width + tx] === 0;
  }
}
