// Sessão multiplayer do cliente (P1.0). Pura: não conhece WebSocket, DOM nem PixiJS.
// O transporte (navegador, bot Node ou simulação) entrega textos em onText() e chama
// onOpen()/onClose(); a sessão devolve mensagens por `send` e expõe o estado para desenhar.

import type { Vec2 } from '../core/iso';
import type { TileMap } from '../core/map';
import type { Direction } from '../core/direction';
import { directionFromVector } from '../core/direction';
import { KEY_NONE, keyVector, pathLength } from '../core/motion';
import { ClockSync } from './clock';
import { SelfPredictor, type LocalEntry } from './predict';
import { INTERP_DELAY_MS, RemoteAvatar } from './remote';
import { Sequencer } from './sequencer';
import {
  encode, MAX_BATCH, MAX_REPLAY_MS, motionFromWire, parseServer, PROTO, type AvatarWire, type ClientMsg, type HistEntry, type MotionWire, type ServerMsg, lookFits,
} from './protocol';
import { cleanChatText } from './chat-text';

export interface SessionOptions {
  map: TileMap;
  /** Relógio local (ms, monotônico). */
  now(): number;
  send(text: string): void;
  build: string;
  contentHash: string;
  /** Identificador da carga da página (96 bits, base64url). */
  cs: string;
  look?: unknown;
  /** Atraso de interpolação dos remotos (ms). */
  interpDelay?: number;
  /** Só para reproduzir o achado do staging em teste: desliga o controle de frequência do movimento. */
  unthrottled?: boolean;
}

export interface PeerView {
  id: string;
  name: string;
  look: unknown;
  remote: RemoteAvatar;
}

/** Intervalos do protocolo de relógio (ms). */
const TIME_BURST = 3;
const TIME_BURST_GAP = 1000;
const TIME_PERIOD = 5 * 60_000;
const RESYNC_MIN_GAP = 5000;
const MAX_DELAY = 800;
/** Variação máxima do atraso de interpolação: 5 ms por segundo (δ estável). */
const DELAY_SLEW = 0.005;
const LAT_WINDOW = 128;
const DELAY_MARGIN = 10;
const LAT_LEARN = 32;
const DELAY_SLEW_LEARN = 0.03;

/**
 * Controle de frequência do movimento (hardening P1.0; v2 na revisão da movimentação). Espelho
 * CONSERVADOR do bucket `move` do servidor (3/s, rajada 6; inalterado): 2,5/s e rajada 5 absorvem
 * a compressão de chegada por jitter e picos. Uma ficha fica reservada para parar e reancorar.
 *
 * v2: a frequência limita só a REDE, nunca a tela. Toda entrada é aplicada na predição na hora
 * (como no offline) e registrada com instante e âncora; quando há ficha, tudo o que se acumulou
 * sai numa única mensagem e o servidor reaplica as entradas em ordem, cada uma no seu instante.
 * (No PR #8 a intenção esperava a ficha para aparecer na tela, e as intermediárias eram
 * descartadas: com 2–3 teclas rápidas, até metade das entradas nunca aparecia — "trava e desliza".)
 */
export const MOVE_RATE = 2.5;
export const MOVE_BURST = 5;
const MOVE_RESERVE = 1;
/** Idade (ms) a partir da qual um lote de mudanças sai com 1 ficha: folga para a janela de reaplicação. */
const SEND_URGENT_MS = MAX_REPLAY_MS - 150;
/** Espera após `rate_limited` (dobra a cada recusa seguida, até o teto). */
const LIMITED_BACKOFF = 800;
const LIMITED_BACKOFF_MAX = 10_000;

/**
 * Aparência (P1.1): espelho conservador do balde `look` do servidor (0,25/s, rajada 5). O editor só
 * envia ao salvar ou fechar; 4 gravações seguidas saem na hora (CA-11 < 1 s) e, acima disso, a mais
 * nova substitui a que espera (é estado: só a última importa). Saturação: 12/min por jogador
 * (custo quantificado em docs/infrastructure-budget.md, "Troca de aparência").
 */
export const LOOK_RATE = 0.2;
export const LOOK_BURST = 4;
/** Sem `ack` nesse prazo (conexão aberta), a enviada conta como perdida e volta à fila. */
const LOOK_ACK_TIMEOUT = 5000;
/** Espera após recusa (`rate_limited`) ou prazo esgotado: dobra a cada falha seguida, até o teto. */
const LOOK_RETRY_BASE = 1000;
const LOOK_RETRY_MAX = 8000;
/** Falhas seguidas antes de estacionar (a intenção fica guardada; nova gravação ou reconexão retomam). */
const LOOK_MAX_FAILS = 5;

/** Chat (P1.3a): mensagens esperando a conexão (sem `q` ainda); ids de eventos lembrados para deduplicar. */
const CHAT_QUEUE_MAX = 5;
const CHAT_SEEN_MAX = 300;

export type ChatState = 'sending' | 'sent' | 'failed' | 'unknown';
/** Mensagem de chat recebida (autor, nickname e horário do servidor). */
export interface ChatMessage { id: string; from: string; name: string; text: string; ts: number; self: boolean }

/** Prioridade no controle: parar > reancorar > mudança (direção/clique). */
type Level = 'stop' | 'anchor' | 'change';
/** Histograma da latência efetiva (input → aplicado na predição), em faixas de 50 ms; a última é ≥ 2 s. */
export const LATENCY_BIN_MS = 50;
const LATENCY_BINS = 41;

