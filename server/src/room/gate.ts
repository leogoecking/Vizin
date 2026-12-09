// Portão de admissão da sala (A0). O Worker confere a sessão e os interruptores no D1 ANTES de
// encaminhar o upgrade; entre essa leitura e a chegada do upgrade ao RoomDO, a moderação pode ter
// agido (suspender, excluir, fechar o multiplayer) e o /revoke ou /close-all já ter rodado — sem
// conexão para fechar. Sem este portão, o upgrade atrasado era aceito (corrida comprovada na
// integração). O RoomDO guarda o bloqueio no próprio SQLite e o confere em cada upgrade: como o
// objeto processa um pedido por vez e o SQLite é síncrono, bloquear + fechar é atômico em
// relação às admissões, e um upgrade que chegue depois é recusado.
//
// Ordem das operações (admin.ts): para fechar, primeiro o D1 (Worker deixa de admitir), depois a
// sala (bloqueia e fecha). Para reabrir, primeiro a sala, depois o D1. Qualquer falha no meio
// deixa o sistema no lado fechado, e repetir a operação é seguro (tudo idempotente).

/** Subconjunto de `ctx.storage.sql` usado aqui (testável com node:sqlite). */
export interface SqlLike { exec(query: string, ...bindings: unknown[]): { toArray(): unknown[] } }

export class AdmissionGate {
  constructor(private readonly sql: SqlLike) {
    sql.exec('CREATE TABLE IF NOT EXISTS gate_deny (user TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS gate_flags (key TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  }

  /** Suspensão/exclusão: nenhum upgrade deste usuário entra até `allow`. */
  deny(user: string, now: number): void {
    this.sql.exec('INSERT INTO gate_deny (user, at) VALUES (?, ?) ON CONFLICT (user) DO UPDATE SET at = excluded.at', user, now);
  }
  allow(user: string): void { this.sql.exec('DELETE FROM gate_deny WHERE user = ?', user); }
  denied(user: string): boolean { return this.sql.exec('SELECT 1 FROM gate_deny WHERE user = ?', user).toArray().length > 0; }

  /** Interruptor de emergência: nenhum upgrade entra até `open`. */
  close(now: number): void {
    this.sql.exec("INSERT INTO gate_flags (key, at) VALUES ('mp_closed', ?) ON CONFLICT (key) DO UPDATE SET at = excluded.at", now);
  }
  open(): void { this.sql.exec("DELETE FROM gate_flags WHERE key = 'mp_closed'"); }
  closed(): boolean { return this.sql.exec("SELECT 1 FROM gate_flags WHERE key = 'mp_closed'").toArray().length > 0; }

  /** Veredito do upgrade: null = pode entrar. */
  check(user: string): 'budget_closed' | 'denied' | null {
    if (this.closed()) return 'budget_closed';
    if (this.denied(user)) return 'denied';
    return null;
  }
}
