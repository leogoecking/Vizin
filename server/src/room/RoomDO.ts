// Durable Object da sala (P1.0): WebSocket Hibernation + SQLite. Sem timers, sem alarmes:
// o objeto fica elegível à hibernação ~10 s depois do último evento, e o heartbeat
// ("ping" → "pong") é respondido pela auto-resposta do runtime, sem acordá-lo nem cobrar duração.
// Todo estado necessário entre eventos vive no anexo de cada WebSocket (≤ 16 KB) e o
// marcador de idempotência fechado vai para o SQLite (retenção de 5 min).
import { DurableObject } from 'cloudflare:workers';
import { PING, PONG, SUBPROTOCOL, CLOSE } from '../../../src/net/protocol';
import type { Env } from '../env';
import { CHAT_RETENTION_MS, MARK_RETENTION_MS, type Attachment, type ChatGuard, type ChatRecord, type Conn, type Host, type ResumePoint, type RoomCore } from './core';
import { createRoom, lookTools, roomCapacity } from './factory';
import { AdmissionGate } from './gate';
import { Guard } from '../auth/guard';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Ponto de retomada gravado por nós mesmos; ainda assim, forma conferida (registro corrompido = spawn). */
function parseBack(text: string): ResumePoint | null {
  try {
    const b = JSON.parse(text) as ResumePoint;
    return fin(b?.p?.x) && fin(b.p.y) && fin(b.at) && fin(b.credit?.value) && fin(b.credit.at) ? b : null;
  } catch { return null; }
}