export type SessionEvent =
  | { kind: 'welcome'; you: string; ep: string; resumedQ: number | null }
  | { kind: 'join'; id: string }
  | { kind: 'leave'; id: string }
  | { kind: 'reset' }
  /** P1.1: aparência de um avatar mudou (`self`: o eco da própria, já saneada pelo servidor). */
  | { kind: 'look'; id: string; self: boolean }
  | { kind: 'notice'; code: string; /** ms até o fim do aviso (ex.: modo lento), no relógio local */ inMs?: number }
  /** P1.3a: mensagem de chat difundida (já deduplicada por `id`). */
  | { kind: 'chat'; msg: ChatMessage; /** eco da própria: o id local devolvido por `chat()` */ local?: number }
  /**
   * P1.3a: situação de uma mensagem própria (`local` = id devolvido por `chat()`):
   * - `sent`: só com prova — o eco do servidor, `duplicate` (a sala diz que ACEITOU essa `q`) ou a
   *   `q` na lista de aceitas do `welcome`. `lastQ ≥ q` sozinho NÃO prova (uma recusa seguida de outra
   *   operação com `q` maior também o avança);
   * - `failed` com o código: recusada (inclusive `chat_stale` = recusada antes, resposta perdida);
   * - `unknown` (`unconfirmed`): sem prova nem de entrega nem de recusa (sala perdeu o marco num
   *   deploy, ou `q` fora da janela lembrada). Nunca reenviada sozinha: a pessoa decide.
   */
  | { kind: 'chat_status'; local: number; state: ChatState; code?: string; wait?: number }
  | { kind: 'reject'; cut: boolean; reason?: string }
  | { kind: 'error'; code: string; re?: string }
  /**
   * P1.5a: assento do próprio jogador. `sitting`: pedido enviado; `seated`: confirmado pela sala;
   * `stood`: levantou (pedido, andar ou imposição do servidor); `failed`: recusado (`seat_taken`,
   * `too_far`, `rate_limited`…) ou perdido com a conexão (`offline`).
   */
  | { kind: 'seat_status'; seat: string | null; state: 'sitting' | 'seated' | 'stood' | 'failed'; code?: string };

export class NetSession {
  readonly clock: ClockSync;
  readonly seq = new Sequencer();
  readonly peers = new Map<string, PeerView>();
  self: { id: string; name: string; dir: Direction; predictor: SelfPredictor } | null = null;
  connected = false;
  private timeSent = 0;
  private nextTime = 0;
  private lastResync = -Infinity;
  private everWelcomed = false;
  readonly stats = {
    in: 0, out: 0, bytesIn: 0, bytesOut: 0, rejects: 0, cuts: 0, resyncs: 0, welcomes: 0, invalid: 0,
    /**
     * Controle de frequência: entradas enviadas na hora, que esperaram ficha (e saíram agrupadas),
     * descartadas por excesso de agrupamento (> MAX_BATCH), rate_limited recebidos; mensagens agrupadas.
     */
    moveImmediate: 0, moveDeferred: 0, moveCoalesced: 0, rateLimited: 0, moveBatches: 0,
    /** Maior atraso de ENVIO (ms): da entrada mais antiga de uma mensagem até ela sair. Não é atraso de tela. */
    moveMaxQueueAge: 0,
    /** Latência efetiva input → aplicado na predição (= na tela), ms. v2: sempre 0 (aplicação local). */
    moveMaxLatency: 0, stopMaxLatency: 0,
    moveLatencyHist: new Array<number>(LATENCY_BINS).fill(0),
  };
  private tokens = MOVE_BURST;
  private tokensAt = 0;
  private holdUntil = -Infinity;
  private limitedStreak = 0;
  /** O parar antecipado (durante a espera) já foi usado desde o último movimento aceito? */
  private earlyStopUsed = false;
  /** Entradas já aplicadas na predição e ainda não enviadas (da mais antiga à mais nova). */
  private log: LocalEntry[] = [];
  /** Último destino de clique (para reenviar o estado atual após rate_limited). */
  private lastTile: Vec2 | null = null;
  /** `welcome` desta conexão já chegou? Antes dele, nenhum movimento sai (a predição é da conexão anterior). */
  private ready = false;
  /** Teclado que o jogador está segurando (mesmo desconectado), para retomar após o `welcome`. */
  private heldKey = KEY_NONE;
  /** Observadores (UI, métricas). */
  onEvent: (e: SessionEvent) => void = () => {};
  /** Contador de mensagens com efeito desta carga de página (`cs`), ADR-0005. */
  private q = 0;
  /**
   * Caixa de saída da aparência: `lookWant` = a mais nova ainda não enviada; `lookSent` = enviada e
   * ainda sem `ack`. Aparência é estado: reenviar não muda o resultado (ADR-0005, "look").
   */
  private lookWant: unknown = undefined;
  private lookSent: { q: number; look: unknown; at: number } | null = null;
  private lookTokens = LOOK_BURST;
  private lookTokensAt = 0;
  /** Recuperação limitada: falhas seguidas e instante mínimo da próxima tentativa. */
  private lookFails = 0;
  private lookRetryAt = -Infinity;
  /** Aparência própria confirmada (eco saneado do servidor). */
  selfLook: unknown = undefined;
  readonly lookStats = { sent: 0, acked: 0, coalesced: 0, resent: 0, maxAckMs: 0, limited: 0, timeouts: 0, rejected: 0, parked: 0 };
  /** Chat (P1.3a): enviadas sem eco (por `q`), à espera da conexão e ids já vistos. */
  private chatLocal = 0;
  private readonly chatSent = new Map<number, { local: number; text: string }>();
  private chatQueue: Array<{ local: number; text: string }> = [];
  private readonly chatSeen = new Set<string>();
  readonly chatStats = { sent: 0, echoed: 0, resent: 0, failed: 0, unknown: 0, duplicatesIgnored: 0, received: 0 };
  /**
   * P1.5a: assento do próprio jogador confirmado pela sala (`t0` no relógio do servidor; o próprio
   * avatar senta na hora do eco: a predição já chegou ao acesso) e o pedido em voo. Qualquer
   * movimento local cancela o pedido em voo e levanta na tela (o servidor levanta no mesmo `move`).
   */
  selfSeat: { id: string; t0: number } | null = null;
  /** `q` = 0: esperando o registro de movimento esvaziar (o `move.to` até o acesso sai antes). */
  pendingSit: { seat: string; q: number } | null = null;
  /**
   * Revisão P1.5a: o que a SALA diz do próprio avatar (último assento e movimento confirmados pela
   * sequência de estado, pelo `welcome` e pelo snapshot), mesmo quando a tela ainda não os adotou
   * (eco ignorado, movimento local à frente). Sem nada próprio em voo, a tela converge para isto.
   */
  private srvSeat: { id: string; t0: number } | null = null;
  private srvMotion: MotionWire | null = null;
  /** `q` do `stand` enviado e ainda sem resposta (evento `seat null`, `ack` ou erro). */
  private standQ = 0;
  /** Sentado pela sala com a predição ainda não alinhada ao movimento dela (havia ação em voo). */
  private seatAlign = false;
  readonly seatStats = { requested: 0, seated: 0, failed: 0, stood: 0, ignored: 0, adopted: 0 };

