// Ordem dos eventos de estado (ADR-0005 rev. 1.1): época `ep` + sequência `rs` consecutiva.
// Puro. Decide o que fazer com cada mensagem; quem chama aplica.
import type { ServerMsg, StateMsg } from './protocol';

export type SeqAction =
  | { kind: 'apply' }
  /** Snapshot: substitui todo o estado da sala. */
  | { kind: 'reset' }
  /** Duplicado ou de época antiga: ignorar. */
  | { kind: 'drop' }
  /** Lacuna ou época desconhecida: ignorar e pedir resync. */
  | { kind: 'gap' };

export class Sequencer {
  ep: string | null = null;
  rs = 0;
  readonly stats = { gaps: 0, drops: 0, resets: 0 };

  /** welcome/snapshot: adota época e sequência. */
  base(ep: string, rs: number): void {
    this.ep = ep;
    this.rs = rs;
  }

  accept(m: Extract<ServerMsg, { t: 'snapshot' }> | StateMsg): SeqAction {
    if (m.t === 'snapshot') {
      // snapshot da mesma época mais antigo que o já aplicado: obsoleto
      if (m.ep === this.ep && m.rs < this.rs) { this.stats.drops++; return { kind: 'drop' }; }
      this.base(m.ep, m.rs);
      this.stats.resets++;
      return { kind: 'reset' };
    }
    if (m.ep !== this.ep) { this.stats.gaps++; return { kind: 'gap' }; }
    if (m.rs <= this.rs) { this.stats.drops++; return { kind: 'drop' }; }
    if (m.rs !== this.rs + 1) { this.stats.gaps++; return { kind: 'gap' }; }
    this.rs = m.rs;
    return { kind: 'apply' };
  }
}
