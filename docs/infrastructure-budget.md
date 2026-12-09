# Orçamento de infraestrutura — custo operacional zero

**P0.5 · Versão 1.1 · 2026-12-06** (revisão: [registro](p0.5-product-architecture.md#revisão-11--contratos-de-arquitetura)) · **Atualização: encerramento da P1.0 com medições de staging, 2026-12-06 (§2.4)**

Meta: operar a alpha fechada e o MVP **dentro das franquias gratuitas** da Cloudflare, sem cartão de crédito, sem plano pago e sem VPS. Este documento faz quatro coisas:
- modela o consumo de cada franquia;
- simula cenários de 10 a 100 usuários simultâneos;
- propõe limites de ocupação e de uso;
- define o comportamento quando uma franquia acaba.

> **Natureza dos números.** As franquias vêm da documentação oficial, consultada em 2026-12-05 (ver [Fontes](#10-fontes)). O consumo é uma **estimativa**: premissas de uso, tempo de CPU por mensagem e taxa de reconexão ainda não foram medidos. A prova de conceito multiplayer (P1.0, no [roadmap](roadmap.md)) existe para substituir as premissas por medições. **Nenhuma capacidade simultânea deve ser anunciada antes disso.** O desempenho gráfico da P0.1 a P0.4 (500 avatares a 60 fps) não diz nada sobre capacidade multiplayer.

Reproduzir as tabelas: `npm run budget` (modelo em [`tools/budget/model.ts`](../tools/budget/model.ts), sem dependências).

---

## 1. Franquias gratuitas (plano Workers Free)

| Serviço | Franquia diária | Ao estourar |
|---|---|---|
| **Workers**: requisições | 100.000/dia; **10 ms de CPU** por requisição; 128 MB | Erro **1027**. A rota pode falhar fechada (página de erro) ou aberta (ignora o Worker) |
| **Static Assets** | **Grátis e ilimitado**, sem custo de armazenamento | Não conta nas 100.000. Com `run_worker_first`, as rotas que passam pelo Worker recebem **429** depois do limite |
| **Durable Objects**: requisições | 100.000/dia. Contam HTTP, RPC, **conexão WebSocket** (1 cada), alarmes e **mensagens WebSocket recebidas à razão 20:1** | "further operations of that type will fail with an error" |
| **Durable Objects**: duração | 13.000 GB-s/dia. Cobra **128 MB por objeto** ativo: 1 s acordado = 0,125 GB-s, ou seja **~28,9 h de objeto acordado por dia** | Idem |
| DO: o que **não** é cobrado | Mensagens **enviadas** pelo servidor; *pings* de protocolo; **auto-respostas** (`setWebSocketAutoResponse`); objeto **hibernado** ou ocioso hibernável | — |
| **DO SQLite** | 5 M linhas lidas/dia; **100.000 linhas gravadas/dia**; 5 GB no total. Exclusão e `setAlarm()` contam como gravação | Gravação falha com `SQLITE_FULL` (armazenamento); operações do tipo falham (diário) |
| **D1** | 5 M linhas lidas/dia; 100.000 gravadas/dia; 5 GB no total, até 500 MB por banco; 10 bancos; 50 consultas por invocação | A API do D1 devolve erro de limite diário |
| **Reinício** | Todas as franquias diárias zeram às **00:00 UTC = 21:00 em Brasília** | — |

Consequências que orientam a arquitetura:

1. **Mensagens recebidas são o recurso escasso.** 100.000 requisições de DO equivalem a **até 2 milhões de mensagens recebidas por dia**, menos as conexões. As mensagens enviadas são grátis. Por isso o servidor pode repassar à vontade, e o cliente deve enviar pouco.
2. **A hibernação é obrigatória.** Uma sala que nunca hiberna gasta 10.800 GB-s em 24 h, ou 83% da franquia diária, sozinha. Isso vale mesmo sem nenhuma mensagem. O servidor não pode usar `setInterval`, `setTimeout` de lote nem *tick* contínuo ([ADR-0004](adr/0004-movimento-orientado-a-eventos.md)).
3. **O heartbeat deve ser uma auto-resposta.** Um `"ping"` respondido por `setWebSocketAutoResponse` não acorda o objeto e não é cobrado em duração. O mesmo heartbeat como mensagem de aplicação custa principalmente **requisições**: 7,2% da franquia com 100 usuários em 12 h. A duração extra é pequena (1,6%), porque só o tratamento de cada mensagem é cobrado; entre mensagens o objeto continua **elegível à hibernação**, e esse estado não é cobrado, "even before the runtime has hibernated them" (preços de Durable Objects, revisado em 2026-12-06). O heartbeat não serve para medir o relógio do servidor: ver a [ADR-0005](adr/0005-protocolo-versionado.md#relógio-heartbeat-rtt-e-sincronização).
4. **Gravações são caras; leituras são baratas.** Posições, presença e chat recente ficam na memória e no **anexo do WebSocket**, que sobrevive à hibernação. O SQLite só recebe o que precisa durar.
5. **O dia da franquia vira às 21h de Brasília, no horário nobre.** O pico brasileiro (19h–23h) fica dividido entre dois "dias" de franquia. Isso ajuda, porque metade do pico conta no dia seguinte. Mas também significa que uma franquia esgotada às 20h derruba o serviço na hora de maior uso, até as 21h.

## 2. Premissas do modelo

### 2.1 Sessões, conexões e reconexões

| Premissa | Valor | Por quê / como validar |
|---|---|---|
| Capacidade da sala | 30 | Legibilidade de A Resenha (154 tiles, 23 assentos). Medir na P1.0 |
| Sessão média | 40 min | Medir na alpha |
| Reconexões extras | 2 por usuário-hora | Rede móvel, troca de aba, suspensão do notebook. Medir |
| **Deploys** | 2 por dia | Cada deploy derruba **todas** as conexões abertas, sem *hook*. O modelo soma `usuários × deploys × (horas ativas / 24)` conexões |
| **Tentativas que falham** antes da admissão | 0,5 por conexão | *Backoff* durante quedas e com a sala cheia. Custam requisição de **Worker**; não acordam o DO |
| Chamadas HTTP por sessão | 6 | Sessão, perfil, amigos, bloqueios, configuração |
| Logins | 25% das sessões; 4 requisições cada | Sessão de 30 dias; OAuth com redirecionamento e *callback* |

**Tudo o que acontece "por conexão" se repete a cada reconexão:** admissão no D1, presença, `usage_daily`, gravação do chat ao fechar e *snapshot*. A versão 1 contava parte disso por sessão; a 1.1 conta por conexão.

### 2.2 Mensagens, duração e gravações

| Premissa | Valor | Por quê / como validar |
|---|---|---|
| Tempo cobrado por mensagem | **10 ms** + 0,05 ms por destinatário | Conservador. É o valor do exemplo oficial de hibernação. Medir: a validação de movimento é O(segmento) |
| Tempo por conexão | 50 ms | Aceite, *snapshot*, presença |
| **Tempo por acordada** | 10 ms; no máximo 1 acordada a cada 10 s por sala | Construtor (reconstrução pelos anexos) + *snapshot* da nova época ([ADR-0005](adr/0005-protocolo-versionado.md#época-sequência-e-classes-de-mensagem)). A documentação não diz se o construtor é cobrado; o modelo assume que sim |
| **Mensagens de controle** | 3 pedidos `time` por conexão + 12 por usuário-hora; 0,2 `resync` por usuário-hora | Sincronização de relógio e recuperação de sequência ([ADR-0005](adr/0005-protocolo-versionado.md)) |
| **Moderação** | Por usuário-hora: 0,02 bloqueio, 0,01 denúncia, 0,005 ação de moderador | Cada operação = 1 requisição de Worker (API) + 1 de DO (RPC à sala) + gravações no D1 (bloqueio 1; denúncia e ação 2, com auditoria) |
| Linhas gravadas no DO | 2 por conexão, **× 2 de índice** | Chat recente gravado ao fechar a conexão (com o marco de deduplicação) e excluído ao fim da retenção |
| D1, leituras | 60 por sessão + 5 por conexão | Perfil, amigos e bloqueios; admissão (sessão, banimento, consumo do dia com cache de 60 s) |
| D1, gravações | 3 por sessão + 3 por conexão + 2 por login + moderação, **× 2 de índice** | Último acesso e registro de acesso; `usage_daily` e presença; sessão nova |

**Índices:** a documentação do D1 diz que "Indexes will add an additional written row when writes include the indexed column", e o SQLite do DO segue as mesmas regras de linhas. O modelo multiplica as gravações por 2 (tabela + um índice em média). Consultas sem índice cobram **cada linha varrida**, não as devolvidas. Por isso toda consulta recorrente do esquema precisa de índice (revisão de esquema na P1.2).

### 2.3 Custos modelados e não modelados

| Custo | Situação |
|---|---|
| Conexões, reconexões, deploys, tentativas que falham | **Modelado** |
| Mensagens de jogo, de relógio e de *resync* | **Modelado** |
| Duração por mensagem, por conexão e por acordada (construtor + *snapshot* de época) | **Modelado** (estimativa) |
| Gravações no DO e no D1, com fator de índice | **Modelado** (fator médio; a P1.2 calcula por tabela) |
| Bloqueios, denúncias e ações de moderador | **Modelado** (taxas estimadas) |
| Controle de franquia: `usage_daily` ao fechar, leitura na admissão | **Modelado** |
| Tráfego hostil acima dos limites (negação de carteira) | **Não modelado**: mitigado pelos controles da [§8](#8-ameaças-ao-orçamento-negação-de-carteira) |
| Novas tentativas após erros e respostas "overloaded" | **Não modelado** |
| Painel administrativo e acessos diretos ao D1 | **Não modelado** (volume pequeno) |
| *Cron* de reconciliação (48/dia, opcional) e *cron* diário de expurgo | **Não modelado**: requisições desprezíveis; as exclusões do expurgo já estão contadas como gravações |
| Ensaios de carga e E2E | **Não modelado**: rodam em staging, de preferência numa conta separada |
| Workers Logs e outros produtos | **Não modelado** |

A lista também está no código (`NOT_MODELED`), para quem mudar o modelo ver o que fica de fora.

**Perfis de interação** (mensagens recebidas por usuário por minuto, com a mistura de movimento, chat, emotes e interações):

| Perfil | msg/min | Exemplo |
|---|---:|---|
| Calmo | 3 | Sentado conversando de vez em quando: 1 clique de caminhada, 0,5 chat, emote ocasional |
| Típico | 10 | Explora por clique, conversa: 5 cliques ou mudanças de intenção de teclado, 1,5 chat, 1 emote ou interação, sobra para *typing*/olhar |
| Intenso | 40 | Anda de teclado boa parte do tempo (mudanças de intenção + âncora a cada 1 s em linha reta, até ~2/s ao manobrar), conversa muito |

### 2.4 Medições da P1.0 (o que já substituiu premissas)

Detalhes e evidências em [p1.0-multiplayer-poc.md §5](p1.0-multiplayer-poc.md#5-medições-e-consumo). Rótulos: **LOCAL** (runtime local da Cloudflare, `wrangler dev`), **ESTIMATIVA** (derivado), **pendente** (exige o staging).

| Grandeza | Premissa anterior | Medido | Rótulo | Efeito no modelo |
|---|---|---|---|---|
| Mensagens por jogador andando ~50% do tempo | Típico 10, Intenso 40 msg/min | **30,6–31,4 msg/min** (10 e 30 bots × 15 min) | LOCAL | Novo perfil "Medido P1.0" nas tabelas da §3 |
| Mensagens por jogador andando sem parar (teclado) | — | ~75 msg/min (âncora a cada 1 s + trocas) | SIMULAÇÃO | Acima do perfil Intenso; ver achado F4 da P1.0 |
| Requisições de DO, 30 jogadores | Modelo: 35% em 12 h (perfil medido) | 2,94%/h × 12 h = 35% | LOCAL + ESTIMATIVA | Confirma a fórmula de requisições (1 por conexão + 1/20 por mensagem) |
| CPU da lógica por mensagem | Embutida nos 10 ms de duração | `move.key` p95 ~0,03 ms; `move.to` p95 ~0,09–0,13 ms (Node, só a lógica) | ESTIMATIVA | Nenhum: duração e CPU na Cloudflare incluem runtime, anexos e envio; **pendente** |
| Requisições de DO, 30 jogadores (staging) | Modelo: 35% em 12 h | **2,91%/h × 12 h = 34,92%** (10 bots: 0,99%/h), pelas contagens da carga real | STAGING + ESTIMATIVA | Confirma o modelo e o gargalo; nada muda. O painel de faturamento ainda não confirmou especificamente o uso dos Workers (**pendente**) |
| CPU por invocação na Cloudflare | Embutida nos 10 ms de duração | **p50 0,64 ms · p99 1,51 ms** (painel do staging) | STAGING | Confirma a folga para o limite de 10 ms/invocação do plano Free |
| Duração cobrada (GB-s) por mensagem e por acordada | 10 ms + 0,05 ms/destinatário; 10 ms por acordada | Acumulado do painel no período da homologação: **3,17 GB-s** (0,02% da franquia diária), contra ~26,5 GB-s que a premissa atribuiria só às duas cargas de staging | STAGING (sem recorte por rodada) | **Mantida a premissa conservadora**: sem o recorte do painel por rodada, não dá para derivar GB-s por mensagem. A margem real é bem maior que a modelada |
| Latência de repasse origem→observador (staging) | Meta CA-10: p95 < 150 ms | p95 **178,8 ms** (10 bots), **176,6 ms** (30 bots) | STAGING | Não é custo; registrado como ressalva da P1.0 |
| Tamanho de anexo | — | ~950–990 B (limite 16 KB) | LOCAL | — |
| *Snapshot* | — | 2.014 B (10 avatares), 10.755 B (30) | LOCAL | — |
| Mensagens recebidas por cliente (difusão) | — | ~300/min com 10 bots, ~930/min com 30 | LOCAL | Não é franquia (saída de WebSocket não é cobrada como requisição) |
| Agrupamento de comandos (revisão da movimentação, protocolo v2) | — | Mensagens/s por jogador **iguais** (±0,03) em 7 tipos de entrada; +2 a +55 B por mensagem agrupada (`move.key` 58 B; lote de 3 entradas 111 B; máximo de 8, 211 B) | SIMULAÇÃO | **Nenhum.** A franquia conta mensagens recebidas (20:1), não bytes; uma mensagem continua custando uma ficha do *bucket* `move` (3/s, rajada 6, inalterado). Difusão: igual em número de mensagens; a de um lote leva também os trechos intermediários (~60–90 B por trecho; saída de WebSocket não é cobrada) |
| CPU de uma mensagem agrupada (pior caso: 8 entradas) | — | teclado p95 0,09 ms; 8 cliques (8 A*) p95 0,55 ms, máx. 1,3 ms (Node, só a lógica, sala com 30) | ESTIMATIVA | Abaixo de 10 ms por invocação com folga; duração cobrada continua na premissa conservadora de 10 ms/mensagem |

| Troca de aparência (P1.1, revisada) | 6/min, rajada 2 (planejado) | `look` C→S 436 B e difusão 464 B por destinatário com a aparência das *golden files* (teto do validador: 1.200 B de aparência); 1 mensagem recebida por gravação. Teto do cliente oficial: 12/min (0,2/s, rajada 4); teto válido do servidor: 15/min (0,25/s, rajada 5). Saturação simulada por 10 min: 124 enviadas (12,4/min), 0 recusas | ESTIMATIVA + SIMULAÇÃO | **Desprezível no uso normal** (5 gravações por sessão: 59% → 59% das requisições de DO em 24 h com 25 jogadores). Saturação de todos por 24 h: 80% (oficial) e 86% (adulterado), dentro da franquia; a 1ª versão do PR passava dela (113% e 167%). Tabela em §3. Uso único do ponto de retomada: até 1 linha a mais por reconexão em ≤ 60 s (1,3% da franquia com 25 jogadores por 24 h) |

O perfil de mensagens é o único número do `ASSUMPTIONS`/`PROFILES` alterado por medição. `secondsPerMsg`, `secondsPerWake` e `secondsPerConnection` **continuam premissas conservadoras** no encerramento da P1.0: o staging mostrou duração real muito abaixo delas, mas sem o recorte por rodada que permitiria substituí-las com segurança.

**Encerramento da P1.0 (GO com ressalvas, [registro](p1.0-multiplayer-poc.md#7-recomendação-go-com-ressalvas)):**
- a operação segue **só no plano gratuito**;
- a capacidade padrão continua em **25 jogadores por sala**;
- o gargalo é o já previsto: requisições de DO (34,92% em 12 h com 30 jogadores; ~70% em 24 h). Os limites da §5 e o comportamento da §7 continuam valendo.

## 3. Cenários: 10, 20, 30, 50 e 100 simultâneos

"Simultâneos" é a concorrência média sustentada durante as "horas/dia" indicadas. Cada célula é a porcentagem da franquia diária. ⚠️ indica mais de 80% e ❌ indica estouro.

<!-- tabelas:inicio -->
#### Perfil Calmo: 3 msg/min por usuário (0.5 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 4.059 | 0,3% | 0,3% | 0,1% | 0,3% | 0,0% | 0,6% | D1 linhas grav. 0,6% |
| 10 | 6 | 1 | 12.177 | 1,0% | 0,8% | 0,2% | 0,9% | 0,1% | 1,9% | D1 linhas grav. 1,9% |
| 10 | 12 | 1 | 24.354 | 1,9% | 1,7% | 0,3% | 1,7% | 0,3% | 3,9% | D1 linhas grav. 3,9% |
| 20 | 2 | 1 | 8.118 | 0,6% | 0,6% | 0,1% | 0,6% | 0,1% | 1,3% | D1 linhas grav. 1,3% |
| 20 | 6 | 1 | 24.354 | 1,9% | 1,7% | 0,3% | 1,7% | 0,3% | 3,9% | D1 linhas grav. 3,9% |
| 20 | 12 | 1 | 48.708 | 3,8% | 3,3% | 0,6% | 3,4% | 0,5% | 7,7% | D1 linhas grav. 7,7% |
| 30 | 2 | 1 | 12.177 | 1,0% | 0,8% | 0,2% | 0,9% | 0,1% | 1,9% | D1 linhas grav. 1,9% |
| 30 | 6 | 1 | 36.531 | 2,9% | 2,5% | 0,5% | 2,6% | 0,4% | 5,8% | D1 linhas grav. 5,8% |
| 30 | 12 | 1 | 73.062 | 5,7% | 5,0% | 0,9% | 5,2% | 0,8% | 12% | D1 linhas grav. 12% |
| 50 | 2 | 2 | 20.295 | 1,6% | 1,4% | 0,2% | 1,4% | 0,2% | 3,2% | D1 linhas grav. 3,2% |
| 50 | 6 | 2 | 60.885 | 4,8% | 4,1% | 0,7% | 4,3% | 0,6% | 9,6% | D1 linhas grav. 9,6% |
| 50 | 12 | 2 | 121.770 | 9,5% | 8,3% | 1,5% | 8,6% | 1,3% | 19% | D1 linhas grav. 19% |
| 100 | 2 | 4 | 40.590 | 3,2% | 2,8% | 0,5% | 2,9% | 0,4% | 6,4% | D1 linhas grav. 6,4% |
| 100 | 6 | 4 | 121.770 | 9,5% | 8,3% | 1,5% | 8,6% | 1,3% | 19% | D1 linhas grav. 19% |
| 100 | 12 | 4 | 243.540 | 19% | 17% | 3,0% | 17% | 2,6% | 39% | D1 linhas grav. 39% |

#### Perfil Típico: 10 msg/min por usuário (1.5 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 12.459 | 0,3% | 0,7% | 0,1% | 0,3% | 0,0% | 0,6% | DO req. 0,7% |
| 10 | 6 | 1 | 37.377 | 1,0% | 2,1% | 0,4% | 0,9% | 0,1% | 1,9% | DO req. 2,1% |
| 10 | 12 | 1 | 74.754 | 1,9% | 4,2% | 0,8% | 1,7% | 0,3% | 3,9% | DO req. 4,2% |
| 20 | 2 | 1 | 24.918 | 0,6% | 1,4% | 0,3% | 0,6% | 0,1% | 1,3% | DO req. 1,4% |
| 20 | 6 | 1 | 74.754 | 1,9% | 4,2% | 0,8% | 1,7% | 0,3% | 3,9% | DO req. 4,2% |
| 20 | 12 | 1 | 149.508 | 3,8% | 8,3% | 1,7% | 3,4% | 0,5% | 7,7% | DO req. 8,3% |
| 30 | 2 | 1 | 37.377 | 1,0% | 2,1% | 0,4% | 0,9% | 0,1% | 1,9% | DO req. 2,1% |
| 30 | 6 | 1 | 112.131 | 2,9% | 6,3% | 1,3% | 2,6% | 0,4% | 5,8% | DO req. 6,3% |
| 30 | 12 | 1 | 224.262 | 5,7% | 13% | 2,6% | 5,2% | 0,8% | 12% | DO req. 13% |
| 50 | 2 | 2 | 62.295 | 1,6% | 3,5% | 0,7% | 1,4% | 0,2% | 3,2% | DO req. 3,5% |
| 50 | 6 | 2 | 186.885 | 4,8% | 10% | 2,1% | 4,3% | 0,6% | 9,6% | DO req. 10% |
| 50 | 12 | 2 | 373.770 | 9,5% | 21% | 4,2% | 8,6% | 1,3% | 19% | DO req. 21% |
| 100 | 2 | 4 | 124.590 | 3,2% | 7,0% | 1,4% | 2,9% | 0,4% | 6,4% | DO req. 7,0% |
| 100 | 6 | 4 | 373.770 | 9,5% | 21% | 4,2% | 8,6% | 1,3% | 19% | DO req. 21% |
| 100 | 12 | 4 | 747.540 | 19% | 42% | 8,4% | 17% | 2,6% | 39% | DO req. 42% |

#### Perfil Intenso: 40 msg/min por usuário (3 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 48.459 | 0,3% | 2,5% | 0,5% | 0,3% | 0,0% | 0,6% | DO req. 2,5% |
| 10 | 6 | 1 | 145.377 | 1,0% | 7,5% | 1,5% | 0,9% | 0,1% | 1,9% | DO req. 7,5% |
| 10 | 12 | 1 | 290.754 | 1,9% | 15% | 3,0% | 1,7% | 0,3% | 3,9% | DO req. 15% |
| 20 | 2 | 1 | 96.918 | 0,6% | 5,0% | 1,0% | 0,6% | 0,1% | 1,3% | DO req. 5,0% |
| 20 | 6 | 1 | 290.754 | 1,9% | 15% | 3,1% | 1,7% | 0,3% | 3,9% | DO req. 15% |
| 20 | 12 | 1 | 581.508 | 3,8% | 30% | 6,2% | 3,4% | 0,5% | 7,7% | DO req. 30% |
| 30 | 2 | 1 | 145.377 | 1,0% | 7,5% | 1,6% | 0,9% | 0,1% | 1,9% | DO req. 7,5% |
| 30 | 6 | 1 | 436.131 | 2,9% | 22% | 4,9% | 2,6% | 0,4% | 5,8% | DO req. 22% |
| 30 | 12 | 1 | 872.262 | 5,7% | 45% | 9,7% | 5,2% | 0,8% | 12% | DO req. 45% |
| 50 | 2 | 2 | 242.295 | 1,6% | 12% | 2,6% | 1,4% | 0,2% | 3,2% | DO req. 12% |
| 50 | 6 | 2 | 726.885 | 4,8% | 37% | 7,9% | 4,3% | 0,6% | 9,6% | DO req. 37% |
| 50 | 12 | 2 | 1.453.770 | 9,5% | 75% | 16% | 8,6% | 1,3% | 19% | DO req. 75% |
| 100 | 2 | 4 | 484.590 | 3,2% | 25% | 5,3% | 2,9% | 0,4% | 6,4% | DO req. 25% |
| 100 | 6 | 4 | 1.453.770 | 9,5% | 75% | 16% | 8,6% | 1,3% | 19% | DO req. 75% |
| 100 | 12 | 4 | 2.907.540 | 19% | 150% | 32% | 17% | 2,6% | 39% | DO req. 150% ❌ |

#### Perfil Medido P1.0 (bots, ~50% andando, sem chat): 31 msg/min por usuário (0 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 37.659 | 0,3% | 2,0% | 0,4% | 0,3% | 0,0% | 0,6% | DO req. 2,0% |
| 10 | 6 | 1 | 112.977 | 1,0% | 5,9% | 1,2% | 0,9% | 0,1% | 1,9% | DO req. 5,9% |
| 10 | 12 | 1 | 225.954 | 1,9% | 12% | 2,3% | 1,7% | 0,3% | 3,9% | DO req. 12% |
| 20 | 2 | 1 | 75.318 | 0,6% | 3,9% | 0,8% | 0,6% | 0,1% | 1,3% | DO req. 3,9% |
| 20 | 6 | 1 | 225.954 | 1,9% | 12% | 2,4% | 1,7% | 0,3% | 3,9% | DO req. 12% |
| 20 | 12 | 1 | 451.908 | 3,8% | 23% | 4,8% | 3,4% | 0,5% | 7,7% | DO req. 23% |
| 30 | 2 | 1 | 112.977 | 1,0% | 5,9% | 1,3% | 0,9% | 0,1% | 1,9% | DO req. 5,9% |
| 30 | 6 | 1 | 338.931 | 2,9% | 18% | 3,8% | 2,6% | 0,4% | 5,8% | DO req. 18% |
| 30 | 12 | 1 | 677.862 | 5,7% | 35% | 7,6% | 5,2% | 0,8% | 12% | DO req. 35% |
| 50 | 2 | 2 | 188.295 | 1,6% | 9,8% | 2,1% | 1,4% | 0,2% | 3,2% | DO req. 9,8% |
| 50 | 6 | 2 | 564.885 | 4,8% | 29% | 6,2% | 4,3% | 0,6% | 9,6% | DO req. 29% |
| 50 | 12 | 2 | 1.129.770 | 9,5% | 59% | 12% | 8,6% | 1,3% | 19% | DO req. 59% |
| 100 | 2 | 4 | 376.590 | 3,2% | 20% | 4,1% | 2,9% | 0,4% | 6,4% | DO req. 20% |
| 100 | 6 | 4 | 1.129.770 | 9,5% | 59% | 12% | 8,6% | 1,3% | 19% | DO req. 59% |
| 100 | 12 | 4 | 2.259.540 | 19% | 117% | 25% | 17% | 2,6% | 39% | DO req. 117% ❌ |

#### Concorrência máxima sustentável (100% de alguma franquia) e com folga de 50%

| Perfil | 2 h/dia | 6 h/dia | 12 h/dia | 24 h/dia | 6 h/dia a 50% |
|---|---:|---:|---:|---:|---:|
| Calmo | 1557 | 519 | 259 | 129 | 259 |
| Típico | 1438 | 479 | 239 | 119 | 239 |
| Intenso | 400 | 133 | 66 | 33 | 66 |
| Medido P1.0 (bots, ~50% andando, sem chat) | 511 | 170 | 85 | 42 | 85 |

#### Salas não elegíveis à hibernação (pior caso de duração)

| Salas nesse estado | 6 h/dia | 12 h/dia | 24 h/dia |
|---:|---:|---:|---:|
| 1 | 2.700 GB-s (21%) | 5.400 GB-s (42%) | 10.800 GB-s (83%) |
| 2 | 5.400 GB-s (42%) | 10.800 GB-s (83%) | 21.600 GB-s (166%) |
| 3 | 8.100 GB-s (62%) | 16.200 GB-s (125%) | 32.400 GB-s (249%) |

#### Alternativa descartada: chat gravado em blocos a cada 5 s (perfil Típico)

| Simultâneos, 12 h/dia | Linhas gravadas no DO | % da franquia |
|---:|---:|---:|
| 10 | 25.920 | 26% |
| 20 | 25.920 | 26% |
| 30 | 25.920 | 26% |
| 50 | 51.840 | 52% |
| 100 | 103.680 | 104% |

#### Heartbeat como mensagem de aplicação (2/min por usuário) em vez de auto-resposta

| Simultâneos, 12 h/dia | Msgs extras/dia | DO req. extras | % req. | GB-s extras | % GB-s |
|---:|---:|---:|---:|---:|---:|
| 10 | 14.400 | 720 | 0,7% | 23 | 0,2% |
| 20 | 28.800 | 1.440 | 1,4% | 41 | 0,3% |
| 30 | 43.200 | 2.160 | 2,2% | 59 | 0,5% |
| 50 | 72.000 | 3.600 | 3,6% | 101 | 0,8% |
| 100 | 144.000 | 7.200 | 7,2% | 202 | 1,6% |

#### Troca de aparência (P1.1): 25 simultâneos, perfil medido (movimento) + trocas

| Cenário | Trocas/min por jogador (antes → agora) | Msgs/min por jogador | DO req. 12 h | DO req. 24 h | DO GB-s 24 h | Máx. simultâneos 24 h (100%) |
|---|---:|---:|---:|---:|---:|---:|
| Sem trocas (base: perfil medido P1.0) | 0 | 31 | 29% | 59% | 12% | 42 |
| Normal: 5 gravações por sessão de 40 min | 0,125 | 31,125 | 29% | 59% | 12% | 42 |
| Editor em uso a sessão toda: 1 gravação/min | 1 | 32 | 30% | 60% | 13% | 41 |
| Saturação do cliente oficial (todos gravando sem parar) | 30 → 12 | 43 | 40% | 80% (antes 113%) | 17% | 31 |
| Teto do servidor (todos com cliente adulterado) | 60 → 15 | 46 | 43% | 86% (antes 167%) | 18% | 29 |

Um único cliente adulterado no teto válido de `look` por 24 h: 1,1% das requisições de DO do dia (antes 4,3%).
Uso único do ponto de retomada, 25 simultâneos por 24 h: até 1.250 linhas gravadas a mais (1,3% da franquia), contra 8.600 já modeladas.

#### Identidade (P1.2a): consumo do D1 e da proteção — custo real do código

Uso legítimo (ESTIMATIVA: 10% de contas novas por sessão, 2 salvamentos de aparência por sessão, 1% de logout).

| Simultâneos | Horas/dia | Sessões | D1 lidas | % | D1 grav. | % | Workers req. extras | % | DO req. extras |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25 | 6 | 225 | 4.805 | 0,1% | 1.307 | 1,3% | 1.237 | 1,2% | 2 |
| 25 | 12 | 450 | 9.694 | 0,2% | 2.615 | 2,6% | 2.475 | 2,5% | 5 |
| 25 | 24 | 900 | 19.725 | 0,4% | 5.229 | 5,2% | 4.949 | 4,9% | 9 |
| 50 | 12 | 900 | 19.725 | 0,4% | 5.229 | 5,2% | 4.949 | 4,9% | 9 |
| 100 | 12 | 1.800 | 40.800 | 0,8% | 10.458 | 10% | 9.898 | 9,9% | 18 |

| Abuso | Natureza do limite | D1 lidas/dia (máx.) | D1 grav./dia (máx.) | Observação |
|---|---|---:|---:|---|
| Cadastro em massa, qualquer número de IPs | **Garantia global** (D1, atômico): 200/dia e 30/h por rede | 5.333 (0,1%) | 1.600 (1,6%) | Recusa por cota: 0 gravações e 3 linhas lidas por tentativa que chega ao D1 |
| Aparência sem parar, qualquer número de contas | **Garantia global** (D1, atômico): 10.000 salvamentos/dia; 50 por conta | 50.000 (1,0%) | 20.000 (20%) | Uma conta sozinha: 100 gravações (0,1%). Recusa por cota: 0 gravações |
| Cookies inventados, 1 rede, 24 h | **Por isolate** (memória): 2/s por rede + cache negativo | 172.800 (3,5%) por isolate | 0 | Best-effort: muitos IPs ou isolates somam |
| Cookies inventados, distribuído | **Teto da plataforma**: 1 requisição de Worker por consulta | 300.000 (6,0%) | 0 | A franquia de requisições do Worker (100 mil/dia) esgota antes do D1 — vira negação de serviço do Worker, não do D1 (ADR-0009) |
| Movimento, chat e presença | — | 0 | 0 | Nada do jogo em tempo real grava no D1 |

Pior caso somado das garantias globais (cadastro + aparência, ataque contínuo): 21.600 gravações/dia (22% da franquia), além das renovações de sessões legítimas (≤ 1 por sessão por dia). Os limites em memória custam zero em D1 e DO; o Turnstile é gratuito e só é chamado com suspeita (1 subrequisição por tentativa desafiada).

#### Chat público (P1.3a): 25 simultâneos, movimento medido + aparência normal + chat

| Cenário | Chat/min por jogador | Msgs/min por jogador | DO req. 12 h | DO req. 24 h | DO GB-s 24 h | D1 grav. extras | DO linhas extras | Máx. simultâneos 24 h (100%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Sem chat (movimento medido + aparência normal) | 0 | 31,13 | 29% | 59% | 12% | 0 | 0 | 42 |
| Conversa típica | 1,50 | 32,63 | 31% | 62% | 13% | 0 | 0 | 40 |
| Conversa intensa | 3 | 34,13 | 32% | 64% | 14% | 0 | 0 | 38 |
| Todos falando sem parar, com modo lento | 6 | 37,13 | 35% | 70% | 15% | 0 | 0 | 35 |
| Teto do servidor (todos no limite, sem modo lento) | 20 | 51,13 | 47% | 95% | 20% | 0 | 0 | 26 |

Um único cliente adulterado no teto do chat por 24 h: 1,4% das requisições de DO do dia. Mensagens recusadas (acima do balde) também chegam e contam como requisição recebida; o balde total (8/s) e o fechamento por suspeita (4008, > 30 recusas em 60 s) limitam esse custo como no movimento.
Histórico e contexto de denúncia: até 20 linhas/2.400 unidades por conexão no anexo (≤ 16 KB) e, ao fechar, na mesma linha do marco de deduplicação (retenção de 72 h, expurgo preguiçoso na próxima gravação, sem alarme). Nenhum timer ou heartbeat novo: a sala continua elegível à hibernação.
<!-- tabelas:fim -->

### Leitura dos resultados

- **No perfil Típico, a alpha cabe com folga.** Com 30 simultâneos por 12 h, o maior consumo é 13% (requisições de DO).
- **O gargalo é a requisição de DO por mensagem recebida.** No perfil Intenso com 100 simultâneos por 12 h, o consumo chega a 150%. Então a frequência de envio do cliente é a alavanca principal: intenção de teclado em vez de amostras ([ADR-0004](adr/0004-movimento-orientado-a-eventos.md)), coalescência de eventos e limites por usuário.
- **Duração não é problema enquanto a sala é elegível à hibernação.** O máximo é 32% no pior cenário de mensagens. Ela vira o problema quando algo torna a sala **não elegível** (timer, I/O pendente, `ws.accept()`): duas salas nesse estado o dia todo estouram a franquia (166%).
- **No perfil Calmo, o gargalo passa a ser a gravação no D1.** Com o fator de índice e a contagem por conexão, chega a 39% com 100 simultâneos por 12 h. Reconexões custam caro em gravações (presença, `usage_daily`, chat ao fechar): reduzir reconexões e agrupar a presença são as alavancas. A interface também não deve fazer *polling*: presença de amigos e notificações vêm pelo WebSocket.
- **As mensagens de controle** (relógio e *resync*) somam ~13 por usuário-hora, menos de 3% das mensagens no perfil Típico.
- **A concorrência "máxima sustentável" da tabela é só um teto teórico das franquias.** Valores acima de ~100 esbarram antes em limites não modelados: CPU de uma sala (*single-thread*), *fan-out* de mensagens, banda do cliente e legibilidade. Só valem depois de um teste de carga ([estratégia de qualidade](quality-strategy.md#7-carga)).
- **Picos:** a franquia é diária, não por segundo. Um pico de 100 pessoas por 30 min no perfil Intenso custa 120.000 mensagens, ou ~6% das requisições de DO. O risco de pico é de **CPU por sala e de experiência**, não de franquia. A ocupação por sala limita isso ([§5](#5-limites-iniciais)).

## 4. Custo de manter salas ativas com poucas mensagens

| Situação | Custo por dia |
|---|---|
| Sala vazia, objeto inativo | 0 |
| Sala com pessoas paradas e heartbeat por **auto-resposta** | ~0 de duração (o objeto hiberna 10 s após o último evento); 0 de requisições |
| Sala com pessoas paradas e heartbeat como **mensagem de aplicação** a cada 30 s | Com 30 pessoas em 24 h: 86.400 mensagens (4.320 requisições, ~4%). Duração: só o tratamento de cada mensagem, mais o construtor quando a sala tinha hibernado. Estimativa de ~120 GB-s (~1%). **Não é duração contínua:** entre mensagens a sala fica ociosa e elegível à hibernação, e esse estado não é cobrado. Mesmo assim é desperdício de requisições e de CPU, por isso a auto-resposta é a regra |
| Sala **não elegível à hibernação** por 24 h (timer, I/O pendente, `waitUntil`, `ws.accept()` comum, conexão de saída aberta) | **10.800 GB-s = 83% da franquia**: a cobrança é contínua enquanto a sala estiver nesse estado |
| Duas salas não elegíveis por 24 h | 166%: **estoura** |

Regras derivadas, verificadas por teste a partir da P1.0:
- O servidor de sala não agenda timers.
- Usa somente `ctx.acceptWebSocket` (API de hibernação).
- Não mantém conexões de saída abertas.
- Usa no máximo **um alarme** por sala, e só quando há trabalho com prazo (ex.: expirar um silenciamento).
- **O teste de hibernação roda em staging**, porque a hibernação não acontece no ambiente local.

## 5. Limites iniciais

Valores de partida, a revisar com as medições da P1.0 e da alpha.

**Ocupação e admissão**

| Limite | Alpha fechada | MVP público |
|---|---|---|
| Pessoas por instância de sala | 25 | 30 |
| Instâncias simultâneas de A Resenha | 2 | 4 |
| Conexões simultâneas no total | 40 | 100 |
| Contas | Só convidados (lista de permissão) | Abertas, com Turnstile no cadastro |
| Conexões por conta | 1 por sala; a nova substitui a antiga | idem |
| Tentativas de conexão por conta | 10 por minuto | idem |

**Mensagens por usuário** (*token bucket* no servidor; o excesso é descartado e o servidor avisa uma vez)

| Tipo | Taxa | Rajada |
|---|---|---|
| Movimento (clique, mudança de intenção ou âncora de teclado) | 3/s | 6 |
| Chat | 1 a cada 1,5 s; 20/min | 3 |
| Emote | 1 a cada 2 s | 2 |
| Interação com móvel | 2/s | 4 |
| Troca de aparência | 6/min (planejado) · **15/min no servidor (P1.1)** | 2 (planejado) · **5** |
| Total por conexão | 8/s | 16 |
| Tamanho | 2 KB por mensagem; chat com até 200 caracteres | — |

**Troca de aparência (P1.1, revisada antes do merge) — diverge do valor de partida, decisão do proprietário:** o servidor usa o *bucket* `look` de 0,25/s (15/min) com rajada 5 e o cliente oficial envia no máximo 0,2/s (12/min) com rajada 4, fundindo as trocas intermediárias (vence a última). Quatro gravações seguidas saem na hora, o que mantém o CA-11 (< 1 s) no uso real do editor; com 6/min e rajada 2, a terceira gravação seguida esperaria até 10 s. A 1ª versão do PR usava 1/s e 0,5/s, folga sem ganho para o CA-11 e que, na saturação, passava da franquia diária (tabela "Troca de aparência" na §3). Recusa por ficha (`rate_limited`) não trava o cliente: ele reenvia a mais nova com espera de 1, 2, 4 e 8 s e estaciona na 5ª falha seguida. Voltar a 6/min é trocar `LIMITS.look` e `LOOK_RATE`/`LOOK_BURST`; o teste do orçamento confere que o modelo usa os mesmos números do código.

**Chat (P1.3a):** implementado com os valores da tabela: *bucket* `chat` (1 a cada 1,5 s, rajada 3) e `chatMin` (20/min, folga de 10), ambos dentro do `total`. Modo lento automático com mais de 30 mensagens/min na sala: 1 a cada 10 s por pessoa por ≥ 60 s, avaliado na chegada de cada mensagem (sem timer). O cliente oficial espelha os mesmos números (`CHAT_LIMITS`). Custo: tabela "Chat público (P1.3a)" na §3 — nenhuma gravação no D1 nem linha extra no SQLite por mensagem. **Revisão pré-merge:** as fichas do chat, a última aceita e as `q` aceitas vão na mesma linha do marco (coluna `guard`), e o chat guardado passa de uma conexão para a seguinte. Custo: 0 gravações por mensagem; a mesma leitura por `hello` (agora todas as linhas da identidade, poucas); **+1 linha** só no fechamento de uma conexão de outra página de quem tem chat guardado (no máximo 1 por conexão — irrelevante diante do teto de 100 mil linhas/dia). Nenhum timer, alarme ou heartbeat novo.

**Assentos (P1.5a):** implementado com o valor da tabela para "interação com móvel": *bucket* `interact` (2/s, rajada 4) para `sit` e `stand`, dentro do `total`. Custo: as mensagens já estavam no perfil Típico (1 emote ou interação por minuto); cada `sit`/`stand` aceito difunde **um** evento de estado (envio grátis). O assento vive no anexo da conexão (dezenas de bytes): **nenhuma gravação no D1, nenhuma linha no SQLite e nenhum timer** — a reserva até a chegada é um instante no anexo, não um alarme. A ocupação é derivada dos anexos vivos a cada pedido (≤ 30 conexões).

**Lado do cliente (hardening P1.0, pós-staging):** o cliente oficial envia movimento a no máximo **2,5/s, rajada 5**, abaixo do *bucket* acima, com 1 ficha reservada para parar e reancorar. Intenções intermediárias são consolidadas (vale a mais recente). Isso não muda o modelo de consumo: a taxa de movimento só cai em relação a um cliente sem controle, e o jogo normal (perfis Calmo, Típico e Intenso; ~75 msg/min no teclado contínuo) nunca chega ao limite. Os limites do servidor continuam os mesmos.

**Uso diário**
- Teto de **6.000 mensagens recebidas por conta por dia**, cerca de 10 h no perfil Típico.
- Ao atingir o teto, a conta passa ao modo econômico: âncora de teclado a cada 2 s e chat com 1 mensagem a cada 3 s.
- Não há teto de tempo online: o produto é social, e o custo é das mensagens, não do tempo conectado.

## 6. Medição do consumo

A Cloudflare não expõe um contador de franquia ao próprio Worker. A Vizin mantém o seu.

1. **Cada sala conta** conexões e mensagens recebidas na memória e no anexo das conexões. Quando uma conexão fecha, a sala grava o acumulado numa linha `usage_daily(dia_utc, sala)` no D1. É 1 gravação **por conexão** (× índice), já incluída no modelo.
2. **O Worker consulta** essa tabela na admissão (no *upgrade* do WebSocket), com cache de 60 s na memória do isolate. O custo são poucas linhas lidas (modelado em "5 leituras por conexão"). A consulta usa o índice `(day_utc)`, para não varrer a tabela.

**O controle de franquia também consome franquia.** No pior caso (Calmo, 100 simultâneos, 12 h), `usage_daily` e presença (gravações por conexão) respondem por dois terços das gravações no D1. Alternativa a avaliar na P1.3: gravar o acumulado só a cada N conexões fechadas ou na primeira conexão de cada hora. O custo é uma medição menos precisa.
3. **Reconciliação (opcional, depende de aprovação):** um *cron trigger* a cada 30 min consulta a API GraphQL de Analytics da Cloudflare e grava o consumo oficial. Isso exige um token de API só de leitura, guardado como *secret*.

O contador próprio subestima o consumo real: não vê *retries*, erros nem chamadas de administração. Por isso os limiares da §7 têm margem.

## 7. Comportamento seguro quando as franquias acabam

| Modo | Gatilho (maior % entre as franquias, no dia UTC) | Comportamento |
|---|---|---|
| **Normal** | < 60% | — |
| **Econômico** | 60–80% | Âncora de teclado a cada 2 s; indicador de digitação desligado; não abre novas instâncias de sala; aviso discreto para administradores |
| **Restrito** | 80–95% | Só readmite quem esteve conectado nas últimas 2 h. Novas entradas veem "A Resenha está cheia hoje", com o horário de reabertura (21h de Brasília) |
| **Fechado** | ≥ 95%, ou erro de franquia do Cloudflare | Não admite conexões. Quem está conectado continua enquanto a plataforma permitir. A página estática segue no ar (Static Assets é ilimitado) e mostra o estado e o horário de reabertura |

Regras:
- **Falhar fechado e de forma explícita.** Nunca derrubar a validação para economizar: sem sessão válida, não há conexão.
- **As rotas do Worker são só `/api/*` e `/ws/*`** (`run_worker_first` restrito). A página inicial e os assets saem dos Static Assets, que não acabam. Assim o cliente sempre carrega e sabe explicar o problema.
- **O D1 indisponível ou esgotado põe o serviço em modo somente leitura.**
  - Sessões já validadas continuam.
  - Logins e novas conexões são recusados com uma mensagem clara.
  - Mudanças de perfil e de aparência ficam desabilitadas, sem fila local que finja sucesso.
- **Erro de requisição de DO no meio da sessão:** o cliente trata como queda de conexão, com *backoff*. Ao receber a recusa de admissão, para de tentar até o horário de reabertura.
- **Nunca mudar para um plano pago automaticamente.** Ultrapassar a franquia é uma decisão do proprietário.
- **Alerta:** ao entrar em Restrito, o painel administrativo mostra o estado. Notificação por e-mail depende de um serviço externo: **decisão do proprietário**.

## 8. Ameaças ao orçamento (negação de carteira)

No plano gratuito, um ataque que consome franquia vira negação de serviço. Mitigações planejadas, detalhadas em [segurança](security-and-safety.md#9-limites-contra-spam-flood-e-abuso):

- **Nenhuma conexão WebSocket anônima.** O *upgrade* exige sessão válida e `Origin` permitido, e é validado no Worker antes de acordar o DO. Uma conexão negada custa 1 requisição de Worker e 0 de DO.
- **Turnstile** (gratuito) no cadastro e em logins suspeitos.
- **Ambiente `test` (CR.1.5):** atrás do Access, cada pedido recusado custa só 1 invocação de Worker e nenhuma de DO. Na mesma conta, porém, ele consome as **mesmas franquias diárias** da alpha. Ensaios de carga ficam fora dele (conta separada) ([registro](cr.1.5-ambiente-test.md#6-plano-gratuito-e-franquias)).
- **Limites por conta e por IP** em memória no Worker e na sala.
- **Regra de *rate limiting* do Cloudflare** na zona, se o plano gratuito oferecer: **verificar na P1.8**.
- **Lista de permissão na alpha:** contas fora dela nem chegam à sala. *(P1.2a: substituída pelo cadastro fechado por padrão, com teto global de 200 cadastros/dia, 30 por rede/hora e interruptor `flags.signup_paused`.)*
- **P1.2a, custo da própria proteção** (tabela "Identidade (P1.2a)", §3): as **garantias globais** (tetos atômicos no D1) limitam cadastro e aparência a 22% das gravações do dia no pior caso contínuo, com qualquer número de IPs ou contas. Os limites **por isolate** (memória) custam 0 e cortam consultas antes do D1, mas não seguram ataque distribuído. Para leituras, o teto real é a franquia de requisições do Worker (cada consulta exige uma): no máximo ~6% das leituras do D1, e a inundação vira negação de serviço do Worker (mitigação de borda a verificar na P1.8).

## 9. Riscos

| Risco | Efeito | Mitigação |
|---|---|---|
| Tempo por mensagem maior que 10 ms (validação, JSON, *fan-out*) | Mais duração | Medir na P1.0 com as métricas de CPU e de duração por invocação do Workers Observability/Analytics. Dentro do Worker e do DO, `Date.now()` e `performance.now()` só avançam após I/O (mitigação de *timing attacks*), então não servem para medir CPU. A margem atual é grande (≤ 32%) |
| Algo impede a hibernação (biblioteca com timer, `waitUntil`, *fetch* pendente) | Duração explode | Teste em staging que verifica a hibernação; revisão de código proíbe timers no DO |
| Mudanças de preço ou de franquia da Cloudflare | Modelo desatualizado | Revisar as fontes a cada fase; o modelo é parametrizado |
| Limite de 10 ms de CPU por requisição no Worker Free | Falha em OAuth ou JWT | Usar WebCrypto (assíncrono, fora do orçamento de JS) e medir. O DO tem 30 s por evento |
| Plataforma derruba as conexões em deploys | Rajada de reconexões; cada uma repete admissão, presença e gravação de chat | Modelado (2 deploys/dia). *Backoff* com *jitter*; deploys fora do horário nobre; o *snapshot* inteiro é barato |
| Comportamento não documentado ao estourar a franquia de DO (conexões abertas?) | UX incerta | Testar em staging com uma conta de teste, de forma controlada |

## 10. Fontes

Documentação oficial da Cloudflare, consultada em 2026-12-05:
- Workers, preços: <https://developers.cloudflare.com/workers/platform/pricing/> (modificada em 2026-12-03)
- Workers, limites: <https://developers.cloudflare.com/workers/platform/limits/>
- Static Assets, cobrança e limites: <https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/>
- Durable Objects, preços: <https://developers.cloudflare.com/durable-objects/platform/pricing/> (modificada em 2026-11-13)
- Durable Objects, limites: <https://developers.cloudflare.com/durable-objects/platform/limits/>
- Ciclo de vida de um DO: <https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/>
- WebSockets e hibernação: <https://developers.cloudflare.com/durable-objects/best-practices/websockets/>
- D1, preços e limites: <https://developers.cloudflare.com/d1/platform/pricing/> · <https://developers.cloudflare.com/d1/platform/limits/>

Pontos que a documentação não resolve e que a P1.0 precisa medir:
- **Armazenamento por objeto no Free:** a tabela de limites diz 10 GB, a FAQ diz 1 GB. Irrelevante para a Vizin, que usa kB por sala.
- **Número exato de WebSockets por objeto:** a API aceita até 32.768. O limite prático é CPU.
- **Comportamento das conexões abertas** quando a franquia de requisições de DO acaba.