  constructor(private readonly opt: SessionOptions) {
    this.clock = new ClockSync(opt.now);
    this.delay = this.delayTarget = opt.interpDelay ?? INTERP_DELAY_MS;
  }

  /**
   * Atraso de interpolação atual (ms). Mínimo INTERP_DELAY_MS; sobe para p90 da latência de
   * descida + 30 ms quando a rede é lenta (senão os eventos chegariam depois do instante
   * desenhado e o remoto extrapolaria e corrigiria). Muda devagar: a velocidade aparente dos
   * remotos varia no máximo DELAY_SLEW (0,5%).
   */
  get interpDelay(): number { return this.delay; }
  private delay: number;
  private delayTarget: number;
  private delayAt = 0;
  private readonly downLat: number[] = [];
  /** Instante do servidor em que os remotos são desenhados. */
  renderT(): number { return this.clock.serverNow() - this.delay; }

  /**
   * Amostra de latência origem→desenho: de um evento (agora − origem `ts`) ou de um RTT, que
   * tem a mesma composição (subida + descida). Alvo = p95 da janela + margem.
   */
  private noteLatency(lat: number): void {
    this.downLat.push(Math.max(0, lat));
    if (this.downLat.length > LAT_WINDOW) this.downLat.shift();
    const sorted = [...this.downLat].sort((x, y) => x - y);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    const want = Math.min(MAX_DELAY, Math.max(this.opt.interpDelay ?? INTERP_DELAY_MS, p95 + DELAY_MARGIN));
    // histerese assimétrica: subir cedo (evita extrapolar), descer só com folga grande
    if (want > this.delayTarget + 10 || want < this.delayTarget - 25 || !this.seenMove) this.delayTarget = want;
  }

  private noteDownLatency(origin: number, now: number): void {
    if (!this.clock.isSynced) return;
    this.noteLatency(now + this.clock.offset - origin);
    this.seenMove = true;
  }
  /** Até o primeiro movimento remoto, o atraso pode saltar (nada está sendo desenhado andando). */
  private seenMove = false;

  private slewDelay(now: number): void {
    const dt = Math.max(0, now - this.delayAt) / 1000;
    this.delayAt = now;
    const diff = this.delayTarget - this.delay;
    if (!this.seenMove) { this.delay = this.delayTarget; return; }
    // aprendendo a rede (poucas amostras): subir rápido; depois, devagar nos dois sentidos
    const step = (this.downLat.length < LAT_LEARN ? DELAY_SLEW_LEARN : DELAY_SLEW) * 1000 * dt;
    this.delay += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
  }

  private out(m: ClientMsg): void {
    // movimento leva o instante de envio no relógio do servidor (origem de desenho para os outros)
    if ((m.t === 'move.key' || m.t === 'move.to') && this.clock.isSynced) m = { ...m, c: Math.round(this.clock.serverNow()) };
    const text = encode(m);
    this.stats.out++;
    this.stats.bytesOut += text.length;
    this.opt.send(text);
  }

  // ---------- transporte ----------

  onOpen(): void {
    this.connected = true;
    this.ready = false;
    this.timeSent = 0;
    this.nextTime = this.opt.now();
    this.out({ t: 'hello', proto: PROTO, build: this.opt.build, catalog: this.opt.contentHash, cs: this.opt.cs, ...(this.opt.look !== undefined ? { look: this.opt.look } : {}), resume: this.everWelcomed });
  }

  onClose(): void {
    this.connected = false;
    this.ready = false;
    if (this.pendingSit) { this.seatFailed('offline'); }
    this.standQ = 0;
    // a predição continua desenhando o último estado; a fila de respostas se perde com a conexão
  }

  onText(text: string): void {
    this.stats.in++;
    this.stats.bytesIn += text.length;
    const parsed = parseServer(text);
    if (!parsed.ok) { this.stats.invalid++; return; }
    this.handle(parsed.msg);
  }

  // ---------- entrada do jogador ----------

  /** Teclado: código 0..8 (KEY_NONE = parado). Aplica na hora; a rede leva quando houver ficha. */
  key(d: number): void {
    this.heldKey = d;
    const s = this.self;
    if (!s || !this.connected || !this.ready) return;
    const now = this.opt.now();
    const kind = s.predictor.m.kind;
    // soltar as teclas só importa se o teclado estava movendo (não interrompe um clique)
    if (d === KEY_NONE ? kind !== 'key' : kind === 'key' && s.predictor.d === d) return;
    if (d !== KEY_NONE) this.leaveSeatLocally();
    this.push(s.predictor.applyKey(d, now), now);
  }

  click(tile: Vec2): boolean {
    const s = this.self;
    if (!s || !this.connected || !this.ready) return false;
    const now = this.opt.now();
    const e = s.predictor.applyClick(tile, now);
    if (!e) return false;
    const departs = s.predictor.m.kind === 'path' && pathLength(s.predictor.m.p, s.predictor.m.path) > 1e-6;
    // sentado, um clique que não desloca (o próprio acesso) não é movimento: nada sai
    if (!departs && (this.selfSeat || this.pendingSit)) return true;
    if (departs) this.leaveSeatLocally();
    this.lastTile = tile;
    this.push(e, now);
    return true;
  }

  /** Entrada já aplicada na tela: registra e tenta enviar. */
  private push(e: LocalEntry, now: number): void {
    this.noteIntentLatency(0, e.kind === 'key' && e.d === KEY_NONE);
    const wasEmpty = !this.log.length;
    this.log.push(e);
    if (this.log.length > MAX_BATCH) { this.log.shift(); this.stats.moveCoalesced++; } // a âncora seguinte absorve
    this.flush(now);
    if (wasEmpty && !this.log.length) this.stats.moveImmediate++;
    else this.stats.moveDeferred++;
  }

  /** Parar e reancorar não esperam pela folga das mudanças (usam a ficha reservada). */
  private level(e: LocalEntry): Level {
    if (e.kind === 'key' && e.d === KEY_NONE) return 'stop';
    return e.kind === 'key' && e.anchor ? 'anchor' : 'change';
  }

