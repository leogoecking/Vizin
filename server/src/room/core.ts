// Regras de uma sala (P1.0). Puro: não conhece o runtime da Cloudflare. O RoomDO
// adapta WebSockets hibernáveis a `Conn` e o relógio/armazenamento a `Host`; os
// testes usam implementações em memória. Nada aqui agenda timers.
//
// Estado que precisa sobreviver entre eventos vive no anexo de cada conexão
// (Attachment): a sala inteira é reconstruída a partir dele quando o objeto acorda.

import type { Vec2 } from '../../../src/core/iso';
import { directionFromVector, type Direction } from '../../../src/core/direction';
import {
  creditAt, CREDIT_MAX, evaluate, judgeAnchor, keyVector, KEY_NONE, newCredit, pathLength, planPath, settleAt, type AnchorVerdict, type Credit, type Motion,
} from '../../../src/core/motion';
import { AVATAR_SPEED } from '../../../src/core/world';
import { tileCenter } from '../../../src/core/iso';
import type { RoomScene } from '../../../src/world/room';
import {
  CLOSE, encode, MAX_REPLAY_MS, motionFromWire, motionToWire, parseClient, PROTO_MAX, PROTO_MIN, TS_WINDOW_MS,
  type AvatarWire, type ClientMsg, type MotionWire, type SeatWire, type ServerMsg,
} from '../../../src/net/protocol';
import { Bucket, take, type BucketState } from './limits';
import { CHAT_LIMITS, CHAT_SLOW, cleanChatText } from '../../../src/net/chat-text';
import { normalizeNick } from '../../../src/account/nickname';

export interface Identity { id: string; name: string; net?: string }

/** Tudo o que a sala sabe de uma conexão. Serializável (structured clone), < 16 KB. */
export interface Attachment {
  id: string;
  name: string;
  requiresNet?: boolean;
  connectedAt: number;
  hello: boolean;
  /** Conexão substituída por outra da mesma identidade: o close dela não gera leave. */
  replaced?: boolean;
  releaseName?: boolean;
  look?: unknown;
  dir?: Direction;
  m?: MotionWire;
  /**
   * P1.5a: assento ocupado (t0 ≤ agora) ou reservado (t0 > agora: o caminho até o acesso ainda está
   * em curso). O movimento (`m`) nunca entra no assento: fica no tile de acesso, que é andável.
   * Vive no anexo — sobrevive à hibernação; a ocupação da sala é derivada dos anexos vivos.
   */
  seat?: SeatWire;
  credit?: Credit;
  cs?: string;
  lastQ?: number;
  /**
   * P1.3a: chat recente do próprio usuário ([instante, texto]), para o contexto de denúncias
   * (ADR-0007). Limitado por CHAT_KEEP (quantidade e tamanho) para o anexo ficar < 16 KB.
   */
  chat?: ChatLine[];
  /** P1.3a: instante da última mensagem aceita (modo lento). */
  chatAt?: number;
  /**
   * P1.3a: `q` das mensagens de chat ACEITAS nesta `cs` (as mais novas, até CHAT_QS) e a partir de
   * qual `q` a lista é completa (`chatQf`). `lastQ` sozinho não prova entrega: uma recusa seguida de
   * outra operação com `q` maior também o avança.
   */
  chatQs?: number[];
  chatQf?: number;
  lastMsgAt: number;
  buckets: Record<string, BucketState>;
  /** Recusas de movimento na janela atual (suspeita). */
  rejects: { n: number; since: number };
  /** Contadores para medição. */
  stats: { in: number; cuts: number; rejects: number };
}

export interface Conn {
  readonly att: Attachment;
  setAtt(a: Attachment): void;
  send(text: string): void;
  close(code: number, reason: string): void;
  /** Último heartbeat respondido pela auto-resposta (ms), se houver. */
  lastPing(): number | null;
  network?(): string | null;
}

/** Onde e com que crédito o avatar estava ao sair (retomada em até RESUME_MS). */
export interface ResumePoint { p: Vec2; at: number; credit: Credit }
/** Linha de chat guardada: [instante do servidor, texto já limpo]. */
export type ChatLine = [number, string];
/** Chat de uma conexão encerrada, gravado na mesma linha do marco (sem gravação extra). */
export interface ChatRecord { name: string; lines: ChatLine[] }
/** Mensagem do contexto de denúncia (P1.4 vai consumir; nenhuma rota a expõe nesta fase). */
export interface ChatContextLine { user: string; name: string; ts: number; text: string }
/**
 * P1.3a: estado de abuso e de entrega do chat que sobrevive à conexão (gravado na mesma linha do
 * marco): fichas e última aceita (por identidade: reconectar não recarrega) e as `q` aceitas (por `cs`).
 */
export interface ChatGuard { b?: { chat?: BucketState; chatMin?: BucketState }; at?: number; qs?: number[]; qf?: number }
/** Linha gravada de uma conexão encerrada desta identidade (uma por `cs`). */
export interface MarkRow { cs: string; lastQ: number; at: number; back: ResumePoint | null; chat: ChatRecord | null; guard: ChatGuard | null }

export interface Host {
  now(): number;
  conns(): Conn[];
  random(): number;
  claimName?(name: string, user: string, now: number): boolean;
  ownsName?(name: string, user: string, now: number): boolean;
  holdName?(name: string, user: string, until: number): void;
  nicknameBlocked?(net: string, now: number): boolean;
  nicknameCollision?(net: string, now: number): void;
  /**
   * Marco da conexão encerrada: idempotência (lastQ), ponto de retomada (P1.1: sobrevive à
   * hibernação) e, na P1.3a, o chat recente e o `ChatGuard`. Uma linha por (user, cs). Com `chat`,
   * as outras linhas desta identidade perdem o chat (já foi absorvido por esta conexão no `hello`):
   * no máximo uma linha com chat por identidade, sem duplicar nem crescer sem limite.
   */
  saveMark(user: string, cs: string, lastQ: number, at: number, back: ResumePoint | null, chat?: ChatRecord | null, guard?: ChatGuard | null): void;
  /** P1.3a: chat das conexões encerradas desde `since` (retenção de CHAT_RETENTION_MS no armazenamento). */
  loadChat?(since: number): Array<{ user: string } & ChatRecord>;
  /** Todas as linhas guardadas desta identidade (poucas: marcos de 5 min + no máximo uma com chat). */
  loadMarks(user: string): MarkRow[];
  /** Uso único: apaga os pontos de retomada guardados desta identidade (qualquer `cs`). */
  clearBacks(user: string): void;
  sanitizeLook(raw: unknown): unknown;
  defaultLook(): unknown;
  log?(event: string, data: Record<string, unknown>): void;
}

