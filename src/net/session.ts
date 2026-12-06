// Sessão multiplayer do cliente (P1.0). Pura: não conhece WebSocket, DOM nem PixiJS.
// O transporte (navegador, bot Node ou simulação) entrega textos em onText() e chama
// onOpen()/onClose(); a sessão devolve mensagens por `send` e expõe o estado para desenhar.

import type { Vec2 } from '../core/iso';
import type { TileMap } from '../core/map';
import type { Direction } from '../core/direction';
import { directionFromVector } from '../core/direction';
import { KEY_NONE, planPath, qvFree } from '../core/motion';
import { ClockSync } from './clock';
import { SelfPredictor } from './predict';
import { INTERP_DELAY_MS, RemoteAvatar } from './remote';
import { Sequencer } from './sequencer';
import {
  encode, motionFromWire, parseServer, PROTO, type AvatarWire, type ClientMsg, type ServerMsg,
} from './protocol';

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
 * Controle de frequência do movimento (hardening P1.0). Espelho CONSERVADOR do bucket `move` do
 * servidor (3/s, rajada 6; inalterado): 2,5/s e rajada 5 absorvem a compressão de chegada por
 * jitter e picos. Uma ficha fica reservada para o que não pode esperar — parar e reancorar —, de
 * modo que mudanças de direção/clique só saem com ≥ 2 fichas. Acima disso, a intenção espera
 * num único espaço (a mais recente vence) e só é aplicada localmente quando sai: a predição
 * nunca diverge do servidor por uma mensagem que ele recusaria.
 */
export const MOVE_RATE = 2.5;
export const MOVE_BURST = 5;
const MOVE_RESERVE = 1;
/** Espera após `rate_limited` (dobra a cada recusa seguida, até o teto). */
const LIMITED_BACKOFF = 800;
const LIMITED_BACKOFF_MAX = 10_000;