  /**
   * Envia o que se acumulou, se houver ficha: uma mensagem, a última entrada como principal. Um lote
   * cuja entrada mais antiga se aproxima da janela de reaplicação do servidor sai com 1 ficha (como
   * parar e reancorar): mais velha que MAX_REPLAY_MS, o servidor a aplicaria tarde (divergência →
   * corte). Com reposição de 2,5/s, nenhuma entrada passa de ~450 ms no registro.
   */
  private flush(now: number): void {
    const log = this.log;
    if (!log.length) return;
    let level = this.level(log[log.length - 1]);
    if (level === 'change' && now - log[0].t >= SEND_URGENT_MS) level = 'anchor';
    if (!this.take(now, level)) return;
    this.log = [];
    const ago = (t: number) => Math.min(MAX_REPLAY_MS, Math.max(0, Math.round(now - t)));
    const last = log[log.length - 1];
    this.stats.moveMaxQueueAge = Math.max(this.stats.moveMaxQueueAge, now - log[0].t);
    if (log.length > 1) this.stats.moveBatches++;
    const h: HistEntry[] = log.slice(0, -1).map((e) => (e.kind === 'key' ? [ago(e.t), e.p.x, e.p.y, e.d] : [ago(e.t), e.p.x, e.p.y, e.tile.x, e.tile.y]));
    const a = ago(last.t);
    const extra = { ...(a > 0 ? { a } : {}), ...(h.length ? { h } : {}) };
    const msg: ClientMsg = last.kind === 'key'
      ? { t: 'move.key', d: last.d, p: [last.p.x, last.p.y], ...extra }
      : { t: 'move.to', to: [last.tile.x, last.tile.y], p: [last.p.x, last.p.y], ...extra };
    if (last.kind === 'to') this.lastTile = last.tile;
    this.self!.predictor.sent(last.t);
    this.out(msg);
  }

  private noteIntentLatency(ms: number, stop: boolean): void {
    this.stats.moveMaxLatency = Math.max(this.stats.moveMaxLatency, ms);
    if (stop) this.stats.stopMaxLatency = Math.max(this.stats.stopMaxLatency, ms);
    this.stats.moveLatencyHist[Math.min(LATENCY_BINS - 1, Math.floor(ms / LATENCY_BIN_MS))]++;
  }

  /**
   * Consome uma ficha se houver. Mudanças respeitam a reserva (≥ 2 fichas); parar e reancorar
   * precisam de 1. Durante a espera após `rate_limited`, só PARAR sai: as fichas foram zeradas no
   * aviso e voltam a 2,5/s, então o parar sai ≥ 400 ms depois dele — o servidor repõe 1 ficha em
   * 333 ms (3/s), contados da chegada que recusou, que é anterior ao aviso. O parar antecipado vale
   * UMA vez até o próximo movimento aceito: sem ciclo, qualquer que seja o servidor. (v2: na TELA
   * o parar é sempre imediato; isto rege só quando o servidor fica sabendo.)
   */
  private take(now: number, level: Level): boolean {
    this.tokens = Math.min(MOVE_BURST, this.tokens + MOVE_RATE * Math.max(0, now - this.tokensAt) / 1000);
    this.tokensAt = now;
    if (this.opt.unthrottled) return true;
    const held = now < this.holdUntil;
    if (held && (level !== 'stop' || this.earlyStopUsed)) return false;
    if (this.tokens < 1 + (level === 'change' ? MOVE_RESERVE : 0)) return false;
    this.tokens -= 1;
    if (held) this.earlyStopUsed = true;
    return true;
  }

  /** Entradas aplicadas e ainda não enviadas. */
  get unsent(): readonly LocalEntry[] { return this.log; }

  // ---------- assentos (P1.5a) ----------

  /**
   * Pede o assento `seat` (o jogador chegou ao acesso). A confirmação é o evento `seat`; a recusa,
   * `error {re: 'sit'}`. Sem conexão pronta, não guarda: o pedido só faz sentido na hora.
   */
  sit(seat: string): boolean {
    if (!this.self || !this.connected || !this.ready) return false;
    if (this.selfSeat?.id === seat || this.pendingSit?.seat === seat) return true;
    this.pendingSit = { seat, q: 0 };
    this.seatStats.requested++;
    this.onEvent({ kind: 'seat_status', seat, state: 'sitting' });
    this.flushSit(this.opt.now());
    return true;
  }

  /**
   * O pedido só sai com o registro de movimento vazio: um `move.to` até o acesso que ainda espera
   * ficha precisa chegar antes, senão a sala veria o avatar longe (`too_far`).
   */
  private flushSit(now: number): void {
    const p = this.pendingSit;
    if (!p || p.q !== 0 || !this.connected || !this.ready) return;
    if (this.log.length) this.flush(now);
    if (this.log.length) return;
    p.q = ++this.q;
    this.out({ t: 'sit', seat: p.seat, q: p.q });
  }

  /** Levantar (tecla E). Confirmado pelo evento `seat {seat: null}`. */
  stand(): boolean {
    if (!this.connected || !this.ready || (!this.selfSeat && !this.pendingSit)) return false;
    this.pendingSit = null;
    this.standQ = ++this.q;
    this.out({ t: 'stand', q: this.standQ });
    return true;
  }

  /** Movimento local que desloca: cancela o pedido em voo e levanta na tela (o `move` levanta na sala). */
  private leaveSeatLocally(): void {
    const had = this.selfSeat ?? this.pendingSit;
    this.pendingSit = null;
    if (!had) return;
    const id = 'id' in had ? had.id : had.seat;
    this.selfSeat = null;
    this.seatStats.stood++;
    this.onEvent({ kind: 'seat_status', seat: id, state: 'stood' });
  }

  private seatFailed(code: string): void {
    const p = this.pendingSit;
    if (!p) return;
    this.pendingSit = null;
    this.seatStats.failed++;
    this.onEvent({ kind: 'seat_status', seat: p.seat, state: 'failed', code });
  }