export interface RoomOptions {
  roomId: string;
  roomVersion: number;
  contentHash: string;
  capacity: number;
  /** Aceita a mensagem sintética `probe` (contrato de idempotência). Só fora de produção. */
  probes: boolean;
  /** P1.3a: filtro de termos graves (true = recusar); null/ausente = sem filtro (lista não aprovada). */
  chatFilter?: ((text: string) => boolean) | null;
}

/** Limites por conexão (orçamento §5). Taxas em mensagens/s. */
export const LIMITS: Record<string, Bucket> = {
  total: { rate: 8, burst: 16 },
  move: { rate: 3, burst: 6 },
  time: { rate: 0.5, burst: 4 },
  resync: { rate: 0.2, burst: 1 },
  probe: { rate: 5, burst: 10 },
  /**
   * P1.1: aparência. O cliente oficial agrupa (a mais nova vence) a 0,2/s com rajada 4; o servidor
   * tolera um pouco mais (0,25/s, rajada 5) para nunca recusar o oficial por variação de latência.
   * Teto válido por conexão: 15/min, dentro do `total` (8/s, inalterado).
   */
  look: { rate: 0.25, burst: 5 },
  /** P1.3a (orçamento §5): chat a 1 a cada 1,5 s com rajada 3 e, sustentado, 20/min (folga de 10). */
  chat: { rate: CHAT_LIMITS.rate, burst: CHAT_LIMITS.burst },
  chatMin: { rate: CHAT_LIMITS.minRate, burst: CHAT_LIMITS.minBurst },
  /** P1.5a (orçamento §5, "interação com móvel"): `sit` e `stand` a 2/s, rajada 4, dentro do `total`. */
  interact: { rate: 2, burst: 4 },
};
/** P1.5a: alcance do tile de acesso para sentar (tiles, do centro do acesso), igual a `actionAt`. */
export const SEAT_REACH = 0.6;
/**
 * P1.5a: admissão antecipada. Com o caminho em curso até o acesso do assento, o pedido é aceito se
 * a chegada (pelo relógio do servidor) estiver a no máximo isto: o cliente prediz a caminhada na
 * hora e pede ao chegar, mas o servidor recebe o clique e o pedido com até ~RTT/2 + a espera da
 * ficha de movimento de atraso. O assento fica reservado (exclusivo) até a chegada e a reserva cai
 * com qualquer movimento válido antes dela.
 */
export const SEAT_ARRIVE_MS = 750;
/** Modo lento automático (segurança §9): > 30 mensagens/min na sala → 1 a cada 10 s por pessoa. */
export const SLOW = CHAT_SLOW;
/** Chat próprio guardado no anexo: até 20 linhas e 2.400 unidades de texto (< 5 KB). */
export const CHAT_KEEP = { lines: 20, units: 2400 } as const;
/** Retenção do chat das conexões encerradas no SQLite da sala (ADR-0007; prazo 👤 S7). */
export const CHAT_RETENTION_MS = 72 * 3600_000;
/** Janela padrão do contexto de denúncia. */
export const CHAT_CONTEXT_MS = 15 * 60_000;
export const DEAD_AFTER_MS = 75_000;
export const RESUME_MS = 60_000;
export const MARK_RETENTION_MS = 5 * 60_000;
export const REJECTS_KICK = 30;
/** `q` de chat aceitas lembradas por conexão/página (confirmação de entrega após reconexão). */
export const CHAT_QS = 16;

const randomEp = (r: () => number) => Math.floor(r() * 2 ** 32).toString(16).padStart(8, '0');

export class RoomCore {
  /** Época: muda a cada construção (primeira vez, após hibernar, após despejo). */
  readonly ep: string;
  private rs = 0;
  private announced = false;
  /** Última posição (e crédito) de quem saiu, para retomada (memória: perde-se ao hibernar). */
  private readonly lastPos = new Map<string, ResumePoint>();
  /** Medição: mensagens enviadas por esta instância em memória. */
  readonly counters = { in: 0, out: 0, bytesOut: 0, wakes: 1, chat: 0 };
  /** P1.3a: contador dos ids de chat desta época (o id leva a época: único entre acordadas). */
  private chatN = 0;
  /** P1.3a: instantes das mensagens aceitas no último minuto (memória: zera ao hibernar, sala ociosa). */
  private chatTimes: number[] = [];
  /** P1.3a: modo lento ativo até (relógio do servidor). Sem timer: conferido a cada mensagem. */
  slowUntil = 0;

  constructor(private readonly host: Host, private readonly scene: RoomScene, private readonly opt: RoomOptions) {
    this.ep = randomEp(host.random);
  }

  // ---------- consultas ----------

  private live(): Conn[] {
    return this.host.conns().filter((c) => c.att.hello && !c.att.replaced);
  }

  private wire(a: Attachment): AvatarWire {
    return { id: a.id, name: a.name, look: a.look, dir: a.dir ?? 'SE', m: a.m!, ...(a.seat ? { seat: a.seat } : {}) };
  }

  /** Quem ocupa (ou reservou) o assento, entre as conexões vivas — derivado dos anexos, sem índice. */
  occupant(seat: string): string | null {
    return this.live().find((c) => c.att.seat?.id === seat)?.att.id ?? null;
  }

  snapshotAvatars(): AvatarWire[] {
    return this.live().map((c) => this.wire(c.att));
  }

