# ADR-0006 — Autenticação por OAuth/OIDC, sem senhas próprias, sessão opaca em cookie

> **P1.2b:** as decisões sobre entrada e persistência de visitantes deste registro foram parcialmente substituídas pelo [acesso como visitante](../a0-alpha-experimental.md#acesso-temporário-como-visitante). O texto abaixo preserva a decisão histórica.

**Situação:** Parcialmente substituída pela [ADR-0010](0010-identidade-por-nickname.md) (2026-12-06) · **Data:** 2026-12-05 · **Fase:** P0.5

> **P1.2a:** o proprietário decidiu entrar só por nickname, sem convite, e-mail, senha ou OAuth obrigatório. O **login social obrigatório** e a **lista de convidados** desta ADR não valem mais. O Google OIDC passa a ser **vinculação futura** de uma conta existente: o fluxo e o checklist abaixo continuam valendo para essa etapa. A **sessão opaca** (256 bits, SHA-256 no D1, cookie `__Host-vz_session`, 30 dias deslizantes, revogação) e as regras de WebSocket e CSRF **foram implementadas como descritas**. O Turnstile passa a ser acionado por suspeita, não em todo cadastro.

## Contexto

A Vizin precisa de identidade estável para três coisas:
- amizades;
- moderação, incluindo banimento que não se contorna criando outra conta na hora;
- persistência da aparência.

Armazenar senhas traz um custo de segurança desproporcional: *hashing* (o Argon2 caberia mal nos 10 ms de CPU do Worker Free), recuperação de conta por e-mail (serviço externo) e risco de vazamento.

## Decisão

- **Login social OAuth 2.0 / OpenID Connect,** com *authorization code* + **PKCE** + `state` + `nonce`.
- **Provedores candidatos:** Google (OIDC) e Discord (OAuth 2.0, comum no público gamer brasileiro). **A escolha final é decisão do proprietário.**
- **Biblioteca:** um cliente OAuth pequeno e auditável, compatível com Workers, ou implementação própria mínima (são dois *endpoints*).
  - Uma biblioteca de terceiros é uma **dependência nova e precisa de aprovação**.
  - A implementação própria segue o checklist da [segurança §2](../security-and-safety.md#2-autenticação).
- **O que se guarda do provedor:**
  - `provider` + `subject` (o identificador estável);
  - e-mail, **só se** for necessário para contato. Por minimização de dados, o padrão é **não guardar**.

  O nome de exibição na Vizin é escolhido pelo usuário, não importado do provedor.
- **Sessão:**
  - token aleatório de 256 bits;
  - no D1 fica só o **SHA-256** do token, com `user_id`, `created_at`, `expires_at` (30 dias, renovável), `last_seen_at` e `revoked_at`;
  - o cliente recebe um cookie `__Host-vz_session` (`Secure; HttpOnly; SameSite=Lax; Path=/`).
- **WebSocket:**
  - mesma origem, então o cookie vai no *upgrade*;
  - o Worker valida a sessão **e** o cabeçalho `Origin` (lista de permissão), o que impede *cross-site WebSocket hijacking*;
  - só depois encaminha ao DO com a identidade num cabeçalho interno;
  - a revogação de sessão notifica as salas onde o usuário está (RPC), que fecham com 4003.
- **CSRF na API:** `SameSite=Lax` + verificação de `Origin` em métodos que alteram estado + corpo JSON obrigatório (`Content-Type: application/json`).
- **Turnstile** no primeiro login (criação de conta) e após falhas repetidas.
- **Alpha:** lista de permissão por `provider:subject` ou por convite de uso único.

## Alternativas

| Alternativa | Por que não |
|---|---|
| E-mail + senha próprios | Armazenamento de senhas, recuperação, custo de CPU |
| *Magic link* por e-mail | Exige um serviço de e-mail (franquias pequenas, entregabilidade); fica como opção futura |
| JWT sem estado | Revogação difícil, que é crítica para moderação; o token opaco com *lookup* no D1 custa 1 leitura |
| Cloudflare Access para usuários finais | Pensado para equipes; o Zero Trust gratuito tem limite de usuários. **Adequado para o painel administrativo** ([segurança §13](../security-and-safety.md#13-procedimentos-administrativos-auditáveis)) |
| Contas anônimas/convidado no multiplayer | Custo e abuso sem identidade; o modo visitante fica **offline** (o protótipo atual) |

## Consequências

- **Dependência dos provedores:** se um provedor cair, o login por ele cai. Ter dois provedores reduz o risco.
- **Uma pessoa pode ter contas em dois provedores.** Vincular identidades a uma conta fica fora do MVP.
- **Banimento por conta é contornável** com uma nova conta no provedor. Isso é mitigado com Turnstile, idade mínima da conta do provedor quando disponível (não garantido), sinais de abuso e lista de permissão na alpha. Banir por IP é frágil (CGNAT, comum no Brasil) e só serve como medida temporária.