  /**
   * A tela converge para a sala (revisão P1.5a): sem nada próprio em voo — pedido de assento,
   * `stand`, movimento enviado ou por enviar, tecla segurada —, se o assento da tela difere do que a
   * sala confirmou, adota o da sala; sentado, adota também o movimento dela (parado no acesso). Cobre
   * o movimento recusado (limite, sem caminho) depois de levantar só na tela, o pedido cancelado na
   * tela que a sala concedeu, o `stand` recusado e o eco perdido. Chamado a cada quadro.
   */
  private syncSeat(now: number): void {
    const s = this.self;
    if (!s || !this.ready || this.pendingSit || this.standQ || this.log.length || s.predictor.pendingCount > 0 || this.heldKey !== KEY_NONE) return;
    const was = this.selfSeat?.id ?? null;
    const want = this.srvSeat;
    if (was === (want?.id ?? null)) {
      // sentado, mas o eco chegou com ação própria em voo que a sala recusou depois (`seated`, limite):
      // a predição ficou onde a tela andou; sentado não se anda, então adota o movimento da sala
      if (want && this.seatAlign && this.srvMotion) s.predictor.reset(this.srvMotion, this.clock.offset, now);
      this.seatAlign = false;
      return;
    }
    this.seatAlign = false;
    this.seatStats.adopted++;
    this.selfSeat = want ? { ...want } : null;
    if (want) {
      if (this.srvMotion) s.predictor.reset(this.srvMotion, this.clock.offset, now);
      this.onEvent({ kind: 'seat_status', seat: want.id, state: 'seated' });
    } else if (was !== null) {
      this.seatStats.stood++;
      this.onEvent({ kind: 'seat_status', seat: was, state: 'stood' });
    }
  }

  /** O pedido em voo foi resolvido sem eco (snapshot ou `ack`): sentado se a sala o tem no assento. */
  private settlePendingSit(): void {
    const p = this.pendingSit;
    if (!p || p.q === 0) return;
    if (this.srvSeat?.id !== p.seat) return this.seatFailed('unknown');
    this.pendingSit = null;
    this.selfSeat = { ...this.srvSeat };
    this.seatAlign = true; // sentado: a predição adota o movimento da sala no repouso
    this.seatStats.seated++;
    this.onEvent({ kind: 'seat_status', seat: p.seat, state: 'seated' });
  }

  /** Evento `seat` do próprio avatar. */
  private onSelfSeat(m: Extract<ServerMsg, { t: 'seat' }>, now: number): void {
    const s = this.self!;
    this.srvSeat = m.seat !== null ? { id: m.seat, t0: m.t0 } : null;
    if (m.m) this.srvMotion = m.m;
    if (m.seat === null) this.standQ = 0;
    if (m.seat !== null) {
      // só vale o eco do pedido ainda de pé: se o jogador andou depois de pedir, o `move` que vem
      // em seguida já o levanta na sala — adotar agora faria o avatar piscar no assento
      if (this.pendingSit?.seat !== m.seat) { if (this.selfSeat?.id !== m.seat) this.seatStats.ignored++; return; }
      this.pendingSit = null;
      this.selfSeat = { id: m.seat, t0: m.t0 };
      s.dir = m.dir;
      if (m.m && !this.log.length && s.predictor.pendingCount === 0) s.predictor.reset(m.m, this.clock.offset, now);
      else if (m.m) this.seatAlign = true;
      this.seatStats.seated++;
      this.onEvent({ kind: 'seat_status', seat: m.seat, state: 'seated' });
      return;
    }
    const was = this.selfSeat?.id ?? null;
    this.selfSeat = null;
    if (m.m && !this.log.length && s.predictor.pendingCount === 0) s.predictor.reset(m.m, this.clock.offset, now);
    if (was !== null) { this.seatStats.stood++; this.onEvent({ kind: 'seat_status', seat: was, state: 'stood' }); }
  }

  // ---------- aparência (P1.1) ----------

  /**
   * Aparência nova (editor salvou/fechou). Vale na hora para o próximo `hello` (reconexão) e sai
   * para a sala assim que houver ficha; se outra chegar antes, a mais nova substitui a que espera.
   */
  setLook(look: unknown): void {
    // fora da forma do protocolo: recusada aqui (no `hello`, envenenaria toda reconexão)
    if (!lookFits(look)) { this.lookStats.rejected++; return; }
    this.opt.look = look;
    if (this.lookWant !== undefined) this.lookStats.coalesced++;
    this.lookWant = look;
    this.lookFails = 0; // intenção nova da pessoa: tira do estacionamento (a espera em curso vale)
    this.flushLook(this.opt.now());
  }

  /** Há aparência mais nova esperando ficha (o eco que chegar é de uma anterior)? */
  get lookWaiting(): boolean { return this.lookWant !== undefined; }

  /** Há aparência por enviar ou por confirmar? */
  get lookPending(): boolean { return this.lookWant !== undefined || this.lookSent !== null; }

  private flushLook(now: number): void {
    // uma por vez: o eco que chegar é sempre o da enviada (nunca uma mais velha por cima da nova)
    if (this.lookWant === undefined || this.lookSent !== null || !this.connected || !this.ready) return;
    if (now < this.lookRetryAt || this.lookFails >= LOOK_MAX_FAILS) return;
    this.lookTokens = Math.min(LOOK_BURST, this.lookTokens + (LOOK_RATE * Math.max(0, now - this.lookTokensAt)) / 1000);
    this.lookTokensAt = now;
    if (this.lookTokens < 1) return;
    this.lookTokens -= 1;
    const look = this.lookWant;
    this.lookWant = undefined;
    this.lookSent = { q: ++this.q, look, at: now };
    this.lookStats.sent++;
    this.out({ t: 'look', look, q: this.lookSent.q });
  }

  private onAck(q: number, now: number): void {
    if (this.lookSent && q >= this.lookSent.q) {
      this.lookStats.acked++;
      this.lookStats.maxAckMs = Math.max(this.lookStats.maxAckMs, now - this.lookSent.at);
      this.lookSent = null;
      this.lookFails = 0;
      this.lookRetryAt = -Infinity;
    }
  }

  /**
   * A enviada não foi aceita (recusa por ficha ou prazo sem `ack`): volta à fila — a não ser que já
   * haja uma mais nova, que vence — e a próxima tentativa espera 1, 2, 4, 8 s. Na 5ª falha seguida
   * estaciona: nada sai sozinho até nova gravação ou reconexão (cujo `hello` já leva a aparência).
   * Reenviar é seguro: `look` é estado, e o `q` novo nunca é tomado por duplicata.
   */
  private lookFailed(now: number): void {
    if (!this.lookSent) return;
    if (this.lookWant === undefined) this.lookWant = this.lookSent.look;
    this.lookSent = null;
    this.lookFails++;
    this.lookRetryAt = now + Math.min(LOOK_RETRY_MAX, LOOK_RETRY_BASE * 2 ** (this.lookFails - 1));
    if (this.lookFails >= LOOK_MAX_FAILS) this.lookStats.parked++;
  }