  private motion(a: Attachment): Motion {
    return motionFromWire(a.m!);
  }

  // ---------- envio ----------

  private sendTo(c: Conn, m: ServerMsg): void {
    const text = encode(m);
    this.counters.out++;
    this.counters.bytesOut += text.length;
    try { c.send(text); } catch { /* conexão fechando: o close chega depois */ }
  }

  /** Evento de estado: anuncia a época (snapshot rs 0) antes do primeiro, e numera. */
  private broadcastState(build: (ep: string, rs: number) => ServerMsg): void {
    const conns = this.live();
    if (!this.announced) {
      this.announced = true;
      const snap: ServerMsg = { t: 'snapshot', ep: this.ep, rs: this.rs, avatars: this.snapshotAvatars() };
      for (const c of conns) this.sendTo(c, snap);
    }
    this.rs++;
    const msg = build(this.ep, this.rs);
    const text = encode(msg);
    for (const c of conns) {
      this.counters.out++;
      this.counters.bytesOut += text.length;
      try { c.send(text); } catch { /* idem */ }
    }
  }

  // ---------- ciclo de vida ----------

  /** Nova conexão aceita (identidade verificada pelo Worker). */
  attach(id: Identity, now = this.host.now()): Attachment {
    return {
      id: id.id, name: id.name, ...(id.net ? { requiresNet: true } : {}), connectedAt: now, hello: false, lastMsgAt: now,
      buckets: {}, rejects: { n: 0, since: now }, stats: { in: 0, cuts: 0, rejects: 0 },
    };
  }

  onMessage(c: Conn, text: string): void {
    const now = this.host.now();
    this.counters.in++;
    this.reapDead(now, c);
    const a = { ...c.att, stats: { ...c.att.stats, in: c.att.stats.in + 1 }, lastMsgAt: now };
    const parsed = parseClient(text);
    const re = parsed.ok ? parsed.msg.t : undefined;
    if (!take(a.buckets, 'total', LIMITS.total, now)) return this.limited(c, a, re ?? 'total');
    if (!parsed.ok) {
      c.setAtt(a);
      this.sendTo(c, { t: 'error', code: parsed.error });
      return this.suspicion(c, a, now, 3);
    }
    const msg = parsed.msg;
    if (!a.hello && msg.t !== 'hello') {
      c.setAtt(a);
      this.sendTo(c, { t: 'error', code: 'hello_required' });
      c.close(CLOSE.bad_request, 'hello_required');
      return;
    }
    switch (msg.t) {
      case 'hello': return this.onHello(c, a, msg, now);
      case 'time':
        if (!take(a.buckets, 'time', LIMITS.time, now)) return this.limited(c, a, msg.t);
        c.setAtt(a);
        return this.sendTo(c, { t: 'time', c: msg.c, s: now });
      case 'resync':
        if (!take(a.buckets, 'resync', LIMITS.resync, now)) return this.limited(c, a, msg.t);
        c.setAtt(a);
        return this.sendTo(c, { t: 'snapshot', ep: this.ep, rs: this.rs, avatars: this.snapshotAvatars() });
      case 'move.to':
      case 'move.key':
        // uma mensagem = uma ficha, quantas entradas trouxer (o agrupamento não amplia a frequência)
        if (!take(a.buckets, 'move', LIMITS.move, now)) return this.limited(c, a, msg.t);
        return this.onMove(c, a, msg, now);
      case 'look':
        if (!take(a.buckets, 'look', LIMITS.look, now)) return this.limited(c, a, msg.t);
        return this.onLook(c, a, msg.look, msg.q);
      case 'chat': return this.onChat(c, a, msg, now);
      case 'sit':
      case 'stand':
        if (!take(a.buckets, 'interact', LIMITS.interact, now)) return this.limited(c, a, msg.t);
        return msg.t === 'sit' ? this.onSit(c, a, msg, now) : this.onStand(c, a, msg.q, now);
      case 'probe':
        if (!this.opt.probes) { c.setAtt(a); return this.sendTo(c, { t: 'error', code: 'unknown_type' }); }
        if (!take(a.buckets, 'probe', LIMITS.probe, now)) return this.limited(c, a, msg.t);
        return this.onProbe(c, a, msg.q);
    }
  }

