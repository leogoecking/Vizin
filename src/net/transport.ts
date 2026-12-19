// Transporte WebSocket do cliente (P1.0): conexão, heartbeat, reconexão com recuo exponencial
// e jitter, e tradução dos códigos de fechamento em estados para a interface. Funciona no
// navegador e no Node (bots): o construtor do WebSocket é injetável.

import { CLOSE, PING, PONG, SUBPROTOCOL, TOKEN_PREFIX } from './protocol';
import type { NetSession } from './session';

export type NetStatus =
  | 'connecting' | 'online' | 'reconnecting'
  /** fechado por nós (stop) */
  | 'offline'
  /** outra aba/dispositivo assumiu esta identidade (4002): não reconecta sozinho */
  | 'replaced'
  /** versão incompatível (4001): recarregar a página */
  | 'outdated'
  /** token recusado ou ausente */
  | 'denied'
  | 'full' | 'closed' | 'nickname_taken';

export interface WsLike {
  readonly readyState: number;
  readonly protocol: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type WsFactory = (url: string, protocols: string[]) => WsLike;

export const HEARTBEAT_MS = 25_000;
const BACKOFF_MIN = 500;
const BACKOFF_MAX = 30_000;

export interface TransportOptions {
  url: string;
  /** Token manual da P1.0; null no modo sessão (o navegador manda o cookie no upgrade). */
  token: string | null;
  session: NetSession;
  create: WsFactory;
  now(): number;
  random(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
  onStatus?(s: NetStatus, detail?: string): void;
  /**
   * O servidor está alcançável (ex.: GET /api/health)? No navegador, recusa de handshake
   * (401/403) e queda de rede são o mesmo 1006 sem abrir; só a sonda as distingue. Sem sonda,
   * o transporte nunca desiste (queda de rede longa não vira "negado"). 'closed' = o servidor
   * responde, mas anuncia o multiplayer fechado (A0: interruptor de emergência ou MP_ENABLED=0
   * depois de um deploy): estado 'closed', nova tentativa em 5 min, e não "acesso negado".
   */
  probe?(): Promise<boolean | 'closed'>;
}

export class WsTransport {
  status: NetStatus = 'offline';
  private ws: WsLike | null = null;
  private attempt = 0;
  private retry: unknown = null;
  private beat: unknown = null;
  private pingAt = 0;
  private stopped = false;
  private opened = false;
  /** RTT do heartbeat (ms), último. */
  rtt: number | null = null;
  readonly stats = { connects: 0, opens: 0, closes: [] as Array<{ code: number; at: number }> };

  constructor(private readonly opt: TransportOptions) {
    // a sessão marca o momento do welcome: só então a conexão é considerada estável
    const prev = opt.session.onEvent;
    opt.session.onEvent = (e) => {
      if (e.kind === 'welcome') { this.attempt = 0; this.set('online'); }
      prev(e);
    };
  }

  private set(s: NetStatus, detail?: string): void {
    this.status = s;
    this.opt.onStatus?.(s, detail);
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.retry !== null) this.opt.clearTimer(this.retry);
    this.retry = null;
    this.stopBeat();
    try { this.ws?.close(1000, 'bye'); } catch { /* */ }
    this.ws = null;
    this.set('offline');
  }

  private connect(): void {
    this.retry = null;
    this.opened = false;
    this.stats.connects++;
    this.set(this.stats.connects === 1 ? 'connecting' : 'reconnecting');
    let ws: WsLike;
    try {
      ws = this.opt.create(this.opt.url, this.opt.token ? [SUBPROTOCOL, TOKEN_PREFIX + this.opt.token] : [SUBPROTOCOL]);
    } catch (e) {
      this.schedule(String(e));
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      if (ws.protocol && ws.protocol !== SUBPROTOCOL) { ws.close(1002, 'subprotocol'); return; }
      this.opened = true;
      this.stats.opens++;
      this.opt.session.onOpen();
      this.startBeat();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      if (ev.data === PONG) { this.rtt = this.opt.now() - this.pingAt; return; }
      this.opt.session.onText(ev.data);
    };
    ws.onerror = () => { /* o close vem em seguida */ };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopBeat();
      this.stats.closes.push({ code: ev.code, at: this.opt.now() });
      this.opt.session.onClose();
      if (this.stopped) return;
      this.onClosed(ev.code, ev.reason);
    };
  }

  private onClosed(code: number, reason: string): void {
    switch (code) {
      case CLOSE.replaced: this.set('replaced'); return;
      case CLOSE.proto_unsupported: this.set('outdated', reason); return;
      case CLOSE.unauthorized: case CLOSE.banned: case CLOSE.kicked: this.set('denied', reason); return;
      case CLOSE.nickname_taken: this.set('nickname_taken'); return;
      case CLOSE.room_full: this.set('full'); return this.schedule(reason, 30_000);
      case CLOSE.budget_closed: this.set('closed'); return this.schedule(reason, 5 * 60_000);
      case CLOSE.rate_limited: return this.schedule(reason, 30_000);
    }
    // handshake recusado (401/403) aparece como 1006 sem nunca abrir. Após 3 falhas, se o
    // servidor responde à sonda, é recusa: desiste. Se não responde, é rede: continua tentando.
    if (!this.opened && this.attempt >= 3 && this.opt.probe) {
      const attempt = this.attempt;
      this.set('reconnecting', reason);
      this.opt.probe().then((up) => up, () => false as const).then((up) => {
        if (this.stopped || this.attempt !== attempt || this.ws?.readyState === 1) return;
        if (up === 'closed') { this.set('closed'); this.schedule(reason, 5 * 60_000); }
        else if (up) this.set('denied', 'handshake');
        else this.schedule(reason);
      });
      return;
    }
    this.schedule(reason);
  }

  private schedule(detail: string, min = 0): void {
    const base = Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** this.attempt);
    const delay = Math.max(min, base * (0.5 + this.opt.random())); // jitter: 50–150%
    this.attempt++;
    if (this.status !== 'full' && this.status !== 'closed') this.set('reconnecting', detail);
    this.retry = this.opt.setTimer(() => this.connect(), delay);
  }

  private startBeat(): void {
    this.stopBeat();
    const tick = () => {
      if (this.ws && this.ws.readyState === 1) {
        this.pingAt = this.opt.now();
        try { this.ws.send(PING); } catch { /* */ }
      }
      this.beat = this.opt.setTimer(tick, HEARTBEAT_MS);
    };
    this.beat = this.opt.setTimer(tick, HEARTBEAT_MS);
  }

  private stopBeat(): void {
    if (this.beat !== null) this.opt.clearTimer(this.beat);
    this.beat = null;
  }

  /** Envia se a conexão estiver aberta; senão descarta (a reconexão traz o estado de volta). */
  send(text: string): void {
    const ws = this.ws;
    if (ws && ws.readyState === 1) ws.send(text);
  }

  /** Reconecta já (botão da interface, ex.: depois de 'replaced'). */
  reconnectNow(): void {
    if (this.retry !== null) this.opt.clearTimer(this.retry);
    this.attempt = 0;
    this.stopped = false;
    try { this.ws?.close(1000, 'manual'); } catch { /* */ }
    this.ws = null;
    this.connect();
  }
}