  private onLookError(code: string, now: number): void {
    if (!this.lookSent) return;
    if (code === 'rate_limited') { this.lookStats.limited++; this.lookFailed(now); return; }
    // recusa de conteúdo (forma inválida): repetir a mesma daria o mesmo erro; descarta só essa
    this.lookStats.rejected++;
    this.lookSent = null;
  }

  // ---------- chat (P1.3a) ----------

  /**
   * Envia uma mensagem de chat. A regra é a do servidor (`cleanChatText`), antecipada aqui para não
   * enviar o que seria recusado. Sem conexão pronta, espera (até CHAT_QUEUE_MAX) e sai após o
   * `welcome`. Devolve o id local usado nos eventos `chat_status`.
   */
  chat(raw: string): { ok: true; local: number; text: string } | { ok: false; code: string } {
    const c = cleanChatText(raw);
    if (!c.ok) return c;
    const local = ++this.chatLocal;
    if (this.connected && this.ready) this.sendChat(local, c.text);
    else if (this.chatQueue.length >= CHAT_QUEUE_MAX) return { ok: false, code: 'offline' };
    else this.chatQueue.push({ local, text: c.text });
    return { ok: true, local, text: c.text };
  }

  private sendChat(local: number, text: string, q = ++this.q): void {
    this.chatSent.set(q, { local, text });
    this.chatStats.sent++;
    this.onEvent({ kind: 'chat_status', local, state: 'sending' });
    this.out({ t: 'chat', text, q });
  }

  private onChat(m: Extract<ServerMsg, { t: 'chat' }>): void {
    if (this.chatSeen.has(m.id)) { this.chatStats.duplicatesIgnored++; return; }
    this.chatSeen.add(m.id);
    if (this.chatSeen.size > CHAT_SEEN_MAX) this.chatSeen.delete(this.chatSeen.values().next().value as string);
    const self = !!this.self && m.from === this.self.id;
    let local: number | undefined;
    if (self && m.q !== undefined) {
      const p = this.chatSent.get(m.q);
      if (p) { this.chatSent.delete(m.q); this.chatStats.echoed++; local = p.local; this.onEvent({ kind: 'chat_status', local, state: 'sent' }); }
    }
    this.chatStats.received++;
    this.onEvent({ kind: 'chat', msg: { id: m.id, from: m.from, name: m.name, text: m.text, ts: m.ts, self }, ...(local !== undefined ? { local } : {}) });
  }

  private onChatError(code: string, q: number | undefined, wait: number | undefined): void {
    const p = q === undefined ? undefined : this.chatSent.get(q);
    if (!p) return;
    this.chatSent.delete(q!);
    // duplicata = a sala já ACEITOU essa `q` (o eco se perdeu numa queda): chegou
    if (code === 'duplicate') { this.onEvent({ kind: 'chat_status', local: p.local, state: 'sent' }); return; }
    if (code === 'chat_unknown') return this.chatUnknown(p.local);
    this.chatStats.failed++;
    this.onEvent({ kind: 'chat_status', local: p.local, state: 'failed', code, ...(wait !== undefined ? { wait } : {}) });
  }

  private chatUnknown(local: number): void {
    this.chatStats.unknown++;
    this.onEvent({ kind: 'chat_status', local, state: 'unknown', code: 'unconfirmed' });
  }

  /**
   * Reconexão (ADR-0005): `q > lastQ` não foi processada e é reenviada com a MESMA `q` (exatamente
   * uma vez). `q ≤ lastQ` foi processada, mas só é "enviada" se estiver entre as aceitas do `welcome`;
   * fora delas e dentro da janela completa, foi recusada (`chat_stale`); fora da janela ou sem a
   * lista, indeterminada. Sem marco (`lastQ` nulo), nada é reenviado sozinho (no máximo uma vez):
   * indeterminada. Depois saem as que esperavam a conexão.
   */
  private resumeChat(lastQ: number | null, chat?: { qs: number[]; from: number }): void {
    const pending = [...this.chatSent].sort((x, y) => x[0] - y[0]);
    this.chatSent.clear();
    for (const [q, p] of pending) {
      if (lastQ === null) this.chatUnknown(p.local);
      else if (q > lastQ) { this.chatStats.resent++; this.sendChat(p.local, p.text, q); }
      else if (chat?.qs.includes(q)) this.onEvent({ kind: 'chat_status', local: p.local, state: 'sent' });
      else if (chat && q >= chat.from) { this.chatStats.failed++; this.onEvent({ kind: 'chat_status', local: p.local, state: 'failed', code: 'chat_stale' }); }
      else this.chatUnknown(p.local);
    }
    const queued = this.chatQueue;
    this.chatQueue = [];
    for (const p of queued) this.sendChat(p.local, p.text);
  }

  /** Mensagens próprias ainda sem confirmação (enviadas + esperando a conexão). */
  get chatPending(): number { return this.chatSent.size + this.chatQueue.length; }

  /** Chamar a cada quadro: relógio, reancoragem e sincronização periódica. */
  tick(): void {
    const now = this.opt.now();
    this.clock.tick();
    this.slewDelay(now);
    if (!this.connected) return;
    if (this.ready) {
      if (this.lookSent && now - this.lookSent.at > LOOK_ACK_TIMEOUT) { this.lookStats.timeouts++; this.lookFailed(now); }
      this.flushLook(now);
    }
    if (this.self && this.ready) {
      this.flush(now);
      this.flushSit(now);
      this.syncSeat(now);
      // reancoragem: só sem nada por enviar (a mensagem que sair já é a âncora) e com ficha
      // (se não houver ficha, a âncora espera no registro como qualquer entrada)
      const e = this.log.length ? null : this.self.predictor.anchorDue(now);
      if (e) { this.log.push(e); this.flush(now); }
    }
    if (now >= this.nextTime) {
      this.out({ t: 'time', c: now });
      this.timeSent++;
      this.nextTime = now + (this.timeSent < TIME_BURST ? TIME_BURST_GAP : TIME_PERIOD);
    }
  }

  // ---------- servidor ----------