  private onHello(c: Conn, a: Attachment, msg: Extract<ClientMsg, { t: 'hello' }>, now: number): void {
    if (a.hello) { c.setAtt(a); this.sendTo(c, { t: 'error', code: 'hello_repeated' }); return; }
    if (msg.proto < PROTO_MIN || msg.proto > PROTO_MAX) {
      c.setAtt(a);
      this.sendTo(c, { t: 'notice', code: 'proto_unsupported' });
      c.close(CLOSE.proto_unsupported, 'proto_unsupported');
      return;
    }
    if (msg.catalog !== this.opt.contentHash) {
      c.setAtt(a);
      this.sendTo(c, { t: 'notice', code: 'content_mismatch' });
      c.close(CLOSE.proto_unsupported, 'content_mismatch');
      return;
    }
    // conexão anterior da mesma identidade: substitui (4002), herda posição e marco
    let inherited: Attachment | null = null;
    for (const o of this.host.conns()) {
      if (o === c || o.att.id !== a.id || o.att.replaced) continue;
      if (o.att.hello) inherited = o.att;
      o.setAtt({ ...o.att, replaced: true });
      try { o.close(CLOSE.replaced, 'replaced'); } catch { /* já fechada */ }
    }
    if (!inherited && this.live().length >= this.opt.capacity) {
      c.setAtt(a);
      this.sendTo(c, { t: 'notice', code: 'room_full' });
      c.close(CLOSE.room_full, 'room_full');
      return;
    }
    const net = c.network?.() ?? null;
    if (a.requiresNet && !net) {
      c.setAtt(a);
      c.close(CLOSE.unauthorized, 'network_unavailable');
      return;
    }
    const nickname = normalizeNick(a.name);
    if (net && this.host.nicknameBlocked?.(net, now) && !inherited && !this.host.ownsName?.(nickname, a.id, now)) {
      c.setAtt(a);
      c.close(CLOSE.rate_limited, 'nickname_rate_limited');
      return;
    }
    const occupied = this.live().some((other) => other !== c && other.att.id !== a.id && normalizeNick(other.att.name) === nickname);
    if (occupied || (this.host.claimName && !this.host.claimName(nickname, a.id, now))) {
      if (net) this.host.nicknameCollision?.(net, now);
      c.setAtt(a);
      this.sendTo(c, { t: 'notice', code: 'nickname_taken' });
      c.close(CLOSE.nickname_taken, 'nickname_taken');
      return;
    }
    // marco de idempotência: anexo antigo (mesma cs) ou SQLite (até 5 min após o close)
    const rows = this.host.loadMarks(a.id);
    let lastQ: number | null = null;
    let mark: MarkRow | null = null;
    let qs: number[] = [];
    let qf = 1;
    if (inherited && inherited.cs === msg.cs) {
      lastQ = inherited.lastQ ?? 0;
      qs = inherited.chatQs ?? [];
      qf = inherited.chatQf ?? lastQ + 1; // anexo anterior à P1.3a rev.: nada provado até lastQ
    } else {
      mark = rows.find((r) => r.cs === msg.cs && r.at >= now - MARK_RETENTION_MS) ?? null;
      lastQ = mark ? mark.lastQ : null;
      if (mark) { qs = mark.guard?.qs ?? []; qf = mark.guard?.qf ?? mark.lastQ + 1; }
    }
    // abuso (P1.3a): fichas de chat e a última aceita seguem a IDENTIDADE, não a conexão — da conexão
    // substituída ou da linha gravada mais recente (qualquer página). Reconectar não recarrega nada.
    const latest = rows.reduce<MarkRow | null>((x, r) => (!x || r.at > x.at ? r : x), null);
    const guard: ChatGuard | null = inherited
      ? { b: { chat: inherited.buckets.chat, chatMin: inherited.buckets.chatMin }, at: inherited.chatAt }
      : latest?.guard ?? null;
    const buckets = { ...a.buckets };
    if (guard?.b?.chat) buckets.chat = { ...guard.b.chat };
    if (guard?.b?.chatMin) buckets.chatMin = { ...guard.b.chatMin };
    // contexto de denúncia (ADR-0007): esta conexão absorve o chat guardado da identidade (anexo
    // substituído + linhas gravadas), sem repetir e limitado por CHAT_KEEP; ao fechar, grava tudo
    // na sua linha e limpa o das outras.
    const chat = mergeChat([...(inherited?.chat ?? []), ...rows.flatMap((r) => r.chat?.lines ?? [])], now);

    // posição: herdada > retomada (memória, 60 s) > spawn
    // crédito: herdado junto com a posição (reconectar nunca recarrega a folga de correção; a
    // reposição continua contando do instante do anexo antigo); crédito novo só no spawn
    let m: Motion;
    let dir: Direction;
    let credit: Credit;
    if (inherited?.m) {
      const ev = evaluate(this.scene.map, motionFromWire(inherited.m), now);
      const p = settleAt(this.scene.map, ev.p);
      m = { kind: 'idle', p, t0: now };
      dir = inherited.dir ?? 'SE';
      credit = this.chargeQuantization(inherited.credit ?? newCredit(inherited.connectedAt), ev.p, p, now);
    } else {
      // memória do objeto; se ele hibernou/foi despejado durante a queda, o marco da mesma página (cs)
      const cand = msg.resume ? (this.lastPos.get(a.id) ?? mark?.back ?? null) : null;
      const back = cand && this.validBack(cand, now) ? cand : null;
      if (back) {
        m = { kind: 'idle', p: back.p, t0: now };
        credit = back.credit;
      } else {
        credit = newCredit(now);
        const s = this.scene.spawn();
        m = { kind: 'idle', p: { x: s.tile[0] + 0.5, y: s.tile[1] + 0.5 }, t0: now };
      }
      dir = (this.scene.spawn().facing as Direction) ?? 'SE';
    }
    // ponto de retomada é de uso único: qualquer entrada admitida invalida os guardados (memória e
    // SQLite, todas as páginas). Sem isso, um ponto antigo voltaria depois de a pessoa ter andado
    // para longe (outra página, hibernação, deploy sem *hook*) — um teleporte fora do orçamento.
    this.lastPos.delete(a.id);
    this.host.clearBacks(a.id);
    const look = msg.look !== undefined ? this.host.sanitizeLook(msg.look) : (inherited?.look ?? this.host.defaultLook());
    const next: Attachment = {
      ...a, hello: true, look, dir, m: motionToWire(m), credit, cs: msg.cs, lastQ: lastQ ?? 0,
      buckets, chatQs: qs, chatQf: qf,
      ...(guard?.at !== undefined ? { chatAt: guard.at } : {}), ...(chat.length ? { chat } : {}),
    };
    c.setAtt(next);
    this.sendTo(c, {
      t: 'welcome', you: a.id, ep: this.ep, rs: this.rs, now, lastQ,
      // P1.3a: com marco, quais `q` de chat foram aceitas (e desde qual `q` a lista é completa)
      ...(lastQ !== null ? { chat: { qs, from: qf } } : {}),
      room: { id: this.opt.roomId, version: this.opt.roomVersion }, avatars: this.snapshotAvatars(), cap: this.opt.capacity,
    });
    this.broadcastState((ep, rs) => ({ t: 'join', ep, rs, avatar: this.wire(next) }));
  }

