# ADR-0002 — Cloudflare Workers, Static Assets, Durable Objects (SQLite) e D1 no plano gratuito

**Situação:** Proposta (GO com ressalvas da P1.0 registrado abaixo; a aceitação formal fica com o proprietário, e o D1 ainda não foi exercitado) · **Data:** 2026-12-05 · **Fase:** P0.5

> **Decisão do proprietário no encerramento da P1.0 (2026-12-06): GO com ressalvas.** A stack foi publicada em staging (`colai.vizin.workers.dev`, plano Free). Lá houve cargas de 10 e 30 bots × 15 min sem desconexões, recusas ou `rate_limited`, CPU p50 0,64 ms e p99 1,51 ms, e consumo de 34,92% das requisições de DO para 30 jogadores × 12 h. Ressalvas:
> - latência p95 de 176–179 ms, acima da meta de 150 ms;
> - erro máximo de posição e uma parada falsa em staging;
> - faturamento sem confirmação específica;
> - cenários sem evidência suficiente (redes diferentes, hibernação com duração, negativos contra staging).
>
> Detalhes em [p1.0-multiplayer-poc.md §7 e §10](../p1.0-multiplayer-poc.md#7-recomendação-go-com-ressalvas). O plano continua gratuito, com capacidade padrão de 25 por sala.

## Contexto

A Vizin precisa de:
- conexões persistentes de baixa latência no Brasil;
- estado compartilhado por sala;
- contas e dados persistentes.

Tudo isso com **custo operacional zero**: sem VPS e sem serviços pagos. O orçamento está em [infrastructure-budget.md](../infrastructure-budget.md).

## Decisão

Um único Worker, no plano Workers Free:
- **Static Assets** serve o cliente compilado (`dist/`), o que é grátis e ilimitado. `run_worker_first` fica restrito a `/api/*` e `/ws/*`.
- **Worker (`fetch`)** cuida da API HTTP (sessão, perfil, amigos, moderação) e da autenticação. Ele valida a sessão **antes** de encaminhar o *upgrade* de WebSocket ao Durable Object.
- **Durable Objects com backend SQLite** (o único disponível no Free): uma classe `RoomDO` ([ADR-0003](0003-um-durable-object-por-sala.md)).
- **D1** guarda contas, identidades, sessões, aparências, amizades, bloqueios, denúncias e auditoria ([ADR-0007](0007-camadas-de-persistencia.md)).
- **Ambientes:**
  - `staging` e `production` são Workers separados, com bancos D1 separados;
  - o domínio é `*.workers.dev`, porque um domínio próprio custa dinheiro (**decisão do proprietário**).

## Alternativas

| Alternativa | Por que não agora |
|---|---|
| VPS com Node + `ws` | Custo e operação (patches, TLS, monitoramento); vetada pelo requisito |
| Supabase / Firebase Realtime | Franquias generosas, mas a lógica autoritativa ficaria no cliente ou em funções separadas da sala; *vendor lock-in* equivalente; não reaproveita o núcleo puro com a mesma naturalidade |
| PartyKit / serviços sobre DO | Camada a mais sobre o mesmo modelo; dependência adicional sem ganho para o escopo |
| WebRTC P2P | Sem autoridade, sem moderação confiável, NAT e privacidade de IP |
| Fly.io / Render gratuito | Franquias instáveis ao longo do tempo, *cold start*, exigem cartão em vários casos |

## Consequências

- **O modelo de cobrança define o design do protocolo:**
  - mensagens recebidas custam (razão 20:1) e as enviadas são grátis;
  - duração só é cobrada fora da hibernação.
- **Limite de 10 ms de CPU por requisição no Worker Free.** Validação de sessão e OAuth usam WebCrypto. O trabalho pesado vai para o DO, que tem 30 s por evento.
- **A hibernação não ocorre no ambiente local.** Os testes de custo e de hibernação exigem staging.
- **Dependência de fornecedor:** a lógica de domínio é pura e o protocolo é próprio. Migrar para outra hospedagem exige reescrever a camada de transporte e a de persistência (`server/`), não as regras.