  private handle(m: ServerMsg): void {
    const now = this.opt.now();
    switch (m.t) {
      case 'welcome': return this.onWelcome(m, now);
      case 'time': {
        this.clock.sample(m.c, m.s);
        this.noteLatency(now - m.c); // RTT ≈ latência origem→observador
        return;
      }
      case 'snapshot': {
        const act = this.seq.accept(m);
        if (act.kind === 'reset') this.applySnapshot(m.avatars, now);
        return;
      }
      case 'look': {
        const act = this.seq.accept(m);
        if (act.kind === 'gap') return this.requestResync(now);
        if (act.kind !== 'apply') return;
        if (this.self && m.id === this.self.id) { this.selfLook = m.look; this.onEvent({ kind: 'look', id: m.id, self: true }); return; }
        const peer = this.peers.get(m.id);
        if (!peer) return this.requestResync(now);
        peer.look = m.look;
        this.onEvent({ kind: 'look', id: m.id, self: false });
        return;
      }
      case 'seat': {
        const act = this.seq.accept(m);
        if (act.kind === 'gap') return this.requestResync(now);
        if (act.kind !== 'apply') return;
        if (this.self && m.id === this.self.id) return this.onSelfSeat(m, now);
        const peer = this.peers.get(m.id);
        if (!peer) return this.requestResync(now);
        if (m.m) peer.remote.set(motionFromWire(m.m, 0, true), m.dir, this.renderT());
        peer.remote.setSeat(m.seat, m.t0, m.dir);
        return;
      }
      case 'join': case 'leave': case 'move': {
        if (m.t === 'move') this.noteDownLatency(m.m.ts ?? m.m.t0, now);
        const act = this.seq.accept(m);
        if (act.kind === 'gap') return this.requestResync(now);
        if (act.kind !== 'apply') return;
        if (m.t === 'join') return this.upsert(m.avatar, now, true);
        if (m.t === 'leave') { this.peers.delete(m.id); this.onEvent({ kind: 'leave', id: m.id }); return; }
        if (this.self && m.id === this.self.id) {
          // a sala levantou o avatar (movimento válido): o local já levantou ao andar
          this.srvSeat = null;
          this.srvMotion = m.m;
          this.seatAlign = false;
          if (this.selfSeat) { const was = this.selfSeat.id; this.selfSeat = null; this.seatStats.stood++; this.onEvent({ kind: 'seat_status', seat: was, state: 'stood' }); }
          this.limitedStreak = 0;
          this.earlyStopUsed = false;
          this.self.dir = m.dir;
          this.self.predictor.onSelfMove(m.m, now, this.log.length > 0);
          return;
        }
        const peer = this.peers.get(m.id);
        if (peer) {
          // mensagem agrupada: os trechos intermediários e o final (ver RemoteAvatar.setBatch)
          const segs = [...(m.h ?? []).map((w) => ({ m: motionFromWire(w, 0, true), dir: dirOf(w, peer.remote.dir) })), { m: motionFromWire(m.m, 0, true), dir: m.dir }];
          peer.remote.setBatch(segs, this.renderT(), (m.m.a ?? 0) > 0 || segs.length > 1);
          // mover tira do assento a partir do início do movimento (no relógio de desenho)
          peer.remote.setSeat(null, segs[0].m.t0, m.dir);
        }
        else this.requestResync(now); // movimento de quem não conhecemos: estado divergiu
        return;
      }
      case 'move.reject':
        this.stats.rejects++;
        if (m.cut) this.stats.cuts++;
        this.onEvent({ kind: 'reject', cut: m.cut, reason: m.reason });
        return; // o `move` difundido logo em seguida traz o estado autoritativo
      case 'error':
        if (m.re === 'move.key' || m.re === 'move.to') {
          this.self?.predictor.onMoveError();
          if (m.code === 'rate_limited') this.onMoveLimited(now);
        }
        if (m.re === 'look') this.onLookError(m.code, now);
        if (m.re === 'chat') this.onChatError(m.code, m.q, m.wait);
        if (m.re === 'sit' && this.pendingSit && this.pendingSit.q !== 0 && (m.q === undefined || m.q === this.pendingSit.q)) this.seatFailed(m.code);
        if (m.re === 'stand') this.standQ = 0; // recusado: a sala não mudou (o quadro seguinte reconcilia)
        this.onEvent({ kind: 'error', code: m.code, re: m.re });
        return;
      case 'notice':
        this.onEvent({ kind: 'notice', code: m.code, ...(m.until !== undefined ? { inMs: Math.max(0, m.until - this.clock.serverNow()) } : {}) });
        return;
      case 'chat': return this.onChat(m);
      case 'ack':
        // `sit` confirmado sem evento (a sala já o tinha nesse assento, ou `q` repetida)
        if (this.pendingSit && this.pendingSit.q !== 0 && m.q >= this.pendingSit.q) this.settlePendingSit();
        if (this.standQ && m.q >= this.standQ) this.standQ = 0;
        return this.onAck(m.q, now);
    }
  }

  /**
   * O servidor descartou um movimento (não deveria acontecer com o controle acima, mas pode após
   * uma mudança de limites ou relógio). A predição já o aplicou: reenviar o ESTADO ATUAL uma vez,
   * depois de esperar (exponencial), reconcilia sem ciclo — nunca a mensagem perdida, nunca mais
   * de uma na fila.
   */
  private onMoveLimited(now: number): void {
    this.stats.rateLimited++;
    const wait = Math.min(LIMITED_BACKOFF_MAX, LIMITED_BACKOFF * 2 ** this.limitedStreak);
    this.limitedStreak++;
    this.holdUntil = now + wait;
    this.tokens = 0;
    const s = this.self;
    // o que estava por enviar sai na próxima ficha (é o estado mais novo); senão, o estado atual
    if (!s || this.log.length) return;
    const e = s.predictor.m.kind === 'path' && this.lastTile ? s.predictor.applyClick(this.lastTile, now) : s.predictor.applyKey(s.predictor.d, now);
    if (e) this.log.push(e);
  }