  /**
   * Valida a posição declarada `p` contra a avaliada (ADR-0004 rev. 1.2): só a correção consome
   * crédito. Sem `p`, parte da posição avaliada (o arredondamento para o fio também é cobrado).
   */
  private anchor(a: Attachment, now: number, p?: [number, number] | null): { start: Vec2; credit: Credit; verdict: AnchorVerdict | null; next: Pick<Attachment, 'stats' | 'rejects'> } {
    const ev = evaluate(this.scene.map, this.motion(a), now);
    const credit0 = a.credit ?? newCredit(now);
    const stats = { ...a.stats };
    let rejects = a.rejects;
    if (!p) {
      const start = settleAt(this.scene.map, ev.p);
      return { start, credit: this.chargeQuantization(credit0, ev.p, start, now), verdict: null, next: { stats, rejects } };
    }
    const verdict = judgeAnchor(this.scene.map, ev.p, { x: p[0], y: p[1] }, credit0, now);
    let start: Vec2;
    let credit = verdict.credit;
    if (verdict.kind === 'reject') {
      start = settleAt(this.scene.map, ev.p);
      credit = this.chargeQuantization(credit, ev.p, start, now);
      stats.rejects++;
      rejects = now - a.rejects.since > 60_000 ? { n: 1, since: now } : { n: a.rejects.n + 1, since: a.rejects.since };
    } else {
      start = verdict.p;
      if (verdict.kind === 'cut') stats.cuts++;
    }
    return { start, credit, verdict, next: { stats, rejects } };
  }

  /** Aplica o novo movimento: avisa o autor se houve corte/recusa e difunde o estado. */
  private commit(c: Conn, prev: Attachment, next: Attachment, v: AnchorVerdict | null, claimed: number | undefined, ago: number, now: number, inter: MotionWire[] = []): void {
    const m = next.m!;
    const ts = this.renderOrigin(prev, m.t0, claimed === undefined ? undefined : claimed - ago, now);
    next = { ...next, m: { ...m, ts, ...(ago > 0 ? { a: ago } : {}) } };
    // trechos intermediários: a mesma origem de desenho relativa que o final, monotônica
    let last = prev.m?.ts ?? prev.m?.t0 ?? 0;
    const h = inter.map((w) => { last = Math.min(ts, Math.max(last, w.t0 - (m.t0 - ts))); return { ...w, ts: last }; });
    c.setAtt(next);
    if (v && v.kind !== 'accept') {
      this.sendTo(c, { t: 'move.reject', m: next.m!, dir: next.dir ?? 'SE', cut: v.kind === 'cut', ...(v.kind === 'reject' ? { reason: v.reason } : {}) });
    }
    this.broadcastState((ep, rs) => ({ t: 'move', ep, rs, id: next.id, dir: next.dir ?? 'SE', m: next.m!, ...(h.length ? { h } : {}) }));
    if (next.rejects.n > REJECTS_KICK) {
      this.host.log?.('kick_rejects', { user: next.id });
      this.drop(c, CLOSE.rate_limited, 'too_many_rejects');
    }
  }

  /**
   * Teclado ou clique, com as entradas agrupadas (v2). Cada entrada é aplicada no SEU instante
   * (chegada − ms declarados), em ordem, como se tivesse chegado sozinha: a âncora é julgada contra
   * a posição avaliada naquele instante e só a correção consome crédito; o movimento começa ali.
   * Os instantes são limitados a [chegada − MAX_REPLAY_MS, chegada], nunca antes do movimento
   * vigente nem do último julgamento de crédito, e não decrescem: a reaplicação só reescreve o
   * trecho ainda não confirmado, nunca passa da velocidade (cada trecho anda a AVATAR_SPEED com
   * colisão) e uma mensagem continua custando uma ficha. O estado final é difundido com os trechos
   * intermediários (`h`), numa só mensagem: o observador reproduz os que ainda não começou a desenhar.
   */
  private onMove(c: Conn, a: Attachment, msg: Extract<ClientMsg, { t: 'move.key' | 'move.to' }>, now: number): void {
    type Step = { ago: number; p: [number, number] | null; d?: number; to?: [number, number] };
    const steps: Step[] = (msg.h ?? []).map((e) => (e.length === 4 ? { ago: e[0], p: [e[1], e[2]], d: e[3] } : { ago: e[0], p: [e[1], e[2]], to: [e[3], e[4]] }));
    const mainAgo = msg.a ?? 0;
    steps.push(msg.t === 'move.key' ? { ago: mainAgo, p: msg.p, d: msg.d } : { ago: mainAgo, p: msg.p ?? null, to: msg.to });
    let lower = Math.max(now - MAX_REPLAY_MS, this.motion(a).t0, a.credit?.at ?? -Infinity);
    let cur = a;
    /** Alguma entrada do lote desloca o avatar (teclado com direção ou clique com caminho)? */
    let departs = false;
    let worst: AnchorVerdict | null = null;
    let t = now;
    const inter: MotionWire[] = [];
    for (const st of steps) {
      if (cur !== a) inter.push(cur.m!);
      t = Math.min(now, Math.max(lower, now - st.ago));
      lower = t;
      const r = this.anchor(cur, t, st.p);
      if (r.verdict && r.verdict.kind !== 'accept' && worst?.kind !== 'reject') worst = r.verdict;
      let m: Motion;
      let dir: Direction;
      if (st.d !== undefined) {
        m = st.d === KEY_NONE ? { kind: 'idle', p: r.start, t0: t } : { kind: 'key', p: r.start, t0: t, d: st.d };
        if (st.d !== KEY_NONE) departs = true;
        const heading = st.d === KEY_NONE ? { x: 0, y: 0 } : keyVector(st.d);
        dir = directionFromVector(heading.x, heading.y, cur.dir ?? 'SE');
      } else {
        const path = planPath(this.scene.map, r.start, { x: st.to![0], y: st.to![1] });
        if (!path) {
          if (steps.length === 1) {
            c.setAtt({ ...a, ...r.next, credit: r.credit });
            this.sendTo(c, { t: 'error', code: 'no_path', re: 'move.to' });
            return;
          }
          // entrada agrupada sem caminho (não deveria: o cliente só registra cliques com caminho)
          m = { kind: 'idle', p: r.start, t0: t };
          dir = cur.dir ?? 'SE';
        } else {
          m = { kind: 'path', p: r.start, t0: t, path };
          if (pathLength(r.start, path) > 1e-6) departs = true;
          const first = path[0];
          dir = directionFromVector(first.x + 0.5 - r.start.x, first.y + 0.5 - r.start.y, cur.dir ?? 'SE');
        }
      }
      cur = { ...cur, ...r.next, credit: r.credit, m: motionToWire(m), dir };
    }
    if (a.seat) {
      // P1.5a: sentado (ou com reserva), só um movimento VÁLIDO que desloca levanta. Parar, ou um
      // clique no próprio tile de acesso, não muda nada: nem estado, nem difusão (a ficha já foi).
      // Resposta ao autor (como toda mensagem de movimento): o cliente desenfileira a predição.
      if (!departs) { c.setAtt({ ...a }); this.sendTo(c, { t: 'error', code: 'seated', re: msg.t }); return; }
      // levantar implícito: o `move` difundido tira do assento a partir do início do movimento
      delete cur.seat;
    }
    this.commit(c, a, cur, worst, msg.c, Math.round(now - t), now, inter);
  }

