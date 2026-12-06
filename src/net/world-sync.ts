// Sessão → World (P1.1, N1). Puro: sem DOM. Usado pela cola do navegador (mp.ts) e pelos testes.
import type { World } from '../core/world';
import { sanitizeLook } from '../avatar/persistence';
import type { NetSession } from './session';

/** Prefixo dos ids dos avatares de outros jogadores no World. */
export const REMOTE_PREFIX = 'net:';

export class WorldSync {
  private readonly ids = new Set<string>();
  /** Última aparência crua aplicada por remoto: saneia só quando muda, não a cada quadro. */
  private readonly lookSeen = new Map<string, unknown>();
  readonly stats = { lookUpdates: 0 };

  constructor(private readonly world: World, private readonly session: NetSession) {}

  /** Quadro: cria, move, atualiza a aparência e remove os avatares remotos. */
  update(): void {
    const rt = this.session.renderT();
    const seen = new Set<string>();
    for (const peer of this.session.peers.values()) {
      const id = `${REMOTE_PREFIX}${peer.id}`;
      seen.add(id);
      const pos = peer.remote.pos(rt);
      if (!this.ids.has(id)) {
        this.world.upsertRemote(id, pos, peer.remote.dir, sanitizeLook(peer.look).look);
        this.ids.add(id);
        this.lookSeen.set(id, peer.look);
      } else if (this.lookSeen.get(id) !== peer.look) {
        // aparência nova (evento `look` ou snapshot): atualiza o avatar que já existe
        this.world.setLook(id, sanitizeLook(peer.look).look);
        this.lookSeen.set(id, peer.look);
        this.stats.lookUpdates++;
      }
      this.world.setRemoteState(id, pos, peer.remote.dir, peer.remote.moving(rt));
    }
    // quem saiu (leave ou snapshot sem ele): some do mundo — nunca duplica
    for (const id of [...this.ids]) {
      if (!seen.has(id)) { this.world.removeAvatar(id); this.ids.delete(id); this.lookSeen.delete(id); }
    }
  }
}
