// Dublê do D1 sobre node:sqlite (embutido no Node, sem dependência). Mesma API mínima usada pelo
// AuthStore (prepare/bind/first/all/run, batch transacional) e o mesmo esquema: aplica as
// migrations de server/migrations. Conta linhas gravadas por comando para conferir o orçamento.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { D1Like, D1Stmt } from '../../server/src/auth/store';

const MIGRATIONS = join(import.meta.dirname, '../../server/migrations');

export class SqliteD1 implements D1Like {
  readonly db = new DatabaseSync(':memory:');
  /** Comandos executados (para medir consultas por pedido). */
  queries = 0;
  /** Atraso artificial por comando (simula I/O e intercala pedidos concorrentes). */
  delay = 0;
  /** Gancho antes de cada batch (reproduz mudanças entre a checagem e a gravação). */
  beforeBatch: (() => void) | null = null;
  constructor() {
    this.db.exec('PRAGMA foreign_keys = ON');
    for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) this.db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  private async tick() { this.queries++; if (this.delay) await new Promise((r) => setTimeout(r, this.delay)); }
  prepare(sql: string): D1Stmt {
    const self = this;
    let args: unknown[] = [];
    const st: D1Stmt & { exec(): { changes: number } } = {
      bind(...v: unknown[]) { args = v; return st; },
      async first<T>() { await self.tick(); return (self.db.prepare(sql).get(...(args as never[])) as T) ?? null; },
      async all<T>() { await self.tick(); return { results: self.db.prepare(sql).all(...(args as never[])) as T[] }; },
      async run() { await self.tick(); return { meta: { changes: Number(st.exec().changes) } }; },
      exec() { const r = self.db.prepare(sql).run(...(args as never[])); return { changes: Number(r.changes) }; },
    };
    return st;
  }
  async batch(stmts: D1Stmt[]): Promise<unknown[]> {
    await this.tick();
    this.beforeBatch?.();
    this.db.exec('BEGIN');
    try {
      const out = stmts.map((s) => (s as unknown as { exec(): unknown }).exec());
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  count(table: string): number { return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n); }
}

/** Converte uma sessão sintética em conta legada para testar compatibilidade das rotas antigas. */
export async function legacyAccountFixture(db: SqliteD1, response: Response): Promise<void> {
  if (response.status !== 201) return;
  const body = await response.clone().json() as { user: { id: string; nickname: string } };
  const { normalizeNick } = await import('../../src/account/nickname');
  const row = db.db.prepare('SELECT * FROM guest_sessions WHERE user_id = ?').get(body.user.id) as Record<string, string | number> | undefined;
  if (!row) throw new Error('sessão de teste ausente');
  db.db.prepare(`INSERT INTO users (id, nickname, nickname_norm, status, adult_declared_at, terms_version, terms_accepted_at, created_at)
    VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`).run(body.user.id, body.user.nickname, normalizeNick(body.user.nickname), row.adult_declared_at, row.terms_version, row.terms_accepted_at, row.created_at);
  db.db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
    .run(row.id_hash, body.user.id, row.created_at, row.expires_at, row.last_seen_at);
  db.db.prepare('DELETE FROM guest_sessions WHERE user_id = ?').run(body.user.id);
}