  /**
   * Origem de desenho declarada para o movimento que começa em t0: limitada a
   * [t0 − TS_WINDOW_MS, t0] e monotônica. Não afeta a regra.
   */
  private renderOrigin(a: Attachment, t0: number, c: number | undefined, now: number): number {
    const prev = a.m?.ts ?? a.m?.t0 ?? 0;
    const claimed = c === undefined ? t0 : Math.round(c);
    return Math.min(now, Math.max(prev, Math.min(t0, Math.max(t0 - TS_WINDOW_MS, claimed))));
  }

  /**
   * Aparência nova (P1.1). Idempotente por natureza (define estado) e por `cs`/`q`: `q ≤ lastQ` é
   * duplicada — só confirma de novo, sem efeito. Saneada com `sanitizeLook` (uma aparência
   * adulterada vira a válida mais próxima). Difunde só se mudou; a confirmação é `ack {q}`.
   */
  private onLook(c: Conn, a: Attachment, raw: unknown, q: number): void {
    if (q <= (a.lastQ ?? 0)) { c.setAtt(a); this.sendTo(c, { t: 'ack', q }); return; }
    const look = this.host.sanitizeLook(raw);
    const changed = JSON.stringify(look) !== JSON.stringify(a.look);
    const next: Attachment = { ...a, look, lastQ: q };
    c.setAtt(next);
    if (changed) this.broadcastState((ep, rs) => ({ t: 'look', ep, rs, id: next.id, look }));
    this.sendTo(c, { t: 'ack', q });
  }

  /**
   * Chat público (P1.3a). Ordem: duplicata (q ≤ lastQ) → fichas → limpeza/validação → filtro →
   * modo lento → aceita. Só o texto vem do cliente; autor, nickname e horário são da sala. Efêmero
   * (ADR-0005): difundido sem `rs`, com `id` para deduplicação visual e `q` só no eco ao autor.
   * Nada é gravado por mensagem: a linha vai para o anexo do autor (contexto de denúncia).
   * O texto nunca vai para log.
   */
  private onChat(c: Conn, a: Attachment, msg: Extract<ClientMsg, { t: 'chat' }>, now: number): void {
    const refuse = (code: string, extra: { wait?: number } = {}) => {
      c.setAtt(a);
      this.sendTo(c, { t: 'error', code, re: 'chat', q: msg.q, ...extra });
    };
    // `q` já processada (reenvio após reconexão ou repetição): sem efeito. Só é `duplicate`
    // (= entregue) se foi ACEITA; recusada antes → `chat_stale`; fora da janela lembrada → `chat_unknown`
    if (msg.q <= (a.lastQ ?? 0)) {
      if (a.chatQs?.includes(msg.q)) return refuse('duplicate');
      return refuse(msg.q >= (a.chatQf ?? (a.lastQ ?? 0) + 1) ? 'chat_stale' : 'chat_unknown');
    }
    if (!take(a.buckets, 'chat', LIMITS.chat, now) || !take(a.buckets, 'chatMin', LIMITS.chatMin, now)) {
      refuse('rate_limited');
      this.host.log?.('rate_limited', { user: a.id, kind: 'chat' });
      return this.suspicion(c, c.att, now, 1);
    }
    const clean = cleanChatText(msg.text);
    if (!clean.ok) { refuse(clean.code); return this.suspicion(c, c.att, now, 1); }
    if (this.opt.chatFilter?.(clean.text)) {
      refuse('chat_blocked');
      this.host.log?.('chat_blocked', { user: a.id });
      return;
    }
    this.chatTimes = this.chatTimes.filter((t) => now - t < SLOW.windowMs);
    if (now < this.slowUntil && a.chatAt !== undefined && now - a.chatAt < SLOW.gapMs) {
      return refuse('slow_mode', { wait: Math.ceil(SLOW.gapMs - (now - a.chatAt)) });
    }
    const qs = [...(a.chatQs ?? []), msg.q];
    const cut = qs.length > CHAT_QS ? qs.splice(0, qs.length - CHAT_QS) : [];
    const next: Attachment = {
      ...a, lastQ: msg.q, chatAt: now, chat: keepChat([...(a.chat ?? []), [now, clean.text]]), chatQs: qs,
      chatQf: cut.length ? cut[cut.length - 1] + 1 : (a.chatQf ?? 1),
    };
    c.setAtt(next);
    this.counters.chat++;
    this.chatTimes.push(now);
    const conns = this.live();
    if (this.chatTimes.length > SLOW.trigger && this.slowUntil - now < SLOW.holdMs / 2) {
      this.slowUntil = now + SLOW.holdMs;
      this.host.log?.('slow_mode', { until: this.slowUntil });
      for (const o of conns) this.sendTo(o, { t: 'notice', code: 'slow_mode', until: this.slowUntil });
    }
    const base = { t: 'chat' as const, id: `${this.ep}-${(++this.chatN).toString(36)}`, from: a.id, name: a.name, text: clean.text, ts: now };
    const text = encode(base);
    for (const o of conns) {
      if (o === c) { this.sendTo(o, { ...base, q: msg.q }); continue; }
      this.counters.out++;
      this.counters.bytesOut += text.length;
      try { o.send(text); } catch { /* fechando */ }
    }
  }

