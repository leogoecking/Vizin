// Interação pendente (P1.1: R1, R2, N4). Puro: sem DOM nem rede.
//
// Clicar num móvel interativo anda até o ponto de acesso e deixa a ação "pendente"; ela dispara
// ao chegar. Regras:
// - R1: qualquer mudança de destino (clique no chão, outro móvel, teclado) cancela a pendência;
// - R2: com a interface pausada (editor aberto) a pendência é cancelada, nunca executada;
// - N4: a execução não acontece aqui: vai para um `InteractionPort`. Na P1.1 o porto do
//   multiplayer passa pelo cliente de rede e ainda aplica o efeito local; na P1.5 ele vira
//   pedido (`sit`/`interact`) com confirmação do servidor, sem mudar quem chama.
import type { Vec2 } from '../core/iso';
import type { Action } from './interact';

/**
 * Para onde vai uma ação confirmada pelo jogador (N4). P1.5a: sentar vira pedido ao servidor no
 * multiplayer (confirmado pelo evento `seat`); no offline, o porto padrão da RoomUI senta na hora.
 */
export interface InteractionPort {
  request(a: Action): void;
  /** Levantar do assento (tecla E sentado). */
  stand(): void;
  /** Assento ocupado pelo jogador (confirmado), ou null. */
  seated(): string | null;
  /** Assento pedido e ainda sem resposta ("sentando…"), ou null. */
  sitting(): string | null;
}

export type CancelReason = 'destination' | 'keyboard' | 'paused' | 'stuck';

/** O que a pendência precisa saber do avatar neste quadro. */
export interface AvatarProbe {
  pos: Vec2;
  /** Parado e sem caminho a seguir. */
  idle: boolean;
  /** Há quanto tempo está parado (s). */
  idleFor: number;
}

export class PendingInteraction {
  private action: Action | null = null;
  readonly cancels: Record<CancelReason, number> = { destination: 0, keyboard: 0, paused: 0, stuck: 0 };

  constructor(
    /** Multiplayer: o andar começa um pouco depois do clique (a sessão aplica no quadro seguinte). */
    private readonly startDelay = 0,
  ) {}

  get current(): Action | null { return this.action; }

  /** Clique num móvel: passa a ser a pendência (substitui a anterior). */
  start(a: Action): void { this.action = a; }

  /** R1/R2: cancela, contando o motivo. */
  cancel(reason: CancelReason): void {
    if (!this.action) return;
    this.action = null;
    this.cancels[reason]++;
  }

  /**
   * Quadro: devolve a ação a executar (chegou ao ponto de acesso) ou null. Pausada, cancela (R2).
   */
  step(p: AvatarProbe, paused: boolean): Action | null {
    const a = this.action;
    if (!a) return null;
    if (paused) { this.cancel('paused'); return null; }
    if (!p.idle) return null;
    const there = Math.floor(p.pos.x) === a.access[0] && Math.floor(p.pos.y) === a.access[1];
    if (there) { this.action = null; return a; }
    if (p.idleFor > this.startDelay) this.cancel('stuck'); // parou longe (caminho bloqueado)
    return null;
  }
}
