// Adaptador em memória do RoomCore (testes e simulação). Imita o runtime: conexões com anexo,
// close assíncrono que notifica a sala, marcos em "SQLite" (Map) e relógio injetado.
import { CHAT_RETENTION_MS, type Attachment, type ChatGuard, type ChatRecord, type Conn, type Host, type ResumePoint, type RoomCore } from './core';
import { createRoom, lookTools } from './factory';
import { Guard } from '../auth/guard';

export class MemoryConn implements Conn {
  att: Attachment;
  closed: { code: number; reason: string } | null = null;
  ping: number | null = null;
  constructor(att: Attachment, private readonly deliver: (text: string) => void, private readonly onClosed: (code: number, reason: string) => void, private readonly net?: string) {
    this.att = att;
  }
  setAtt(a: Attachment): void {
    // o runtime serializa o anexo (structured clone, ≤ 16 KB)
    const json = JSON.stringify(a);
    if (json.length > 16 * 1024) throw new Error(`anexo grande demais: ${json.length} B`);
    this.att = JSON.parse(json);
  }
  send(text: string): void { if (!this.closed) this.deliver(text); }
  close(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = { code, reason };
    this.onClosed(code, reason);
  }
  lastPing(): number | null { return this.ping; }
  network(): string | null { return this.net ?? null; }
}

export class MemoryRoom {
  conns: MemoryConn[] = [];
  names = new Map<string, { user: string; until: number }>();
  marks = new Map<string, { lastQ: number; at: number; back: ResumePoint | null; chat: ChatRecord | null; guard?: ChatGuard | null }>();
  /** Linhas "gravadas" (medição de custo: cada marco = 1; limpar o chat de outra linha = 1 cada). */
  rowsWritten = 0;
  core: RoomCore;
  /** Linhas "gravadas" ao invalidar pontos de retomada (medição de custo). */
  backClears = 0;
  /** Maior anexo visto (bytes JSON), para a medição. */
  maxAttachment = 0;
  /** Linhas de log emitidas pela sala (teste: nenhum texto de chat vaza para a observabilidade). */
  logs: string[] = [];
  constructor(public now: () => number, opts: { probes?: boolean; capacity?: number; seed?: number; chatTerms?: string } = {}) {
    let r = opts.seed ?? 1;
    this.core = this.build(opts, () => ((r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31));
  }
  private opts: { probes?: boolean; capacity?: number; chatTerms?: string } = {};
  private rand: () => number = Math.random;
  private build(opts: { probes?: boolean; capacity?: number; chatTerms?: string }, rand: () => number): RoomCore {
    this.opts = opts;
    this.rand = rand;
    const nicknameGuard = new Guard();
    const host: Host = {
      now: () => this.now(),
      conns: () => this.conns.filter((c) => !c.closed),
      random: () => this.rand(),
      nicknameBlocked: (net, now) => nicknameGuard.suspicious(net, now),
      nicknameCollision: (net, now) => nicknameGuard.flag(net, now),
      ownsName: (name, user, now) => {
        const entry = this.names.get(name);
        return !!entry && entry.user === user && entry.until > now;
      },
      claimName: (name, user, now) => {
        for (const [key, entry] of this.names) if (entry.until <= now) this.names.delete(key);
        const entry = this.names.get(name);
        if (entry && entry.until > now && entry.user !== user) return false;
        this.names.set(name, { user, until: now + 60_000 });
        return true;
      },
      holdName: (name, user, until) => {
        const entry = this.names.get(name);
        if (!entry || entry.user === user) this.names.set(name, { user, until });
      },
      saveMark: (user, cs, lastQ, at, back, chat, guard) => {
        for (const [k, m] of this.marks) if (m.at < at - CHAT_RETENTION_MS || (!m.chat && m.at < at - 5 * 60_000)) this.marks.delete(k);
        if (chat) for (const [k, m] of this.marks) if (k.startsWith(`${user}|`) && k !== `${user}|${cs}` && m.chat) { m.chat = null; this.rowsWritten++; }
        this.marks.set(`${user}|${cs}`, { lastQ, at, back: back ? structuredClone(back) : null, chat: chat ? structuredClone(chat) : null, guard: guard ? structuredClone(guard) : null });
        this.rowsWritten++;
      },
      loadChat: (since) => [...this.marks].filter(([, m]) => m.chat && m.at >= since).map(([k, m]) => ({ user: k.split('|')[0], ...m.chat! })),
      clearBacks: (user) => { for (const [k, m] of this.marks) if (k.startsWith(`${user}|`) && m.back) { m.back = null; this.backClears++; } },
      loadMarks: (user) => [...this.marks].filter(([k]) => k.startsWith(`${user}|`)).map(([k, m]) => ({
        cs: k.slice(user.length + 1), lastQ: m.lastQ, at: m.at, back: m.back ? structuredClone(m.back) : null,
        chat: m.chat ? structuredClone(m.chat) : null, guard: m.guard ? structuredClone(m.guard) : null,
      })),
      ...lookTools(),
      log: (event, data) => { this.logs.push(JSON.stringify({ event, ...data })); },
    };
    return createRoom(host, { probes: opts.probes ?? true, capacity: opts.capacity, chatTerms: opts.chatTerms });
  }

  /** Simula hibernação/despejo: perde a memória, reconstrói a partir dos anexos (nova época). */
  hibernate(): void {
    this.core = this.build(this.opts, this.rand);
  }

  /** Nova conexão (identidade já verificada). `deliver` recebe as mensagens do servidor. */
  connect(id: string, deliver: (text: string) => void, onClosed: (code: number, reason: string) => void = () => {}, name = id, net?: string): MemoryConn {
    const att = this.core.attach({ id, name, ...(net ? { net } : {}) });
    const c: MemoryConn = new MemoryConn(att, deliver, (code, reason) => {
      onClosed(code, reason);
      this.core.onClose(c);
    }, net);
    this.conns.push(c);
    return c;
  }

  message(c: MemoryConn, text: string): void {
    if (c.closed) return;
    this.core.onMessage(c, text);
    this.maxAttachment = Math.max(this.maxAttachment, JSON.stringify(c.att).length);
  }

  /**
   * Simula deploy/despejo sem *hook*: todas as conexões caem sem passar pelo `onClose` da sala
   * (nada é gravado), a memória se perde; o "SQLite" (marcos) continua.
   */
  deploy(): void {
    for (const c of this.conns) if (!c.closed) c.closed = { code: 1012, reason: 'deploy' };
    this.conns = [];
    this.core = this.build(this.opts, this.rand);
  }

  /** Cliente fechou (aba fechada, rede caiu). */
  clientClose(c: MemoryConn): void { c.close(1000, 'client'); }
}