  /**
   * Contexto de denúncia (ADR-0007): mensagens recentes da sala, dos anexos das conexões abertas e
   * do SQLite (conexões encerradas), em ordem, até `limit`. Nenhuma rota usa isto na P1.3a.
   */
  recentChat(now = this.host.now(), windowMs = CHAT_CONTEXT_MS, limit = 50): ChatContextLine[] {
    const since = now - windowMs;
    const out: ChatContextLine[] = [];
    for (const c of this.host.conns()) {
      for (const [ts, text] of c.att.chat ?? []) if (ts >= since) out.push({ user: c.att.id, name: c.att.name, ts, text });
    }
    for (const r of this.host.loadChat?.(since) ?? []) {
      for (const [ts, text] of r.lines) if (ts >= since) out.push({ user: r.user, name: r.name, ts, text });
    }
    // a conexão aberta absorveu as linhas gravadas da mesma identidade: a mesma linha não conta 2×
    const seen = new Set<string>();
    const uniq = out.filter((l) => { const k = `${l.user}|${l.ts}|${l.text}`; if (seen.has(k)) return false; seen.add(k); return true; });
    uniq.sort((x, y) => x.ts - y.ts);
    return uniq.slice(-limit);
  }

  /**
   * P1.5a: sentar (RF-40, CA-03). Quem chega primeiro leva: validação e mutação sem `await`, um
   * evento por vez no DO. Regras: o assento existe na sala; ninguém mais o ocupa ou reservou; o
   * avatar está a até SEAT_REACH do centro do acesso (senta agora: o movimento vai para o centro do
   * acesso, validado e cobrado como correção da ADR-0004) ou caminha por um caminho que termina no acesso
   * com chegada em até SEAT_ARRIVE_MS (reserva até a chegada). Um assento por pessoa: sentar em
   * outro libera o anterior. Idempotente por `q` e por estado.
   */
  private onSit(c: Conn, a: Attachment, msg: Extract<ClientMsg, { t: 'sit' }>, now: number): void {
    if (msg.q <= (a.lastQ ?? 0)) { c.setAtt(a); this.sendTo(c, { t: 'ack', q: msg.q }); return; }
    const fail = (code: string, weight = 0) => {
      c.setAtt({ ...a, lastQ: msg.q });
      this.sendTo(c, { t: 'error', code, re: 'sit', q: msg.q });
      if (weight) this.suspicion(c, c.att, now, weight);
    };
    const seat = this.scene.seats.find((s) => s.id === msg.seat);
    if (!seat) return fail('no_seat', 1); // o cliente oficial só pede assentos da sala
    if (a.seat?.id === seat.id) { c.setAtt({ ...a, lastQ: msg.q }); this.sendTo(c, { t: 'ack', q: msg.q }); return; }
    const other = this.occupant(seat.id);
    if (other !== null && other !== a.id) return fail('seat_taken');
    const access = tileCenter(seat.access[0], seat.access[1]);
    const cur = this.motion(a);
    const ev = evaluate(this.scene.map, cur, now);
    const dir = seat.facing as Direction;
    let next: Attachment;
    let m: MotionWire | undefined;
    const arrival = this.arrival(cur, seat.access);
    if (arrival !== null && arrival > now && arrival - now <= SEAT_ARRIVE_MS) {
      // reserva: o caminho até o acesso continua; o assento é dele desde já e ele senta ao chegar
      // (preferida mesmo ao alcance: quem observa vê a caminhada terminar antes de sentar)
      next = { ...a, lastQ: msg.q, seat: { id: seat.id, t0: Math.ceil(arrival) } };
    } else if (Math.hypot(ev.p.x - access.x, ev.p.y - access.y) <= SEAT_REACH) {
      // senta agora: parado no centro do acesso. O deslocamento até ele é uma correção como as do
      // movimento (ADR-0004): julgado por `judgeAnchor` — rota livre de colisão (reta ou L) e crédito
      // suficiente. Só a aceitação integral senta; corte ou recusa não move nem cobra nada.
      const v = judgeAnchor(this.scene.map, ev.p, access, a.credit ?? newCredit(a.connectedAt), now);
      if (v.kind !== 'accept' || v.p.x !== access.x || v.p.y !== access.y) return fail('too_far');
      m = motionToWire({ kind: 'idle', p: access, t0: now });
      next = { ...a, lastQ: msg.q, seat: { id: seat.id, t0: now }, m, credit: v.credit, dir };
    } else {
      return fail('too_far');
    }
    c.setAtt(next);
    const s = next.seat!;
    this.broadcastState((ep, rs) => ({ t: 'seat', ep, rs, id: a.id, seat: s.id, t0: s.t0, dir, ...(m ? { m } : {}) }));
  }

  /** Instante de chegada (relógio do servidor) de um caminho que termina no tile `goal`; senão null. */
  private arrival(m: Motion, goal: [number, number]): number | null {
    if (m.kind !== 'path' || !m.path.length) return null;
    const last = m.path[m.path.length - 1];
    if (last.x !== goal[0] || last.y !== goal[1]) return null;
    return m.t0 + (pathLength(m.p, m.path) / AVATAR_SPEED) * 1000;
  }

  /**
   * P1.5a: levantar. Sentado: fica parado no centro do acesso (onde o movimento já estava). Com
   * reserva: desiste dela e o caminho segue. Em pé: nada (idempotente). Não desloca ninguém.
   */
  private onStand(c: Conn, a: Attachment, q: number, now: number): void {
    if (q <= (a.lastQ ?? 0) || !a.seat) { c.setAtt({ ...a, lastQ: Math.max(q, a.lastQ ?? 0) }); this.sendTo(c, { t: 'ack', q }); return; }
    const seated = a.seat.t0 <= now;
    const m = seated ? motionToWire({ kind: 'idle', p: evaluate(this.scene.map, this.motion(a), now).p, t0: now }) : undefined;
    const next: Attachment = { ...a, lastQ: q, ...(m ? { m } : {}) };
    delete next.seat;
    c.setAtt(next);
    this.broadcastState((ep, rs) => ({ t: 'seat', ep, rs, id: a.id, seat: null, t0: now, dir: next.dir ?? 'SE', ...(m ? { m } : {}) }));
  }

