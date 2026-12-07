# ADR-0007 — Camadas de persistência: D1, SQLite do DO, anexo do WebSocket e memória

**Situação:** Proposta · **Data:** 2026-12-05 · **Revisão 1.1:** 2026-12-06 (marco de idempotência, custos por conexão e índices) · **Revisão 1.2:** 2026-12-06 (P1.2a: primeiras tabelas do D1) · **Revisão 1.3:** 2026-12-07 (P1.3a: chat) · **Fase:** P0.5

> **P1.2a:** a migration `server/migrations/0001_identidade.sql` criou `users`, `identities`, `sessions` e `looks`, além de `counters` (cotas por janela conferidas na mesma transação: cadastros por dia e por rede/hora, com a rede em HMAC, e salvamentos de aparência por dia) e `flags` (interruptores sem deploy). A aparência vai ao D1 só quando a pessoa salva no editor; nada do tempo real grava no D1. O custo real por operação está no [orçamento](../infrastructure-budget.md), seção Identidade (P1.2a).
>
> **P1.3a ([registro](../p1.3a-chat-publico.md)):** o chat recente do próprio usuário fica no anexo com teto de **20 mensagens / 2.400 unidades UTF-16** (não ~40: com emojis compostos, 40 × 200 grafemas poderia passar dos 16 KB). Ao fechar a conexão, vai na coluna `chat` da **mesma linha** do marco em `marks` (sem gravação extra). A retenção de 72 h é aplicada **sem alarme**: cada gravação de marco apaga antes os marcos vencidos (5 min sem chat, 72 h com chat). Uma sala sem novas conexões guarda as linhas antigas até a próxima gravação — aceito, porque a sala é a única leitora e o custo é zero. Nada vai ao D1 por mensagem. `recentChat()` reúne anexos + SQLite (15 min, até 50) para o contexto de denúncia da P1.4.

## Decisão

| Camada | Duração | Conteúdo | Custo |
|---|---|---|---|
| **Memória do DO** | Até hibernar (~10 s sem eventos) | Índices derivados (ocupação de assentos, mapa de colisão da sala construído com `buildRoom`), cache de bloqueios | Zero; reconstruída no construtor |
| **Anexo do WebSocket** (≤ 16 KB) | Enquanto a conexão existir; sobrevive à hibernação | Identidade verificada, nome, aparência, movimento (âncora, intenção ou caminho, `t0`), crédito de correção, assento, *buckets* de limite, marco de idempotência `{cs, lastQ}`, **chat recente do próprio usuário** (até ~40 mensagens) | Zero em linhas; CPU de serialização |
| **SQLite do DO** | Persistente, por sala | Chat da sala e marco de idempotência `{cs, lastQ}` **ao fechar cada conexão**, na mesma linha (chat: retenção de 72 h; marco: consultado por 5 min), silenciamentos e expulsões temporárias da sala | Linhas gravadas: 2 por conexão (gravação + exclusão), × índice |
| **D1** | Persistente, global | Usuários, identidades, sessões (*hash*), aparência salva, amizades, bloqueios, denúncias com contexto, ações de moderação, auditoria, `usage_daily`, presença, registros de acesso (se exigidos) | 3 gravações por sessão + 3 por conexão, × índice ([orçamento §2.2](../infrastructure-budget.md#22-mensagens-duração-e-gravações)) |

**Concorrência:**
- **Dentro da sala:** o DO é *single-threaded*. Ler, validar e alterar o estado da sala acontece **sem `await` no meio**, sobre memória e anexos. Assim nenhum evento intercala.
  - Assento: o primeiro `sit` processado vence; o segundo recebe `error: seat_taken`.
  - I/O assíncrono (D1) acontece fora dessa seção, só na conexão e em ações de moderação.
- **D1:**
  - **Amizades:** par ordenado único `(min(a,b), max(a,b))`. Pedidos cruzados simultâneos viram amizade aceita, porque o *upsert* verifica o pedido inverso na mesma transação (`db.batch`).
  - **Aparência:** última gravação vence, com `updated_at`. O servidor da sala só aceita aparências que passam por `sanitizeLook`.
  - **Moderação:** ações são linhas novas, nunca *update*. O estado efetivo é derivado (o banimento mais recente e não revogado).
- **Entre sala e D1:**
  - o bloqueio feito via API é gravado no D1 e o Worker notifica a sala por RPC (1 requisição de DO), que atualiza o cache;
  - se a notificação falhar, o bloqueio vale na próxima conexão. O filtro de chat no cliente também aplica a lista local.

**Chat e moderação:** a gravação por mensagem foi **descartada**, porque estoura as gravações diárias com 100 pessoas ([orçamento §3](../infrastructure-budget.md#3-cenários-10-20-30-50-e-100-simultâneos)). Ao denunciar, a sala reúne as mensagens recentes de todos os anexos e do SQLite e grava o contexto da denúncia no D1. Perdas aceitas, porque nenhum *hook* roda nesses casos:
- o chat do último minuto quando a plataforma derruba a sala num deploy;
- a sala inteira quando ela é despejada da memória.

## Consequências

- **Esquema do D1 versionado por *migrations*** (`server/migrations/NNNN_*.sql`), aplicadas pelo Wrangler. Nunca há alteração manual em produção.
- **Retenção aplicada por um alarme da sala** (chat) e por um *cron trigger* diário (D1). Exclusões contam como gravações e estão no orçamento.
- **Backup:** o D1 tem *Time Travel* de 7 dias no Free; o SQLite do DO tem PITR. Exportação periódica do D1 (`wrangler d1 export`) fica a cargo do operador, porque guarda dados pessoais e exige cuidado no armazenamento.
