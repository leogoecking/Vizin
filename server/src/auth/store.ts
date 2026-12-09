// Acesso ao D1 da identidade (P1.2a, ADR-0010). Interface estrutural mínima do D1 (compatível com
// o binding real e com o adaptador node:sqlite dos testes). Cada função documenta as linhas que
// lê e grava: o orçamento (tools/budget/model.ts, seção identidade) usa esses números.
//
// Garantias globais (valem entre isolates e sob concorrência) ficam AQUI, dentro de uma única
// transação do D1 (`db.batch`): o interruptor `signup_paused`, os tetos de cadastro (dia e
// rede/hora) e os tetos de aparência (conta/dia e global/dia) são conferidos na própria instrução
// que grava (INSERT … SELECT … WHERE <cota>), e os contadores só sobem se a linha foi gravada.
// O D1 executa um batch por vez (um único SQLite), então não há janela entre conferir e gravar.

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
  lookRev: number;
  /** A0: interruptor `mp_closed` lido na mesma consulta (a admissão continua com 1 consulta ao D1). */
  mpClosed?: number;
}

export interface AdminUser {
  id: string; nickname: string; status: 'active' | 'suspended'; createdAt: number;
  adultDeclaredAt: number; termsVersion: string; termsAcceptedAt: number;
  look: string | null; lookUpdatedAt: number | null; sessions: number;
}

export const TERMS_VERSION = '2026-12-alpha1';

/** Erro de unicidade do SQLite/D1 (texto da mensagem; o D1 não expõe código estruturado). */
export const isUniqueViolation = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message ?? e));

const dayKey = (now: number) => new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
const dayWin = (now: number) => `d:${dayKey(now)}`;
const hourWin = (now: number) => `h:${new Date(now).toISOString().slice(0, 13).replace(/[-T]/g, '')}`;
const lookWin = (now: number) => `l:${dayKey(now)}`;

/** Linhas alteradas por uma instrução do batch (D1: `meta.changes`; dublê: `changes`). */
function changesOf(r: unknown): number {
  const o = r as { meta?: { changes?: number }; changes?: number };
  return Number(o?.meta?.changes ?? o?.changes ?? 0);
}

export interface SignupCaps { daily: number; netHourly: number }
export type SignupResult = 'ok' | 'taken' | 'paused' | 'daily_cap' | 'net_cap';
export interface LookCaps { accountDaily: number; globalDaily: number }
export type LookResult = { kind: 'applied'; rev: number } | { kind: 'stale'; rev: number; look: string | null } | { kind: 'account_cap' } | { kind: 'global_cap' };

export class AuthStore {
  constructor(private readonly db: D1Like) {}