  private onWelcome(m: Extract<ServerMsg, { t: 'welcome' }>, now: number): void {
    this.stats.welcomes++;
    // conexão nova: o bucket do servidor recomeça cheio; a fila antiga não vale (a entrada
    // reemite o teclado quando muda; o estado agora é o do servidor)
    this.log = [];
    this.tokens = MOVE_BURST;
    this.tokensAt = now;
    this.holdUntil = -Infinity;
    this.limitedStreak = 0;
    this.earlyStopUsed = false;
    this.everWelcomed = true;
    // caixa de saída (ADR-0005): o contador continua acima do marco do servidor; a aparência
    // enviada e sem `ack` é confirmada pelo marco (`lastQ ≥ q`) ou reenviada (é estado: repetir
    // não muda nada). O `hello` desta conexão já levou a aparência mais nova.
    this.q = Math.max(this.q, m.lastQ ?? 0);
    this.lookTokens = LOOK_BURST;
    this.lookTokensAt = now;
    this.lookFails = 0;
    this.lookRetryAt = -Infinity;
    if (this.lookSent) {
      if (m.lastQ !== null && m.lastQ >= this.lookSent.q) this.onAck(this.lookSent.q, now);
      else {
        if (this.lookWant === undefined) this.lookWant = this.lookSent.look;
        this.lookSent = null;
        this.lookStats.resent++;
      }
    }
    this.clock.seed(m.now);
    this.seq.base(m.ep, m.rs);
    this.peers.clear();
    const me = m.avatars.find((a) => a.id === m.you);
    if (me) {
      const pred = this.self?.id === m.you ? this.self.predictor : new SelfPredictor(this.opt.map, motionFromWire(me.m).p, now);
      pred.reset(me.m, this.clock.offset, now);
      this.self = { id: me.id, name: me.name, dir: me.dir, predictor: pred };
      this.selfLook = me.look;
      // conexão nova: o assento é o que a sala diz (reconexão e substituição entram em pé)
      const was = this.selfSeat?.id ?? null;
      this.selfSeat = me.seat ? { ...me.seat } : null;
      this.srvSeat = me.seat ? { ...me.seat } : null;
      this.srvMotion = me.m;
      this.pendingSit = null;
      this.standQ = 0;
      if (was !== null && this.selfSeat?.id !== was) { this.seatStats.stood++; this.onEvent({ kind: 'seat_status', seat: was, state: 'stood' }); }
    }
    for (const a of m.avatars) if (a.id !== m.you) this.upsert(a, now, false);
    this.ready = true;
    this.onEvent({ kind: 'welcome', you: m.you, ep: m.ep, resumedQ: m.lastQ });
    this.resumeChat(m.lastQ, m.chat); // antes da aparência: as `q` reenviadas são menores que as novas
    this.flushLook(now);
    // ainda segurando uma tecla desde antes da queda: retoma a partir da posição do servidor
    if (this.heldKey !== KEY_NONE) this.key(this.heldKey);
  }

  /** Snapshot: estado inteiro. Remove quem sumiu, acrescenta quem chegou — sem duplicatas. */
  private applySnapshot(avatars: AvatarWire[], now: number): void {
    const ids = new Set(avatars.map((a) => a.id));
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.peers.delete(id);
    for (const a of avatars) {
      if (this.self && a.id === this.self.id) {
        this.srvSeat = a.seat ? { ...a.seat } : null;
        this.srvMotion = a.m;
        // o snapshot responde a um `resync` pedido DEPOIS de a sala processar o `sit` (a lacuna que
        // o motivou veio do eco): com o assento nele, o pedido está concedido
        if (this.pendingSit && this.pendingSit.q !== 0 && this.srvSeat?.id === this.pendingSit.seat) this.settlePendingSit();
        // só adota se não há ação local em voo NEM por enviar: as entradas do registro já estão na
        // tela (local-first) e o servidor ainda vai reaplicá-las; adotar agora desfaria o que o
        // jogador fez. O eco do lote reconcilia.
        if (this.self.predictor.pendingCount === 0 && this.log.length === 0) {
          this.self.predictor.reset(a.m, this.clock.offset, now);
          // assento: o da sala, a não ser que haja pedido em voo (o eco decide)
          if (!this.pendingSit) {
            const was = this.selfSeat?.id ?? null;
            this.selfSeat = a.seat ? { ...a.seat } : null;
            if (was !== null && this.selfSeat?.id !== was) { this.seatStats.stood++; this.onEvent({ kind: 'seat_status', seat: was, state: 'stood' }); }
          }
        }
        this.selfLook = a.look;
        continue;
      }
      this.upsert(a, now, false);
    }
    this.onEvent({ kind: 'reset' });
  }

  private upsert(a: AvatarWire, now: number, announce: boolean): void {
    if (this.self && a.id === this.self.id) return; // o próprio join: a predição já é a verdade local
    const m = motionFromWire(a.m, 0, true);
    const peer = this.peers.get(a.id);
    if (peer) {
      peer.remote.reset(m, a.dir, this.renderT());
      peer.remote.resetSeat(a.seat ?? null);
      peer.look = a.look;
      peer.name = a.name;
      return;
    }
    const remote = new RemoteAvatar(this.opt.map, m, a.dir);
    remote.resetSeat(a.seat ?? null);
    this.peers.set(a.id, { id: a.id, name: a.name, look: a.look, remote });
    if (announce) this.onEvent({ kind: 'join', id: a.id });
    void now;
  }

  private requestResync(now: number): void {
    if (now - this.lastResync < RESYNC_MIN_GAP) return;
    this.lastResync = now;
    this.stats.resyncs++;
    this.out({ t: 'resync' });
  }

  /** Direção para desenhar o próprio avatar (pela predição, não pelo eco). */
  selfDir(now: number): Direction {
    const s = this.self!;
    const ev = s.predictor.eval(now);
    if (ev.moving) s.dir = directionFromVector(ev.heading.x, ev.heading.y, s.dir);
    return s.dir;
  }
}

/** Direção desenhada de um trecho intermediário (o servidor manda só a do final). */
function dirOf(w: MotionWire, fallback: Direction): Direction {
  if (w.k === 'k') { const v = keyVector(w.d); return directionFromVector(v.x, v.y, fallback); }
  if (w.k === 'p' && w.path.length) return directionFromVector(w.path[0][0] + 0.5 - w.p[0], w.path[0][1] + 0.5 - w.p[1], fallback);
  return fallback;
}

/** 96 bits aleatórios em base64url (16 caracteres) para `cs`. */
export function newClientSession(random: (n: number) => Uint8Array): string {
  const b = random(12);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