  /** Mensagem sintética com efeito (contrato de idempotência cs/q). */
  private onProbe(c: Conn, a: Attachment, q: number): void {
    if (q <= (a.lastQ ?? 0)) { c.setAtt(a); this.sendTo(c, { t: 'error', code: 'duplicate', q }); return; }
    c.setAtt({ ...a, lastQ: q });
    this.sendTo(c, { t: 'ack', q });
  }

  /** Arredondar a posição autoritativa para o fio é um deslocamento: desconta do crédito. */
  private chargeQuantization(credit: Credit, exact: Vec2, quant: Vec2, now: number): Credit {
    const d = Math.hypot(quant.x - exact.x, quant.y - exact.y);
    const v = creditAt(credit, now);
    return { value: Math.max(0, v - d), at: now };
  }

  private limited(c: Conn, a: Attachment, kind: string): void {
    c.setAtt(a);
    this.sendTo(c, { t: 'error', code: 'rate_limited', re: kind });
    this.host.log?.('rate_limited', { user: a.id, kind });
    this.suspicion(c, a, this.host.now(), 1);
  }

  private suspicion(c: Conn, a: Attachment, now: number, weight: number): void {
    const rj = now - a.rejects.since > 60_000 ? { n: weight, since: now } : { n: a.rejects.n + weight, since: a.rejects.since };
    c.setAtt({ ...c.att, rejects: rj });
    if (rj.n > REJECTS_KICK) this.drop(c, CLOSE.rate_limited, 'abuse');
  }

  /** Ponto de retomada utilizável: recente (≤ RESUME_MS, nunca no futuro), num tile caminhável e com crédito dentro do teto. */
  private validBack(b: ResumePoint, now: number): boolean {
    const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    if (!fin(b?.p?.x) || !fin(b.p.y) || !fin(b.at) || !fin(b.credit?.value) || !fin(b.credit.at)) return false;
    if (b.at > now || now - b.at > RESUME_MS) return false;
    if (b.credit.at > now || b.credit.value < 0 || b.credit.value > CREDIT_MAX) return false;
    return this.scene.map.isWalkable(Math.floor(b.p.x), Math.floor(b.p.y)); // fora do mapa = não caminhável
  }

  /** Fecha por iniciativa do servidor e já processa a saída (o close do runtime vira no-op). */
  private drop(c: Conn, code: number, reason: string): void {
    try { c.close(code, reason); } catch { /* já fechada */ }
    this.onClose(c);
  }

  /** Conexão fechada (pelo cliente, pela rede ou por nós). */
  onClose(c: Conn): void {
    const a = c.att;
    if (!a.hello || a.replaced) return;
    const now = this.host.now();
    if (!a.releaseName) this.host.holdName?.(normalizeNick(a.name), a.id, now + RESUME_MS);
    let back: ResumePoint | null = null;
    if (a.m) {
      const ex = evaluate(this.scene.map, this.motion(a), now).p;
      const p = settleAt(this.scene.map, ex);
      back = { p, at: now, credit: this.chargeQuantization(a.credit ?? newCredit(a.connectedAt), ex, p, now) };
      this.lastPos.set(a.id, back);
    }
    if (a.cs) {
      const lines = mergeChat(a.chat ?? [], now);
      const guard: ChatGuard = {
        b: { ...(a.buckets.chat ? { chat: a.buckets.chat } : {}), ...(a.buckets.chatMin ? { chatMin: a.buckets.chatMin } : {}) },
        ...(a.chatAt !== undefined ? { at: a.chatAt } : {}), qs: a.chatQs ?? [], qf: a.chatQf ?? (a.lastQ ?? 0) + 1,
      };
      this.host.saveMark(a.id, a.cs, a.lastQ ?? 0, now, back, lines.length ? { name: a.name, lines } : null, guard);
    }
    c.setAtt({ ...a, hello: false });
    this.host.log?.('leave', { user: a.id, in: a.stats.in, cuts: a.stats.cuts, rejects: a.stats.rejects, ms: now - a.connectedAt });
    // ainda há outra conexão viva da mesma identidade? (não deveria: substituição marca replaced)
    if (this.live().some((o) => o.att.id === a.id)) return;
    this.broadcastState((ep, rs) => ({ t: 'leave', ep, rs, id: a.id }));
  }

  /** Fecha conexões sem heartbeat nem mensagens há mais de 75 s (verificado a cada evento, sem timer). */
  private reapDead(now: number, except: Conn): void {
    for (const o of this.host.conns()) {
      if (o === except) continue;
      const seen = Math.max(o.lastPing() ?? 0, o.att.lastMsgAt, o.att.connectedAt);
      if (now - seen > DEAD_AFTER_MS) {
        this.drop(o, 1001, 'dead');
      }
    }
  }
}

/** Junta linhas de chat (ordem do servidor), sem repetir, sem expiradas (72 h) e dentro de CHAT_KEEP. */
export function mergeChat(lines: ChatLine[], now: number): ChatLine[] {
  const seen = new Set<string>();
  const fresh = lines.filter((l) => {
    const k = `${l[0]}|${l[1]}`;
    if (l[0] < now - CHAT_RETENTION_MS || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return keepChat(fresh.sort((x, y) => x[0] - y[0]));
}

/** Mantém as linhas mais novas dentro de CHAT_KEEP (quantidade e unidades de texto). */
export function keepChat(lines: ChatLine[]): ChatLine[] {
  let units = 0;
  const out: ChatLine[] = [];
  for (let i = lines.length - 1; i >= 0 && out.length < CHAT_KEEP.lines; i--) {
    units += lines[i][1].length;
    if (units > CHAT_KEEP.units) break;
    out.push(lines[i]);
  }
  return out.reverse();
}