  /**
   * Sessão válida (não expirada, não revogada, conta ativa), com a aparência salva.
   * 1 consulta; lê ~3 linhas (sessão, usuário, aparência) pelas chaves primárias.
   */
  async session(idHash: string, now: number): Promise<SessionUser | null> {
    const r = await this.db.prepare(
      `SELECT s.user_id AS userId, u.nickname AS nickname, s.expires_at AS expiresAt, s.last_seen_at AS lastSeenAt,
              l.look AS look, COALESCE(l.rev, 0) AS lookRev,
              EXISTS (SELECT 1 FROM flags WHERE key = 'mp_closed' AND value = '1') AS mpClosed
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
  // ---- moderação e titularidade (A0; rotas em admin.ts) ----

  /** Interruptor de emergência do multiplayer (flag `mp_closed`), sem deploy. 1 linha lida. */
  async mpClosed(): Promise<boolean> {
    const r = await this.db.prepare("SELECT EXISTS (SELECT 1 FROM flags WHERE key = 'mp_closed' AND value = '1') AS c").first<{ c: number }>();
    return !!r?.c;
  }

  /** Liga/desliga um interruptor (`signup_paused`, `mp_closed`). */
  async setFlag(key: 'signup_paused' | 'mp_closed', on: boolean, now: number): Promise<void> {
    if (on) {
      await this.db.prepare("INSERT INTO flags (key, value, updated_at) VALUES (?, '1', ?) ON CONFLICT (key) DO UPDATE SET value = '1', updated_at = excluded.updated_at")
        .bind(key, now).run();
    } else await this.db.prepare('DELETE FROM flags WHERE key = ?').bind(key).run();
  }

  async userByNick(norm: string): Promise<AdminUser | null> {
    return await this.db.prepare(`SELECT u.id AS id, u.nickname AS nickname, u.status AS status, u.created_at AS createdAt,
        u.adult_declared_at AS adultDeclaredAt, u.terms_version AS termsVersion, u.terms_accepted_at AS termsAcceptedAt,
        l.look AS look, l.updated_at AS lookUpdatedAt,
        (SELECT count(*) FROM sessions s WHERE s.user_id = u.id) AS sessions
      FROM users u LEFT JOIN looks l ON l.user_id = u.id WHERE u.nickname_norm = ?`).bind(norm).first<AdminUser>();
  }

  async setStatus(userId: string, status: 'active' | 'suspended'): Promise<void> {
    await this.db.prepare('UPDATE users SET status = ? WHERE id = ?').bind(status, userId).run();
  }

  /**
   * Exclusão da conta: sessões, identidades e aparência saem em cascata (chaves estrangeiras).
   * `RETURNING` e não `changes`: no D1 real, `changes` soma as linhas da cascata.
   */
  async deleteUser(userId: string): Promise<boolean> {
    return (await this.db.prepare('DELETE FROM users WHERE id = ? RETURNING id').bind(userId).first()) !== null;
  }

  async revokeAll(userId: string, now: number): Promise<number> {
    const r = await this.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, userId).run();
    return r.meta?.changes ?? 0;
  }

  /**
   * Cadastro atômico. Uma transação: o usuário só é inserido se o interruptor estiver desligado e
   * as cotas do dia e da rede/hora estiverem abaixo do teto; sessão, aparência e contadores só são
   * gravados se o usuário foi inserido. Nickname repetido → UNIQUE falha → nada é gravado.
   * Grava (sucesso): users 2 (linha + UNIQUE), sessions 2 (linha + índice user), looks 0–1,
   * contadores 2, exclusão de janelas encerradas (amortizada ≈ 1). Recusa por cota: 0 gravações
   * e 1 consulta extra (≤ 3 linhas) só para dizer qual cota.
   */
  async createUser(u: {
    id: string; nickname: string; norm: string; idHash: string; now: number; ttlMs: number; net: string; look: string | null; caps: SignupCaps;
  }): Promise<SignupResult> {
    const { id, nickname, norm, idHash, now, ttlMs, net, look, caps } = u;
    const userExists = 'EXISTS (SELECT 1 FROM users WHERE id = ?)';
    const stmts = [
      this.db.prepare(`INSERT INTO users (id, nickname, nickname_norm, status, adult_declared_at, terms_version, terms_accepted_at, created_at)
                       SELECT ?, ?, ?, 'active', ?, ?, ?, ?
                        WHERE NOT EXISTS (SELECT 1 FROM flags WHERE key = 'signup_paused' AND value = '1')
                          AND COALESCE((SELECT n FROM counters WHERE win = ? AND net = '*'), 0) < ?
                          AND COALESCE((SELECT n FROM counters WHERE win = ? AND net = ?), 0) < ?`)
        .bind(id, nickname, norm, now, TERMS_VERSION, now, now, dayWin(now), caps.daily, hourWin(now), net, caps.netHourly),
      this.db.prepare(`INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at) SELECT ?, ?, ?, ?, ? WHERE ${userExists}`)
        .bind(idHash, id, now, now + ttlMs, now, id),
      ...(look ? [this.db.prepare(`INSERT INTO looks (user_id, look, updated_at, rev, day, n) SELECT ?, ?, ?, 0, '', 0 WHERE ${userExists}`).bind(id, look, now, id)] : []),
      this.db.prepare(`INSERT INTO counters (win, net, n) SELECT ?, '*', 1 WHERE ${userExists} ON CONFLICT (win, net) DO UPDATE SET n = n + 1`).bind(dayWin(now), id),
      this.db.prepare(`INSERT INTO counters (win, net, n) SELECT ?, ?, 1 WHERE ${userExists} ON CONFLICT (win, net) DO UPDATE SET n = n + 1`).bind(hourWin(now), net, id),
      // janelas encerradas: dia com mais de 2 dias, rede com mais de 2 horas, aparência com mais de 2 dias
      this.db.prepare("DELETE FROM counters WHERE (win LIKE 'd:%' AND win < ?) OR (win LIKE 'h:%' AND win < ?) OR (win LIKE 'l:%' AND win < ?)")
        .bind(dayWin(now - 2 * 86400_000), hourWin(now - 2 * 3600_000), lookWin(now - 2 * 86400_000)),
    ];
    let results: unknown[];
    try {
      results = await this.db.batch(stmts);
    } catch (e) {
      if (isUniqueViolation(e)) return 'taken';
      throw e;
    }
    if (changesOf(results[0]) === 1) return 'ok';
    // recusado por cota: qual delas (só para a mensagem; a garantia já foi aplicada acima)
    const r = await this.db.prepare(`SELECT EXISTS (SELECT 1 FROM flags WHERE key = 'signup_paused' AND value = '1') AS paused,
        COALESCE((SELECT n FROM counters WHERE win = ? AND net = '*'), 0) AS day,
        COALESCE((SELECT n FROM counters WHERE win = ? AND net = ?), 0) AS netHour`)
      .bind(dayWin(now), hourWin(now), net).first<{ paused: number; day: number; netHour: number }>();
    if (r?.paused) return 'paused';
    if ((r?.day ?? 0) >= caps.daily) return 'daily_cap';
    return 'net_cap';
  }

  /**
   * Aparência, atômica: grava só se `rev` for maior que a salva (nunca volta para uma versão
   * antiga), se a conta não passou do teto do dia e se a cota global do dia não acabou; o
   * contador global só sobe se a linha foi gravada pela instrução anterior (`changes()`).
   * Grava (aplicada): looks 1 (PK sem índice extra) + contador global 1. Recusada: 0 gravações e
   * 1 consulta (1 linha) para devolver a revisão atual.
   */
  async saveLook(userId: string, look: string, rev: number, now: number, caps: LookCaps): Promise<LookResult> {
    const day = dayKey(now);
    const results = await this.db.batch([
      this.db.prepare(`INSERT INTO looks (user_id, look, updated_at, rev, day, n)
                       SELECT ?, ?, ?, ?, ?, 1
                        WHERE COALESCE((SELECT n FROM counters WHERE win = ? AND net = '*'), 0) < ?
                       ON CONFLICT (user_id) DO UPDATE SET look = excluded.look, updated_at = excluded.updated_at, rev = excluded.rev,
                          n = CASE WHEN looks.day = excluded.day THEN looks.n + 1 ELSE 1 END, day = excluded.day
                        WHERE excluded.rev > looks.rev AND (looks.day <> excluded.day OR looks.n < ?)`)
        .bind(userId, look, now, rev, day, lookWin(now), caps.globalDaily, caps.accountDaily),
      // changes(): linhas alteradas pela instrução anterior (a gravação acima), na mesma transação
      this.db.prepare(`INSERT INTO counters (win, net, n) SELECT ?, '*', 1 WHERE changes() = 1
                       ON CONFLICT (win, net) DO UPDATE SET n = n + 1`)
        .bind(lookWin(now)),
    ]);
    if (changesOf(results[0]) === 1) return { kind: 'applied', rev };
    const cur = await this.db.prepare(`SELECT l.look AS look, l.rev AS rev, l.day AS day, l.n AS n,
        COALESCE((SELECT n FROM counters WHERE win = ? AND net = '*'), 0) AS g
        FROM (SELECT 1) LEFT JOIN looks l ON l.user_id = ?`).bind(lookWin(now), userId)
      .first<{ look: string | null; rev: number | null; day: string | null; n: number | null; g: number }>();
    if (cur?.rev !== null && cur?.rev !== undefined && rev <= cur.rev) return { kind: 'stale', rev: cur.rev, look: cur.look };
    if ((cur?.g ?? 0) >= caps.globalDaily) return { kind: 'global_cap' };
    return { kind: 'account_cap' };
  }
}
