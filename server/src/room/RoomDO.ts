// Durable Object da sala (P1.0): WebSocket Hibernation + SQLite. Sem timers, sem alarmes:
// o objeto fica elegível à hibernação ~10 s depois do último evento, e o heartbeat
// ("ping" → "pong") é respondido pela auto-resposta do runtime, sem acordá-lo nem cobrar duração.
// Todo estado necessário entre eventos vive no anexo de cada WebSocket (≤ 16 KB) e o
// marcador de idempotência fechado vai para o SQLite (retenção de 5 min).
import { DurableObject } from 'cloudflare:workers';
import { PING, PONG, SUBPROTOCOL, CLOSE } from '../../../src/net/protocol';
import type { Env } from '../env';
import { CHAT_RETENTION_MS, MARK_RETENTION_MS, type Attachment, type ChatRecord, type Conn, type Host, type ResumePoint, type RoomCore } from './core';
import { createRoom, lookTools, roomCapacity } from './factory';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Ponto de retomada gravado por nós mesmos; ainda assim, forma conferida (registro corrompido = spawn). */
function parseBack(text: string): ResumePoint | null {
  try {
    const b = JSON.parse(text) as ResumePoint;
    return fin(b?.p?.x) && fin(b.p.y) && fin(b.at) && fin(b.credit?.value) && fin(b.credit.at) ? b : null;
  } catch { return null; }
}

/** Chat gravado por nós mesmos; forma conferida mesmo assim (registro corrompido = ignorado). */
function parseChat(text: string): ChatRecord | null {
  try {
    const c = JSON.parse(text) as ChatRecord;
    return typeof c?.name === 'string' && Array.isArray(c.lines) && c.lines.every((l) => Array.isArray(l) && fin(l[0]) && typeof l[1] === 'string') ? c : null;
  } catch { return null; }
}

