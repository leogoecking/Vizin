# Staging na Cloudflare: homologação do proprietário (P1.0)

- Tipo: **STAGING (Cloudflare)**, `https://colai.vizin.workers.dev` (Worker `colai`, Durable Object `RoomDO`), plano **Workers Free**.
- Data: 2026-12-06, após o merge do PR #9 (protocolo v2).
- Origem: **informado pelo proprietário**, a partir do painel da Cloudflare, dos Workers Logs, do `curl` e do uso nos navegadores. Não há capturas de tela anexadas; os números abaixo foram transcritos do relato.

## Painel (Workers & Pages → colai → Metrics)

| Grandeza | Valor | Observação |
|---|---|---|
| CPU por invocação p50 | **0,64 ms** | Limite do plano gratuito: 10 ms por invocação |
| CPU por invocação p99 | **1,51 ms** | |
| Duração faturável acumulada | **3,17 GB-s** | Acumulado no período da homologação; o recorte exato (quais rodadas entram) não foi registrado. Franquia: 13.000 GB-s/dia |
| Painel de faturamento | **sem confirmação específica** de uso dos Workers | Pendente: conferir no faturamento que o uso aparece e continua em US$ 0 |

## Workers Logs

- Evento `room_wake` com **dois sockets** conectados: a sala foi reconstruída (hibernação ou despejo) depois de um período ocioso, com os dois jogadores ainda conectados, e voltou a responder.
- Não foram registradas a duração zero durante a ociosidade nem a ausência de invocações nos *pings* (auto-resposta).

## Admissão negativa (`curl` contra o staging)

| Caso (contrato do Worker, `server/src/worker.ts`) | Esperado | Obtido |
|---|---|---|
| Sem *upgrade* WebSocket | 426 | **426** |
| `Origin` fora da lista | 403 | **403** |
| Sem token | 401 | **401** |
| Token inválido | 401 | **401** |

A contagem de "requisições de DO" antes e depois desses casos não foi registrada. Por isso a recusa **sem acordar o DO** continua comprovada só no ambiente local.

## Jogabilidade (dois navegadores)

- WASD e mouse **homologados pelo proprietário** depois do PR #9.
- Reconexão automática **com preservação de posição**.
- Rede: não foi registrado que os dois navegadores estavam em **redes diferentes**. Esse critério continua pendente.

## Cargas

Ver `load-staging-10bots-15min.{md,json}` e `load-staging-30bots-15min.{md,json}`. São relatórios do `npm run net:load` contra o staging; não contêm tokens.
