-- P1.2a — Identidade e acesso simplificado (ADR-0010). D1 (SQLite). Aplicar com:
--   npx wrangler d1 migrations apply vizin-dev --local      (desenvolvimento)
-- Regras: tempos em ms Unix (INTEGER); ids gerados no servidor; nada derivado de IP fica ligado a
-- uma conta. Expansão só por migrations novas (RNF-14), nunca alteração manual.

-- Conta. O id é aleatório (u_ + 26 caracteres base32), independente do nickname e do IP: é a
-- chave estável que uma vinculação OAuth futura (identities) preserva.
CREATE TABLE users (
  id                TEXT PRIMARY KEY,
  nickname          TEXT NOT NULL,                -- como a pessoa escreveu (NFC), para exibição
  nickname_norm     TEXT NOT NULL UNIQUE,         -- forma canônica: unicidade garantida pelo banco
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  adult_declared_at INTEGER NOT NULL,             -- declaração de 18+ (ADR-0008); sem data de nascimento
  terms_version     TEXT NOT NULL,
  terms_accepted_at INTEGER NOT NULL,
  created_at        INTEGER NOT NULL
) STRICT;

-- Vinculações futuras (Google OIDC: provider = 'google', subject = sub). Vazia na P1.2a.
CREATE TABLE identities (
  provider   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
) STRICT, WITHOUT ROWID;
CREATE INDEX identities_user ON identities (user_id);

-- Sessão opaca: só o SHA-256 (hex) do token de 256 bits; o token existe apenas no cookie.
CREATE TABLE sessions (
  id_hash      TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,                  -- deslizante (renovada no máx. 1×/dia)
  last_seen_at INTEGER NOT NULL,
  revoked_at   INTEGER                            -- logout / "sair de todos" / moderação
) STRICT, WITHOUT ROWID;
CREATE INDEX sessions_user ON sessions (user_id);

-- Aparência salva (JSON saneado por sanitizeLook no servidor). Vence a revisão maior (`rev`, dada
-- pelo cliente e crescente): uma gravação atrasada nunca sobrescreve uma mais nova. `day`/`n`:
-- salvamentos da conta no dia (UTC), teto por conta aplicado na mesma instrução da gravação.
CREATE TABLE looks (
  user_id    TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  look       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  rev        INTEGER NOT NULL DEFAULT 0,
  day        TEXT NOT NULL DEFAULT '',
  n          INTEGER NOT NULL DEFAULT 0
) STRICT, WITHOUT ROWID;

-- Cotas por janela, conferidas e incrementadas na mesma transação da gravação que limitam:
--   'd:AAAAMMDD'   net='*'   cadastros do dia (global)
--   'h:AAAAMMDDHH' net=<rede> cadastros da rede na hora (HMAC truncado do IP; IPv6 por /64)
--   'l:AAAAMMDD'   net='*'   salvamentos de aparência do dia (global)
-- Só contagem, sem ligação com a conta; janelas encerradas são apagadas no próprio cadastro.
CREATE TABLE counters (
  win TEXT NOT NULL,
  net TEXT NOT NULL,
  n   INTEGER NOT NULL,
  PRIMARY KEY (win, net)
) STRICT, WITHOUT ROWID;

-- Interruptores operacionais sem deploy (ex.: 'signup_paused' = '1'). Ver docs/p1.2a-identidade.md.
CREATE TABLE flags (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
