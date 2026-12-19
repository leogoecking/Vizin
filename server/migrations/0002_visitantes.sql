-- Sessões temporárias de visitantes. Nenhum nickname é reservado no D1.
-- As contas existentes pertencem ao proprietário e foram usadas apenas para testes.
DELETE FROM users;

CREATE TABLE guest_sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER,
  suspended_at INTEGER,
  adult_declared_at INTEGER NOT NULL,
  terms_version TEXT NOT NULL,
  terms_accepted_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX guest_sessions_expiry ON guest_sessions (expires_at);
