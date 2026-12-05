// Fonte de comandos automática para NPCs (teste de carga e "cenário habitado").
// Usa a mesma API de comandos que o jogador.
import type { World } from '../core/world';

export class Wanderers {
  private readonly timers = new Map<string, number>();
  constructor(private readonly world: World, private readonly ids: string[], private readonly rand = Math.random) {
    for (const id of ids) this.timers.set(id, rand() * 3);
  }

  update(dt: number): void {
    const map = this.world.map;
    for (const id of this.ids) {
      const a = this.world.get(id);
      if (a.path.length > 0) continue;
      const t = (this.timers.get(id) ?? 0) - dt;
      this.timers.set(id, t);
      if (t > 0) continue;
      this.timers.set(id, 1.5 + this.rand() * 4);
      const tile = { x: Math.floor(this.rand() * map.width), y: Math.floor(this.rand() * map.height) };
      this.world.moveTo(id, tile);
    }
  }
}
