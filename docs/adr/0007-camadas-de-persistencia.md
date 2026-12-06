# ADR-0007 — Camadas de persistência: D1, SQLite do DO, anexo do WebSocket e memória

**Situação:** Proposta · **Data:** 2026-12-05 · **Fase:** P0.5

## Decisão

| Camada | Duração | Conteúdo | Custo |
|---|---|---|---|
| **Memória do DO** | Até hibernar (~10 s sem eventos) | Índices derivados (ocupação de assentos, mapa de colisão da sala construído com `buildRoom`), cache de bloqueios | Zero; reconstruída no construtor |
| **Anexo do WebSocket** (≤ 16 KB) | Enquanto a conexão existir; sobrevive à hibernação | Identidade verificada, nome, aparência, movimento, assento, *buckets* de limite, últimos *nonces*, **chat recente do próprio usuário** (até ~40 mensagens) | Zero em linhas; CPU de serialização |
| **SQLite do DO** | Persistente, por sala | Chat da sala **ao fechar cada conexão** (retenção curta), silenciamentos e expulsões temporárias da sala, contadores de uso do dia | Linhas gravadas: ~3 por conexão |
| **D1** | Persistente, global | Usuários, identidades, sessões (*hash*), aparência salva, amizades, bloqueios, denúncias com contexto, ações de moderação, auditoria, `usage_daily`, registros de acesso (se exigidos) | ~4 gravações por sessão |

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
