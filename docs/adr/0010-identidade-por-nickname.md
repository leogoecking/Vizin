# ADR-0010 — Identidade experimental por nickname, sessão opaca no D1 e OIDC como vinculação futura

> **P1.2b:** as decisões sobre entrada e persistência de visitantes deste registro foram parcialmente substituídas pelo [acesso como visitante](../a0-alpha-experimental.md#acesso-temporário-como-visitante). O texto abaixo preserva a decisão histórica.

**Situação:** Aceita (decisões do proprietário, 2026-12-06) · **Fase:** P1.2a · **Substitui parcialmente:** [ADR-0006](0006-autenticacao-oauth-sem-senhas.md) (login social obrigatório e lista de convidados) · **Revisa:** RF-01, RF-03 e RF-06 do [PRD](../prd.md)

## Contexto

A ADR-0006 previa login social obrigatório (OAuth/OIDC) e uma lista de convidados na alpha. O proprietário decidiu reduzir o atrito de entrada:
- entrada inicial **apenas por nickname**;
- **sem** código de convite, e-mail, senha ou OAuth obrigatório;
- **Google OIDC** como futura opção de **vinculação** de conta;
- **Cloudflare D1** como banco principal;
- infraestrutura **exclusivamente gratuita**.

Sem provedor externo, a identidade deixa de ter âncora fora da Vizin. Ela passa a ser a **sessão deste navegador**.

## Decisão

1. **Conta = id interno + nickname.**
   - O id é gerado no servidor: `u_` + 26 caracteres base32 (128 bits aleatórios). Não deriva do nickname nem do IP.
   - O nickname é único pela **forma canônica**: NFKD, sem diacríticos, minúsculas, `_ . -` unificados. A garantia é `UNIQUE` em `users.nickname_norm`, então a corrida entre cadastros é resolvida pelo banco.
   - Alfabeto: só escrita latina e dígitos 0-9, de 3 a 20 caracteres, sem caracteres de compatibilidade e com uma lista de reservados (`src/account/nickname.ts`, compartilhado entre cliente e servidor).
2. **Sessão opaca:**
   - o token tem 256 bits e vai no cookie `__Host-vz_session; Path=/; Secure; HttpOnly; SameSite=Lax`;
   - no D1 fica só o **SHA-256** do token;
   - a expiração é de 30 dias deslizantes, com no máximo 1 gravação de renovação por dia;
   - a revogação é por linha (`revoked_at`). O logout fecha a conexão na sala por RPC (código 4003);
   - conta suspensa (`users.status`) não autentica.
3. **Recuperação automática no mesmo navegador:**
   - `GET /api/session` devolve a identidade e a aparência salva;
   - a aparência só é gravada no D1 ao salvar no editor (`PUT /api/look`, saneada no servidor). Vence a revisão maior, então uma versão antiga nunca sobrescreve a mais nova. O cliente só diz "salvo na conta" depois da confirmação e guarda a alteração no navegador até lá. Nada do tempo real grava no D1.
4. **Vinculação futura:**
   - a tabela `identities (provider, subject) → user_id` existe e fica vazia;
   - vincular o Google acrescenta uma linha e **preserva o `users.id`**. Amizades, aparência e moderação continuam ligadas ao mesmo id;
   - o checklist de OIDC da [segurança §2](../security-and-safety.md#2-autenticação) continua valendo para essa etapa.
5. **Admissão:**
   - com `AUTH_MODE=session`, o WebSocket só aceita a sessão do cookie e o `Origin` permitido;
   - o token manual da P1.0 é **recusado** nesse modo, sem caminho alternativo;
   - sem D1 ou sem `AUTH_SECRET`, a resposta é 503 (falha fechada).
6. **Cadastro público desabilitado por padrão** (`SIGNUP_ENABLED` ≠ `"1"`), até a homologação e a aprovação das condições de abertura. Há também um interruptor de emergência sem deploy: a linha `flags.signup_paused = '1'` no D1.
7. **Proteção sem custo pago,** descrita em detalhe na [P1.2a §5](../p1.2a-identidade-acesso.md#5-proteção-contra-abuso):
   - **garantias globais, atômicas no D1** (na mesma transação da gravação): interruptor, 200 cadastros/dia, 30 por rede/hora, 50 salvamentos de aparência por conta/dia e 10.000 no total/dia;
   - *token buckets* em memória por rede e por sessão, aplicados **antes** de qualquer consulta ao D1, com cache negativo de cookies desconhecidos. São best-effort por isolate, não garantia contra ataque distribuído;
   - bloqueio temporário proporcional;
   - suspeita por falhas de cadastro → Turnstile, se configurado, com conferência de `hostname` e `action`.

## Alternativas

| Alternativa | Por que não agora |
|---|---|
| Manter OAuth obrigatório (ADR-0006) | Decisão do proprietário: atrito de entrada. O OIDC volta como vinculação opcional |
| Convite de uso único | Decisão do proprietário: sem convite |
| Conta anônima só no `localStorage`, sem servidor | Sem unicidade, revogação nem moderação; o id seria controlado pelo cliente |
| JWT sem estado no cookie | Revogação difícil (ADR-0006) |
| Rate Limiting binding da Cloudflare | Não documentado como gratuito, contagem por localidade e a doc desaconselha chave por IP. Os buckets em memória mais os tetos no D1 bastam para a alpha |

## Consequências

- **Sem recuperação de conta.** Limpar os dados do navegador, trocar de aparelho ou sair perde o nickname para sempre. Por isso a interface **não oferece "Sair"** nesta fase; a API existe (`DELETE /api/session`). A recuperação vem com a vinculação OIDC.
- **Sem âncora externa, o banimento é contornável:** basta outro navegador e outro nickname. Isso é mitigado com tetos de cadastro por rede e por dia, Turnstile sob suspeita, suspensão por conta e o cadastro fechado até a homologação.
- **Moderação, exportação e exclusão de dados (LGPD) e verificação de idade** continuam pendentes e documentadas na [P1.2a §8](../p1.2a-identidade-acesso.md#8-limitações-documentadas).
- **O staging continua no modo token** até o proprietário criar o D1 remoto e definir `AUTH_SECRET` (procedimento na P1.2a §9). Nada disso foi feito nesta fase.