/** `at`: quando a fila começou a esperar (idade da fila); `latest`: quando chegou a intenção que está nela. */
type Intent = ({ kind: 'key'; d: number } | { kind: 'to'; tile: Vec2 }) & { at: number; latest: number; /** reconciliação, não input do jogador */ sys?: true };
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
  | { kind: 'notice'; code: string }
  | { kind: 'reject'; cut: boolean; reason?: string }
  | { kind: 'error'; code: string; re?: string };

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
    /** Controle de frequência: intenções enviadas na hora, adiadas, substituídas na fila, rate_limited recebidos. */
    moveImmediate: 0, moveDeferred: 0, moveCoalesced: 0, rateLimited: 0,
    /** Maior idade da fila ao sair (ms): desde a PRIMEIRA intenção que esperou, mesmo já substituída. */
    moveMaxQueueAge: 0,
    /** Latência efetiva da intenção que saiu (ms): do input MAIS RECENTE até ser aplicado na predição (= na tela). */
    moveMaxLatency: 0, stopMaxLatency: 0,
    moveLatencyHist: new Array<number>(LATENCY_BINS).fill(0),
  };
  private tokens = MOVE_BURST;
  private tokensAt = 0;
  private holdUntil = -Infinity;
  private limitedStreak = 0;
  /** O parar antecipado (durante a espera) já foi usado desde o último movimento aceito? */
  private earlyStopUsed = false;
  /** Intenção à espera de ficha (no máximo uma; a mais recente substitui). */
  private queued: Intent | null = null;
  /** Último destino de clique enviado (para reenviar o estado atual após rate_limited). */
  private lastTile: Vec2 | null = null;
  /** `welcome` desta conexão já chegou? Antes dele, nenhum movimento sai (a predição é da conexão anterior). */
  private ready = false;
  /** Teclado que o jogador está segurando (mesmo desconectado), para retomar após o `welcome`. */
  private heldKey = KEY_NONE;
  /** Observadores (UI, métricas). */
  onEvent: (e: SessionEvent) => void = () => {};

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

  /** Teclado: código 0..8 (KEY_NONE = parado). Envia só se mudou; acima da frequência, espera. */
  key(d: number): void {
    this.heldKey = d;
    const s = this.self;
    if (!s || !this.connected || !this.ready) return;
    const now = this.opt.now();
    const q = this.queued;
    // estado efetivo = o que está na fila (se houver), senão o que a predição já aplicou
    const kind = q ? (q.kind === 'key' ? 'key' : 'path') : s.predictor.m.kind;
    const cur = q ? (q.kind === 'key' ? q.d : KEY_NONE) : s.predictor.d;
    // soltar as teclas só importa se o teclado estava movendo (não interrompe um clique)
    if (d === KEY_NONE ? kind !== 'key' : kind === 'key' && cur === d) return;
    this.want({ kind: 'key', d, at: now, latest: now }, now);
  }

  click(tile: Vec2): boolean {
    const s = this.self;
    if (!s || !this.connected || !this.ready) return false;
    const now = this.opt.now();
    if (!this.queued && this.take(now, 'change')) {
      const m = s.predictor.click(tile, now);
      if (!m) { this.tokens += 1; return false; }
      this.lastTile = tile;
      this.stats.moveImmediate++;
      this.noteIntentLatency(0, false);
      this.out(m);
      return true;
    }
    // adiado: confere já se há caminho (a resposta da UI é imediata)
    if (!planPath(this.opt.map, qvFree(this.opt.map, s.predictor.eval(now).p), tile)) return false;
    this.want({ kind: 'to', tile, at: now, latest: now }, now);
    return true;
  }

  /** Nova intenção: sai agora se houver ficha (e nada na fila); senão ocupa o espaço da fila. */
  private want(i: Intent, now: number): void {
    const s = this.self!;
    if (this.queued) {
      // a mais recente vence; se ela só restaura o que a predição já faz, a fila esvazia
      const same = i.kind === 'key' && (i.d === KEY_NONE ? s.predictor.m.kind !== 'key' : s.predictor.m.kind === 'key' && s.predictor.d === i.d);
      this.stats.moveCoalesced++;
      this.queued = same ? null : { ...i, at: this.queued.at, latest: now }; // input do jogador: sys some
      return this.flush(now);
    }
    if (this.take(now, this.level(i, now))) {
      this.stats.moveImmediate++;
      this.apply(i, now);
      return;
    }
    this.stats.moveDeferred++;
    this.queued = i;
  }

  /** Parar e reancorar não esperam pela folga das mudanças (usam a ficha reservada). */
  private level(i: Intent, now: number): Level {
    if (i.kind === 'key' && i.d === KEY_NONE) return 'stop';
    return this.self?.predictor.anchorReady(now) ? 'anchor' : 'change';
  }

  private apply(i: Intent, now: number): void {
    const s = this.self!;
    if (!i.sys) this.noteIntentLatency(now - i.latest, i.kind === 'key' && i.d === KEY_NONE);
    if (i.kind === 'key') { this.out(s.predictor.key(i.d, now)); return; }
    const m = s.predictor.click(i.tile, now);
    if (m) { this.lastTile = i.tile; this.out(m); }
    else this.tokens += 1; // sem caminho a partir de onde está agora: devolve a ficha
  }

  private flush(now: number): void {
    const q = this.queued;
    if (!q || !this.take(now, this.level(q, now))) return;
    this.queued = null;
    this.stats.moveMaxQueueAge = Math.max(this.stats.moveMaxQueueAge, now - q.at);
    this.apply(q, now);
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
   * 333 ms (3/s), contados da chegada que recusou, que é anterior ao aviso. Assim soltar as teclas
   * nunca espera o backoff inteiro (até 10 s) e o servidor não é excedido; um parar aceito não se
   * repete (a predição fica parada e `key(KEY_NONE)` vira no-op). O parar antecipado vale UMA vez
   * até o próximo movimento aceito: se até ele for recusado (servidor mais restrito que o contrato),
   * o seguinte espera o backoff exponencial — sem ciclo, qualquer que seja o servidor.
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

  /** Intenções na fila de frequência (0 ou 1). */
  get queuedIntent(): Intent | null { return this.queued; }

  /** Chamar a cada quadro: relógio, reancoragem e sincronização periódica. */
  tick(): void {
    const now = this.opt.now();
    this.clock.tick();
    this.slewDelay(now);
    if (!this.connected) return;
    if (this.self && this.ready) {
      this.flush(now);
      // reancoragem: só sem intenção na fila (a que sair já é a âncora) e com ficha
      if (!this.queued && this.self.predictor.anchorReady(now) && this.take(now, 'anchor')) {
        const a = this.self.predictor.anchorDue(now);
        if (a) this.out(a);
      }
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
      case 'join': case 'leave': case 'move': {
        if (m.t === 'move') this.noteDownLatency(m.m.ts ?? m.m.t0, now);
        const act = this.seq.accept(m);
        if (act.kind === 'gap') return this.requestResync(now);
        if (act.kind !== 'apply') return;
        if (m.t === 'join') return this.upsert(m.avatar, now, true);
        if (m.t === 'leave') { this.peers.delete(m.id); this.onEvent({ kind: 'leave', id: m.id }); return; }
        if (this.self && m.id === this.self.id) {
          this.limitedStreak = 0;
          this.earlyStopUsed = false;
          this.self.dir = m.dir;
          this.self.predictor.onSelfMove(m.m, now);
          return;
        }
        const peer = this.peers.get(m.id);
        if (peer) peer.remote.set(motionFromWire(m.m, 0, true), m.dir, this.renderT());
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
        this.onEvent({ kind: 'error', code: m.code, re: m.re });
        return;
      case 'notice': this.onEvent({ kind: 'notice', code: m.code }); return;
      case 'ack': return;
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
    if (!s || this.queued) return;
    if (s.predictor.m.kind === 'path' && this.lastTile) this.queued = { kind: 'to', tile: this.lastTile, at: now, latest: now, sys: true };
    else this.queued = { kind: 'key', d: s.predictor.d, at: now, latest: now, sys: true };
  }

  private onWelcome(m: Extract<ServerMsg, { t: 'welcome' }>, now: number): void {
    this.stats.welcomes++;
    // conexão nova: o bucket do servidor recomeça cheio; a fila antiga não vale (a entrada
    // reemite o teclado quando muda; o estado agora é o do servidor)
    this.queued = null;
    this.tokens = MOVE_BURST;
    this.tokensAt = now;
    this.holdUntil = -Infinity;
    this.limitedStreak = 0;
    this.earlyStopUsed = false;
    this.everWelcomed = true;
    this.clock.seed(m.now);
    this.seq.base(m.ep, m.rs);
    this.peers.clear();
    const me = m.avatars.find((a) => a.id === m.you);
    if (me) {
      const pred = this.self?.id === m.you ? this.self.predictor : new SelfPredictor(this.opt.map, motionFromWire(me.m).p, now);
      pred.reset(me.m, this.clock.offset, now);
      this.self = { id: me.id, name: me.name, dir: me.dir, predictor: pred };
    }
    for (const a of m.avatars) if (a.id !== m.you) this.upsert(a, now, false);
    this.ready = true;
    this.onEvent({ kind: 'welcome', you: m.you, ep: m.ep, resumedQ: m.lastQ });
    // ainda segurando uma tecla desde antes da queda: retoma a partir da posição do servidor
    if (this.heldKey !== KEY_NONE) this.key(this.heldKey);
  }

  /** Snapshot: estado inteiro. Remove quem sumiu, acrescenta quem chegou — sem duplicatas. */
  private applySnapshot(avatars: AvatarWire[], now: number): void {
    const ids = new Set(avatars.map((a) => a.id));
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.peers.delete(id);
    for (const a of avatars) {
      if (this.self && a.id === this.self.id) {
        // só adota se não há ação local em voo (senão o próximo eco corrige)
        if (this.self.predictor.pendingCount === 0) this.self.predictor.reset(a.m, this.clock.offset, now);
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
      peer.look = a.look;
      return;
    }
    this.peers.set(a.id, { id: a.id, name: a.name, look: a.look, remote: new RemoteAvatar(this.opt.map, m, a.dir) });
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

/** 96 bits aleatórios em base64url (16 caracteres) para `cs`. */
export function newClientSession(random: (n: number) => Uint8Array): string {
  const b = random(12);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