const bucketOk = (b: unknown): boolean => b === undefined || (fin((b as { tokens?: unknown }).tokens) && fin((b as { at?: unknown }).at));
/** Estado do chat gravado por nós mesmos; forma conferida (corrompido = ignorado: fichas cheias, entrega indeterminada). */
function parseGuard(text: string | null): ChatGuard | null {
  if (!text) return null;
  try {
    const g = JSON.parse(text) as ChatGuard;
    const ok = typeof g === 'object' && g !== null && bucketOk(g.b?.chat) && bucketOk(g.b?.chatMin) && (g.at === undefined || fin(g.at))
      && (g.qs === undefined || (Array.isArray(g.qs) && g.qs.every(fin))) && (g.qf === undefined || fin(g.qf));
    return ok ? g : null;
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
  private readonly nets = new WeakMap<WebSocket, string>();
  private readonly bornAt = Date.now();
  private events = 0;
  /** Maior anexo escrito (bytes JSON); só medido com DEV_PROBES (custa CPU). */
  private maxAtt = 0;
  /** A0: bloqueios da moderação conferidos em cada upgrade (corrida com a leitura do Worker). */
  private readonly gate: AdmissionGate;
  private readonly nicknameGuard = new Guard();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.gate = new AdmissionGate(ctx.storage.sql);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS marks (
      user TEXT NOT NULL, cs TEXT NOT NULL, last_q INTEGER NOT NULL, closed_at INTEGER NOT NULL,
      PRIMARY KEY (user, cs))`);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS nickname_leases (name TEXT PRIMARY KEY, user TEXT NOT NULL, expires_at INTEGER NOT NULL)');
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS guest_revocations (user TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
    ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS guest_revocations_expiry ON guest_revocations (expires_at)');
    // P1.1: ponto de retomada no mesmo registro (sem escrita extra); migra tabelas da P1.0
    const cols = ctx.storage.sql.exec<{ name: string }>('PRAGMA table_info(marks)').toArray().map((c) => c.name);
    if (!cols.includes('back')) ctx.storage.sql.exec('ALTER TABLE marks ADD COLUMN back TEXT');
    // P1.3a: chat recente da conexão encerrada, na mesma linha do marco (ADR-0007: sem gravação extra)
    if (!cols.includes('chat')) ctx.storage.sql.exec('ALTER TABLE marks ADD COLUMN chat TEXT');
    // P1.3a rev.: fichas/última aceita (por identidade) e `q` aceitas (por cs), na mesma linha
    if (!cols.includes('guard')) ctx.storage.sql.exec('ALTER TABLE marks ADD COLUMN guard TEXT');
    const host: Host = {
      now: () => Date.now(),
      conns: () => ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).map((ws) => this.conn(ws)),
      random: () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32,
      nicknameBlocked: (net, now) => this.nicknameGuard.suspicious(net, now),
      nicknameCollision: (net, now) => this.nicknameGuard.flag(net, now),
      ownsName: (name, user, now) => ctx.storage.sql.exec(
        'SELECT 1 FROM nickname_leases WHERE name = ? AND user = ? AND expires_at > ?', name, user, now,
      ).toArray().length > 0,
      claimName: (name, user, now) => {
        ctx.storage.sql.exec('DELETE FROM nickname_leases WHERE expires_at <= ?', now);
        const rows = ctx.storage.sql.exec<{ user: string }>('SELECT user FROM nickname_leases WHERE name = ?', name).toArray();
        if (rows.length && rows[0].user !== user) return false;
        ctx.storage.sql.exec('INSERT INTO nickname_leases (name, user, expires_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET user = excluded.user, expires_at = excluded.expires_at', name, user, now + 60_000);
        return true;
      },
      holdName: (name, user, until) => {
        ctx.storage.sql.exec('INSERT INTO nickname_leases (name, user, expires_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET expires_at = excluded.expires_at WHERE user = excluded.user', name, user, until);
      },
      saveMark: (user, cs, lastQ, at, back, chat, guard) => {
        // 1 linha escrita por desconexão; limpeza das expiradas junto da escrita (sem alarme):
        // marco sem chat vale 5 min; com chat, 72 h (contexto de denúncia, ADR-0007)
        ctx.storage.sql.exec('DELETE FROM marks WHERE closed_at < ? AND (chat IS NULL OR closed_at < ?)', at - MARK_RETENTION_MS, at - CHAT_RETENTION_MS);
        // o chat das outras linhas desta identidade foi absorvido por esta conexão no hello: no máximo
        // uma linha com chat por identidade (só escreve se houver outra linha com chat — troca de página)
        if (chat) ctx.storage.sql.exec('UPDATE marks SET chat = NULL WHERE user = ? AND cs <> ? AND chat IS NOT NULL', user, cs);
        ctx.storage.sql.exec('INSERT OR REPLACE INTO marks (user, cs, last_q, closed_at, back, chat, guard) VALUES (?, ?, ?, ?, ?, ?, ?)',
          user, cs, lastQ, at, back ? JSON.stringify(back) : null, chat ? JSON.stringify(chat) : null, guard ? JSON.stringify(guard) : null);
      },
      loadChat: (since) => ctx.storage.sql.exec<{ user: string; chat: string }>('SELECT user, chat FROM marks WHERE chat IS NOT NULL AND closed_at >= ?', since).toArray()
        .flatMap((r) => { const c = parseChat(r.chat); return c ? [{ user: r.user, ...c }] : []; }),
      // uso único do ponto de retomada; só grava se houver ponto (uma linha, na reconexão em ≤ 60 s)
      clearBacks: (user) => { ctx.storage.sql.exec('UPDATE marks SET back = NULL WHERE user = ? AND back IS NOT NULL', user); },
      // uma leitura por hello (já havia uma): marcos de 5 min desta identidade + no máximo uma linha com chat
      loadMarks: (user) => ctx.storage.sql.exec<{ cs: string; last_q: number; closed_at: number; back: string | null; chat: string | null; guard: string | null }>(
        'SELECT cs, last_q, closed_at, back, chat, guard FROM marks WHERE user = ?', user).toArray()
        .map((r) => ({ cs: r.cs, lastQ: r.last_q, at: r.closed_at, back: r.back ? parseBack(r.back) : null, chat: r.chat ? parseChat(r.chat) : null, guard: parseGuard(r.guard) })),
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
      network() { return self.nets.get(ws) ?? null; },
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
    // Roster para a moderação autenticada no Worker. A ação posterior usa o id da sessão.
    if (url.pathname === '/active' && req.method === 'POST') {
      const users = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN)
        .map((ws) => this.conn(ws).att)
        .filter((a) => a.hello && !a.replaced)
        .map((a) => ({ userId: a.id, nickname: a.name }));
      return Response.json({ users });
    }
    // revogação de sessão (P1.2a): só o Worker alcança o objeto (binding); fecha as conexões do usuário
    // A0: o mesmo caminho expulsa suspensos (4007) e expulsos (4006); logout segue 4003.
    // Suspensão/exclusão bloqueiam o usuário na sala ANTES de fechar: um upgrade já admitido pelo
    // Worker e ainda a caminho é recusado ao chegar (sem await entre bloquear e fechar).
    if (url.pathname === '/revoke' && req.method === 'POST') {
      const user = req.headers.get('X-Vz-Revoke') ?? '';
      if (!user) return Response.json({ error: 'user' }, { status: 400 });
      const reason = req.headers.get('X-Vz-Revoke-Reason');
      if (reason === 'suspended') this.gate.deny(user, Date.now());
      if (reason === 'guest_logout') {
        const now = Date.now();
        this.ctx.storage.sql.exec('DELETE FROM guest_revocations WHERE expires_at <= ?', now);
        this.ctx.storage.sql.exec('INSERT OR REPLACE INTO guest_revocations (user, expires_at) VALUES (?, ?)', user, now + 30 * 86400_000);
      }
      const [code, why] = reason === 'suspended' ? [CLOSE.banned, 'suspended'] : reason === 'kicked' ? [CLOSE.kicked, 'kicked'] : [CLOSE.unauthorized, 'revoked'];
      let closed = 0;
      this.ctx.storage.sql.exec('DELETE FROM nickname_leases WHERE user = ?', user);
      for (const ws of this.ctx.getWebSockets(`u:${user}`)) {
        const conn = this.conn(ws);
        conn.setAtt({ ...conn.att, releaseName: true });
        conn.close(code, why);
        closed++;
      }
      return Response.json({ closed });
    }
    if (url.pathname === '/allow' && req.method === 'POST') {
      const user = req.headers.get('X-Vz-Revoke') ?? '';
      if (!user) return Response.json({ error: 'user' }, { status: 400 });
      this.gate.allow(user);
      return Response.json({ closed: 0 });
    }
    // A0: interruptor de emergência — bloqueia novas admissões na sala e fecha todas com 4005
    if (url.pathname === '/close-all' && req.method === 'POST') {
      this.gate.close(Date.now());
      let closed = 0;
      for (const ws of this.ctx.getWebSockets()) { this.conn(ws).close(CLOSE.budget_closed, 'mp_closed'); closed++; }
      return Response.json({ closed });
    }
    if (url.pathname === '/open' && req.method === 'POST') {
      this.gate.open();
      return Response.json({ closed: 0 });
    }
    const raw = req.headers.get('X-Vz-Identity');
    if (!raw || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('forbidden', { status: 403 });
    const who = JSON.parse(raw) as { id: string; name: string; net?: string };
    // A0: bloqueio da moderação vale aqui também (a leitura do Worker pode ser anterior a ele)
    const guestRevoked = this.ctx.storage.sql.exec('SELECT 1 FROM guest_revocations WHERE user = ? AND expires_at > ?', who.id, Date.now()).toArray().length > 0;
    if (guestRevoked) return Response.json({ error: 'unauthorized' }, { status: 403 });
    const refused = this.gate.check(who.id);
    if (refused === 'budget_closed') return Response.json({ error: 'budget_closed' }, { status: 503 });
    if (refused === 'denied') return Response.json({ error: 'unauthorized' }, { status: 403 });
    this.upgrades++;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [`u:${who.id}`]);
    if (who.net) this.nets.set(server, who.net);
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
