// Acesso ao D1 da identidade (P1.2a, ADR-0010). Interface estrutural mínima do D1 (compatível com
// o binding real e com o adaptador node:sqlite dos testes). Cada função documenta as linhas que
// lê e grava: o orçamento (tools/budget/model.ts, seção identidade) usa esses números.

export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number; rows_written?: number; rows_read?: number } }>;
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(stmts: D1Stmt[]): Promise<unknown[]>;
}

export interface SessionUser {
  userId: string;
  nickname: string;
  expiresAt: number;
  lastSeenAt: number;
  look: string | null;
}

export const TERMS_VERSION = '2026-12-p1.2a';

/** Erro de unicidade do SQLite/D1 (texto da mensagem; o D1 não expõe código estruturado). */
export const isUniqueViolation = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message ?? e));

const dayWin = (now: number) => `d:${new Date(now).toISOString().slice(0, 10).replace(/-/g, '')}`;
const hourWin = (now: number) => `h:${new Date(now).toISOString().slice(0, 13).replace(/[-T]/g, '')}`;

export class AuthStore {
  constructor(private readonly db: D1Like) {}

  /**
   * Sessão válida (não expirada, não revogada, conta ativa), com a aparência salva.
   * 1 consulta; lê ~3 linhas (sessão, usuário, aparência) pelas chaves primárias.
   */
  async session(idHash: string, now: number): Promise<SessionUser | null> {
    const r = await this.db.prepare(
      `SELECT s.user_id AS userId, u.nickname AS nickname, s.expires_at AS expiresAt, s.last_seen_at AS lastSeenAt, l.look AS look
         FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN looks l ON l.user_id = s.user_id
        WHERE s.id_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 'active'`,
    ).bind(idHash, now).first<SessionUser>();
    return r ?? null;
  }

  /** Renovação deslizante: 1 linha gravada (sem índice afetado: só colunas não indexadas). */
  async renew(idHash: string, now: number, ttlMs: number): Promise<void> {
    await this.db.prepare('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE id_hash = ? AND revoked_at IS NULL')
      .bind(now + ttlMs, now, idHash).run();
  }

  /** Logout: 1 linha gravada. */
  async revoke(idHash: string, now: number): Promise<string | null> {
    const r = await this.db.prepare('UPDATE sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL RETURNING user_id AS userId')
      .bind(now, idHash).first<{ userId: string }>();
    return r?.userId ?? null;
  }

  /** "Sair de todos os dispositivos" / moderação: 1 linha gravada por sessão ativa. */
  async revokeAll(userId: string, now: number): Promise<number> {
    const r = await this.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, userId).run();
    return r.meta?.changes ?? 0;
  }

  /** Interruptor de emergência sem deploy (tabela flags). 1 linha lida. */
  async signupPaused(): Promise<boolean> {
    const r = await this.db.prepare("SELECT value FROM flags WHERE key = 'signup_paused'").first<{ value: string }>();
    return r?.value === '1';
  }

  /** Contadores de cadastro da janela atual: global do dia e da rede na hora. 1 consulta, ≤ 2 linhas. */
  async signupCounts(net: string, now: number): Promise<{ day: number; netHour: number }> {
    const { results } = await this.db.prepare('SELECT win, n FROM signup_counters WHERE (win = ? AND net = ?) OR (win = ? AND net = ?)')
      .bind(dayWin(now), '*', hourWin(now), net).all<{ win: string; n: number }>();
    let day = 0, netHour = 0;
    for (const r of results) if (r.win.startsWith('d:')) day = r.n; else netHour = r.n;
    return { day, netHour };
  }

  /**
   * Cadastro atômico (db.batch = transação): usuário, sessão, aparência inicial (opcional) e
   * contadores. Nickname repetido → UNIQUE falha → nada é gravado e devolve 'taken'.
   * Grava: users 2 (linha + índice UNIQUE), sessions 2 (linha + índice user), looks 0–1,
   * contadores 2 (upsert global + rede), limpeza de janelas antigas ≈ 0 (só quando existem).
   */
  async createUser(u: {
    id: string; nickname: string; norm: string; idHash: string; now: number; ttlMs: number; net: string; look: string | null;
  }): Promise<'ok' | 'taken'> {
    const { id, nickname, norm, idHash, now, ttlMs, net, look } = u;
    const stmts = [
      this.db.prepare(`INSERT INTO users (id, nickname, nickname_norm, status, adult_declared_at, terms_version, terms_accepted_at, created_at)
                       VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`).bind(id, nickname, norm, now, TERMS_VERSION, now, now),
      this.db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
        .bind(idHash, id, now, now + ttlMs, now),
      ...(look ? [this.db.prepare('INSERT INTO looks (user_id, look, updated_at) VALUES (?, ?, ?)').bind(id, look, now)] : []),
      this.db.prepare('INSERT INTO signup_counters (win, net, n) VALUES (?, ?, 1) ON CONFLICT (win, net) DO UPDATE SET n = n + 1').bind(dayWin(now), '*'),
      this.db.prepare('INSERT INTO signup_counters (win, net, n) VALUES (?, ?, 1) ON CONFLICT (win, net) DO UPDATE SET n = n + 1').bind(hourWin(now), net),
      // janelas encerradas: global com mais de 2 dias, rede com mais de 2 horas
      this.db.prepare("DELETE FROM signup_counters WHERE (win LIKE 'd:%' AND win < ?) OR (win LIKE 'h:%' AND win < ?)")
        .bind(dayWin(now - 2 * 86400_000), hourWin(now - 2 * 3600_000)),
    ];
    try {
      await this.db.batch(stmts);
      return 'ok';
    } catch (e) {
      if (isUniqueViolation(e)) return 'taken';
      throw e;
    }
  }

  /** Aparência salva: 1 linha gravada (upsert pela chave primária, sem índice extra). */
  async saveLook(userId: string, look: string, now: number): Promise<void> {
    await this.db.prepare('INSERT INTO looks (user_id, look, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET look = excluded.look, updated_at = excluded.updated_at')
      .bind(userId, look, now).run();
  }
}
