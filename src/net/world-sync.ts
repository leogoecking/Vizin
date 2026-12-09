// Sessão → World (P1.1, N1). Puro: sem DOM. Usado pela cola do navegador (mp.ts) e pelos testes.
import type { SeatPose, World } from '../core/world';
import { sanitizeLook } from '../avatar/persistence';
import type { NetSession } from './session';

/** Prefixo dos ids dos avatares de outros jogadores no World. */
export const REMOTE_PREFIX = 'net:';

/** Teto do rótulo (o nickname tem até 20; o modo token usa o id, que é curto). */
export const NAME_MAX = 24;

/**
 * Nome vindo da rede → texto exibível. O rótulo é desenhado como texto puro no canvas (nunca HTML),
 * então não há injeção; isto só tira caracteres de controle/formatação (inclui marcas de direção
 * bidi), normaliza espaços e limita o tamanho. Vazio → undefined (sem rótulo).
 */
export function displayName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = [...raw.normalize('NFC').replace(/[\p{C}]/gu, '').replace(/\s+/gu, ' ').trim()].slice(0, NAME_MAX).join('');
  return s || undefined;
}

export class WorldSync {
  private readonly ids = new Set<string>();
  /** Última aparência crua aplicada por remoto: saneia só quando muda, não a cada quadro. */
  private readonly lookSeen = new Map<string, unknown>();
  /** Último nome cru visto por avatar: o saneamento roda só quando muda. */
  private readonly nameSeen = new Map<string, unknown>();
  readonly stats = { lookUpdates: 0 };

  /** `selfId`: avatar local no World, que recebe o próprio nickname da sessão. */
  /** `seats`: geometria dos assentos da sala (P1.5a); sem ela, ninguém é desenhado sentado. */
  constructor(private readonly world: World, private readonly session: NetSession, private readonly selfId?: string, private readonly seats: (id: string) => SeatPose | undefined = () => undefined) {}

  private name(id: string, raw: unknown): void {
    if (this.nameSeen.get(id) === raw && this.nameSeen.has(id)) return;
    this.nameSeen.set(id, raw);
    this.world.setName(id, displayName(raw));
  }

  /** Quadro: cria, move, atualiza a aparência e remove os avatares remotos. */
  update(): void {
    const self = this.session.self;
    if (this.selfId && self && this.world.avatars.has(this.selfId)) this.name(this.selfId, self.name);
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
      this.name(id, peer.name);
      // P1.5a: sentado no instante desenhado (nunca antes de a caminhada terminar na tela)
      const st = peer.remote.seatAt(rt);
      const pose = st ? this.seats(st.id) : undefined;
      if (pose) {
        this.world.setRemoteState(id, { ...pose.at }, pose.dir, false);
        this.world.setSeat(id, pose);
      } else {
        this.world.setSeat(id, undefined);
        this.world.setRemoteState(id, pos, peer.remote.dir, peer.remote.moving(rt));
      }
    }
    // quem saiu (leave ou snapshot sem ele): some do mundo — nunca duplica
    for (const id of [...this.ids]) {
      if (!seen.has(id)) { this.world.removeAvatar(id); this.ids.delete(id); this.lookSeen.delete(id); this.nameSeen.delete(id); }
    }
  }
}