export class RoomDO extends DurableObject<Env> {
  private readonly core: RoomCore;
  /** Cache dos anexos desta instância (deserializar a cada acesso custa CPU). */
  private readonly atts = new WeakMap<WebSocket, Attachment>();
  private readonly conns = new WeakMap<WebSocket, Conn>();
  private readonly bornAt = Date.now();
  private events = 0;
  /** Maior anexo escrito (bytes JSON); só medido com DEV_PROBES (custa CPU). */
  private maxAtt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS marks (
      user TEXT NOT NULL, cs TEXT NOT NULL, last_q INTEGER NOT NULL, closed_at INTEGER NOT NULL,
      PRIMARY KEY (user, cs))`);
    // P1.1: ponto de retomada no mesmo registro (sem escrita extra); migra tabelas da P1.0
    const cols = ctx.storage.sql.exec<{ name: string }>('PRAGMA table_info(marks)').toArray().map((c) => c.name);
    if (!cols.includes('back')) ctx.storage.sql.exec('ALTER TABLE marks ADD COLUMN back TEXT');
    // P1.3a: chat recente da conexão encerrada, na mesma linha do marco (ADR-0007: sem gravação extra)
    if (!cols.includes('chat')) ctx.storage.sql.exec('ALTER TABLE marks ADD COLUMN chat TEXT');
    const host: Host = {
      now: () => Date.now(),
      conns: () => ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).map((ws) => this.conn(ws)),
      random: () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32,
      saveMark: (user, cs, lastQ, at, back, chat) => {
        // 1 linha escrita por desconexão; limpeza das expiradas junto da escrita (sem alarme):
        // marco sem chat vale 5 min; com chat, 72 h (contexto de denúncia, ADR-0007)
        ctx.storage.sql.exec('DELETE FROM marks WHERE closed_at < ? AND (chat IS NULL OR closed_at < ?)', at - MARK_RETENTION_MS, at - CHAT_RETENTION_MS);
        ctx.storage.sql.exec('INSERT OR REPLACE INTO marks (user, cs, last_q, closed_at, back, chat) VALUES (?, ?, ?, ?, ?, ?)',
          user, cs, lastQ, at, back ? JSON.stringify(back) : null, chat ? JSON.stringify(chat) : null);
      },
      loadChat: (since) => ctx.storage.sql.exec<{ user: string; chat: string }>('SELECT user, chat FROM marks WHERE chat IS NOT NULL AND closed_at >= ?', since).toArray()
        .flatMap((r) => { const c = parseChat(r.chat); return c ? [{ user: r.user, ...c }] : []; }),
      // uso único do ponto de retomada; só grava se houver ponto (uma linha, na reconexão em ≤ 60 s)
      clearBacks: (user) => { ctx.storage.sql.exec('UPDATE marks SET back = NULL WHERE user = ? AND back IS NOT NULL', user); },
      loadMark: (user, cs, since) => {
        const row = ctx.storage.sql.exec<{ last_q: number; back: string | null }>('SELECT last_q, back FROM marks WHERE user = ? AND cs = ? AND closed_at >= ?', user, cs, since).toArray()[0];
        return row ? { lastQ: row.last_q, back: row.back ? parseBack(row.back) : null } : null;
      },
      ...lookTools(),
      log: (event, data) => console.log(JSON.stringify({ event, ...data })),
    };
    this.core = createRoom(host, { probes: env.DEV_PROBES === '1', capacity: roomCapacity(env.ROOM_CAPACITY), chatTerms: env.CHAT_FILTER_TERMS });
    // medição: cada construção = nova época (primeira vez, após hibernar ou após despejo)
    console.log(JSON.stringify({ event: 'room_wake', ep: this.core.ep, sockets: ctx.getWebSockets().length }));
  }

  private conn(ws: WebSocket): Conn {
    let c = this.conns.get(ws);
    if (c) return c;
    const self = this;
    c = {
      get att(): Attachment {
        let a = self.atts.get(ws);
        if (!a) { a = ws.deserializeAttachment() as Attachment; self.atts.set(ws, a); }
        return a;
      },
      setAtt(a: Attachment) {
        ws.serializeAttachment(a);
        self.atts.set(ws, a);
        if (self.env.DEV_PROBES === '1') self.maxAtt = Math.max(self.maxAtt, JSON.stringify(a).length);
      },
      send(text: string) { ws.send(text); },
      close(code: number, reason: string) { try { ws.close(code, reason); } catch { /* já fechada */ } },
      lastPing() { return self.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null; },
    };
    this.conns.set(ws, c);
    return c;
  }

  /** Upgrades que chegaram ao objeto (medição: recusas do Worker não devem aparecer aqui). */
  private upgrades = 0;

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/stats') {
      return Response.json({
        ep: this.core.ep, counters: this.core.counters, sockets: this.ctx.getWebSockets().length,
        avatars: this.core.snapshotAvatars().length, events: this.events, aliveMs: Date.now() - this.bornAt,
        maxAttachment: this.maxAtt, upgrades: this.upgrades,
      });
    }
    // revogação de sessão (P1.2a): só o Worker alcança o objeto (binding); fecha as conexões do usuário
    if (url.pathname === '/revoke' && req.method === 'POST') {
      const user = req.headers.get('X-Vz-Revoke') ?? '';
      let closed = 0;
      for (const ws of this.ctx.getWebSockets(`u:${user}`)) { this.conn(ws).close(CLOSE.unauthorized, 'revoked'); closed++; }
      return Response.json({ closed });
    }
    const raw = req.headers.get('X-Vz-Identity');
    if (!raw || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('forbidden', { status: 403 });
    const who = JSON.parse(raw) as { id: string; name: string };
    this.upgrades++;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [`u:${who.id}`]);
    const att = this.core.attach(who);
    server.serializeAttachment(att);
    this.atts.set(server, att);
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': SUBPROTOCOL } });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.events++;
    if (typeof message !== 'string') { this.conn(ws).close(CLOSE.bad_request, 'binary'); return; }
    this.core.onMessage(this.conn(ws), message);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.events++;
    this.core.onClose(this.conn(ws));
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); } catch { /* já fechada */ }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.events++;
    this.core.onClose(this.conn(ws));
  }
}
