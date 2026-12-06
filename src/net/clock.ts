// Sincronização de relógio (ADR-0005 rev. 1.1). O heartbeat ("ping"/"pong" por
// auto-resposta) só mede RTT e vivacidade: o "pong" é estático, sem horário.
// O offset vem de pedidos `time {c}` → `{c, s}`: escolhe a amostra de menor RTT
// e ajusta gradualmente (≤ 10 ms por segundo), sem saltos no tempo da simulação.

export const SLEW_MS_PER_S = 10;
/** Divergência acima disto, com amostras de RTT melhor, é aplicada de uma vez só antes da primeira sincronização. */
const MAX_SAMPLES = 8;

export interface ClockSample { rtt: number; offset: number; at: number }

export class ClockSync {
  /** offset = relógio do servidor − relógio local (ms). */
  private current = 0;
  private target = 0;
  private synced = false;
  private lastSlew = 0;
  readonly samples: ClockSample[] = [];

  constructor(private readonly now: () => number) {}

  get offset(): number { return this.current; }
  get isSynced(): boolean { return this.synced; }
  /** Menor RTT observado (ms), ou null. */
  get bestRtt(): number | null { return this.samples.length ? Math.min(...this.samples.map((s) => s.rtt)) : null; }

  /** Estimativa grosseira pelo welcome (RTT desconhecido): só vale até a primeira amostra `time`. */
  seed(serverNow: number): void {
    if (this.synced) return;
    this.current = this.target = serverNow - this.now();
    this.lastSlew = this.now();
  }

  /** Resposta de `time`: c = instante local do envio, s = instante do servidor. */
  sample(c: number, s: number): void {
    const now = this.now();
    const rtt = Math.max(0, now - c);
    const offset = s - (c + rtt / 2);
    this.samples.push({ rtt, offset, at: now });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.target = best.offset;
    if (!this.synced) { this.current = this.target; this.synced = true; }
    this.lastSlew = now;
  }

  /** Avança o ajuste gradual; chamar a cada quadro (ou antes de ler o offset). */
  tick(): number {
    const now = this.now();
    const dt = Math.max(0, now - this.lastSlew) / 1000;
    this.lastSlew = now;
    const step = SLEW_MS_PER_S * dt;
    const diff = this.target - this.current;
    this.current += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
    return this.current;
  }

  /** Converte um instante do servidor para o relógio local. */
  toLocal(serverT: number): number { return serverT - this.current; }
  serverNow(): number { return this.now() + this.current; }
}
