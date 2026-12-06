# Orçamento de infraestrutura — custo operacional zero

**P0.5 · Versão 1 · 2026-12-05**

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
3. **O heartbeat precisa ser uma auto-resposta.** Um `"ping"` respondido por `setWebSocketAutoResponse` não acorda o objeto e não é cobrado. O mesmo heartbeat como mensagem de aplicação custa até 7% da franquia de requisições com 100 usuários em 12 h, e ainda acorda a sala a cada 30 s.
4. **Gravações são caras; leituras são baratas.** Posições, presença e chat recente ficam na memória e no **anexo do WebSocket**, que sobrevive à hibernação. O SQLite só recebe o que precisa durar.
5. **O dia da franquia vira às 21h de Brasília, no horário nobre.** O pico brasileiro (19h–23h) fica dividido entre dois "dias" de franquia. Isso ajuda, porque metade do pico conta no dia seguinte. Mas também significa que uma franquia esgotada às 20h derruba o serviço na hora de maior uso, até as 21h.

## 2. Premissas do modelo

| Premissa | Valor | Por quê / como validar |
|---|---|---|
| Capacidade da sala | 30 | Legibilidade de A Resenha (154 tiles, 23 assentos). Medir na P1.0 |
| Sessão média | 40 min | Medir na alpha |
| Reconexões extras | 2 por usuário-hora | Rede móvel, troca de aba, deploy. Medir |
| Chamadas HTTP por sessão | 6 | Sessão, perfil, amigos, bloqueios, configuração |
| Logins | 25% das sessões; 4 requisições cada | Sessão de 30 dias; OAuth com redirecionamento e *callback* |
| Tempo cobrado por mensagem | **10 ms** + 0,05 ms por destinatário | Conservador. É o valor do exemplo oficial de hibernação. Medir: a validação de movimento é O(segmento) |
| Tempo por conexão | 50 ms | Aceite, *snapshot*, presença |
| Linhas gravadas no DO | 3 por conexão | O chat recente vai para o SQLite só quando a conexão fecha. Ver a alternativa descartada |
| D1 | 60 linhas lidas e 6 gravadas por sessão, mais 2 por login | Sessão, perfil, amigos e bloqueios; último acesso, contador de uso, presença (entrada e saída) e registro de acesso |

**Perfis de interação** (mensagens recebidas por usuário por minuto, com a mistura de movimento, chat, emotes e interações):

| Perfil | msg/min | Exemplo |
|---|---:|---|
| Calmo | 3 | Sentado conversando de vez em quando: 1 clique de caminhada, 0,5 chat, emote ocasional |
| Típico | 10 | Explora por clique, conversa: 5 cliques ou amostras de teclado, 1,5 chat, 1 emote ou interação, sobra para *typing*/olhar |
| Intenso | 40 | Anda de teclado boa parte do tempo (amostras a 2 Hz quando em movimento), conversa muito |

## 3. Cenários: 10, 20, 30, 50 e 100 simultâneos

"Simultâneos" é a concorrência média sustentada durante as "horas/dia" indicadas. Cada célula é a porcentagem da franquia diária. ⚠️ indica mais de 80% e ❌ indica estouro.

<!-- tabelas:inicio -->
#### Perfil Calmo: 3 msg/min por usuário (0.5 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 3.600 | 0,3% | 0,3% | 0,0% | 0,2% | 0,0% | 0,2% | Workers req. 0,3% |
| 10 | 6 | 1 | 10.800 | 0,8% | 0,8% | 0,1% | 0,6% | 0,1% | 0,6% | Workers req. 0,8% |
| 10 | 12 | 1 | 21.600 | 1,7% | 1,5% | 0,2% | 1,3% | 0,2% | 1,2% | Workers req. 1,7% |
| 20 | 2 | 1 | 7.200 | 0,6% | 0,5% | 0,1% | 0,4% | 0,1% | 0,4% | Workers req. 0,6% |
| 20 | 6 | 1 | 21.600 | 1,7% | 1,5% | 0,2% | 1,3% | 0,2% | 1,2% | Workers req. 1,7% |
| 20 | 12 | 1 | 43.200 | 3,4% | 3,0% | 0,5% | 2,5% | 0,4% | 2,3% | Workers req. 3,4% |
| 30 | 2 | 1 | 10.800 | 0,8% | 0,8% | 0,1% | 0,6% | 0,1% | 0,6% | Workers req. 0,8% |
| 30 | 6 | 1 | 32.400 | 2,5% | 2,3% | 0,4% | 1,9% | 0,3% | 1,8% | Workers req. 2,5% |
| 30 | 12 | 1 | 64.800 | 5,0% | 4,5% | 0,8% | 3,8% | 0,6% | 3,5% | Workers req. 5,0% |
| 50 | 2 | 2 | 18.000 | 1,4% | 1,3% | 0,2% | 1,1% | 0,2% | 1,0% | Workers req. 1,4% |
| 50 | 6 | 2 | 54.000 | 4,2% | 3,8% | 0,6% | 3,1% | 0,5% | 2,9% | Workers req. 4,2% |
| 50 | 12 | 2 | 108.000 | 8,4% | 7,5% | 1,3% | 6,3% | 1,1% | 5,9% | Workers req. 8,4% |
| 100 | 2 | 4 | 36.000 | 2,8% | 2,5% | 0,4% | 2,1% | 0,4% | 1,9% | Workers req. 2,8% |
| 100 | 6 | 4 | 108.000 | 8,4% | 7,5% | 1,3% | 6,3% | 1,1% | 5,9% | Workers req. 8,4% |
| 100 | 12 | 4 | 216.000 | 17% | 15% | 2,5% | 13% | 2,2% | 12% | Workers req. 17% |

#### Perfil Típico: 10 msg/min por usuário (1.5 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 12.000 | 0,3% | 0,7% | 0,1% | 0,2% | 0,0% | 0,2% | DO req. 0,7% |
| 10 | 6 | 1 | 36.000 | 0,8% | 2,0% | 0,4% | 0,6% | 0,1% | 0,6% | DO req. 2,0% |
| 10 | 12 | 1 | 72.000 | 1,7% | 4,0% | 0,7% | 1,3% | 0,2% | 1,2% | DO req. 4,0% |
| 20 | 2 | 1 | 24.000 | 0,6% | 1,3% | 0,3% | 0,4% | 0,1% | 0,4% | DO req. 1,3% |
| 20 | 6 | 1 | 72.000 | 1,7% | 4,0% | 0,8% | 1,3% | 0,2% | 1,2% | DO req. 4,0% |
| 20 | 12 | 1 | 144.000 | 3,4% | 8,0% | 1,6% | 2,5% | 0,4% | 2,3% | DO req. 8,0% |
| 30 | 2 | 1 | 36.000 | 0,8% | 2,0% | 0,4% | 0,6% | 0,1% | 0,6% | DO req. 2,0% |
| 30 | 6 | 1 | 108.000 | 2,5% | 6,0% | 1,2% | 1,9% | 0,3% | 1,8% | DO req. 6,0% |
| 30 | 12 | 1 | 216.000 | 5,0% | 12% | 2,4% | 3,8% | 0,6% | 3,5% | DO req. 12% |
| 50 | 2 | 2 | 60.000 | 1,4% | 3,4% | 0,7% | 1,1% | 0,2% | 1,0% | DO req. 3,4% |
| 50 | 6 | 2 | 180.000 | 4,2% | 10% | 2,0% | 3,1% | 0,5% | 2,9% | DO req. 10% |
| 50 | 12 | 2 | 360.000 | 8,4% | 20% | 4,0% | 6,3% | 1,1% | 5,9% | DO req. 20% |
| 100 | 2 | 4 | 120.000 | 2,8% | 6,7% | 1,3% | 2,1% | 0,4% | 1,9% | DO req. 6,7% |
| 100 | 6 | 4 | 360.000 | 8,4% | 20% | 4,0% | 6,3% | 1,1% | 5,9% | DO req. 20% |
| 100 | 12 | 4 | 720.000 | 17% | 40% | 8,0% | 13% | 2,2% | 12% | DO req. 40% |

#### Perfil Intenso: 40 msg/min por usuário (3 de chat)

| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 2 | 1 | 48.000 | 0,3% | 2,5% | 0,5% | 0,2% | 0,0% | 0,2% | DO req. 2,5% |
| 10 | 6 | 1 | 144.000 | 0,8% | 7,4% | 1,5% | 0,6% | 0,1% | 0,6% | DO req. 7,4% |
| 10 | 12 | 1 | 288.000 | 1,7% | 15% | 2,9% | 1,3% | 0,2% | 1,2% | DO req. 15% |
| 20 | 2 | 1 | 96.000 | 0,6% | 4,9% | 1,0% | 0,4% | 0,1% | 0,4% | DO req. 4,9% |
| 20 | 6 | 1 | 288.000 | 1,7% | 15% | 3,1% | 1,3% | 0,2% | 1,2% | DO req. 15% |
| 20 | 12 | 1 | 576.000 | 3,4% | 30% | 6,1% | 2,5% | 0,4% | 2,3% | DO req. 30% |
| 30 | 2 | 1 | 144.000 | 0,8% | 7,4% | 1,6% | 0,6% | 0,1% | 0,6% | DO req. 7,4% |
| 30 | 6 | 1 | 432.000 | 2,5% | 22% | 4,8% | 1,9% | 0,3% | 1,8% | DO req. 22% |
| 30 | 12 | 1 | 864.000 | 5,0% | 44% | 9,6% | 3,8% | 0,6% | 3,5% | DO req. 44% |
| 50 | 2 | 2 | 240.000 | 1,4% | 12% | 2,6% | 1,1% | 0,2% | 1,0% | DO req. 12% |
| 50 | 6 | 2 | 720.000 | 4,2% | 37% | 7,8% | 3,1% | 0,5% | 2,9% | DO req. 37% |
| 50 | 12 | 2 | 1.440.000 | 8,4% | 74% | 16% | 6,3% | 1,1% | 5,9% | DO req. 74% |
| 100 | 2 | 4 | 480.000 | 2,8% | 25% | 5,2% | 2,1% | 0,4% | 1,9% | DO req. 25% |
| 100 | 6 | 4 | 1.440.000 | 8,4% | 74% | 16% | 6,3% | 1,1% | 5,9% | DO req. 74% |
| 100 | 12 | 4 | 2.880.000 | 17% | 148% | 31% | 13% | 2,2% | 12% | DO req. 148% ❌ |

#### Concorrência máxima sustentável (100% de alguma franquia) e com folga de 50%

| Perfil | 2 h/dia | 6 h/dia | 12 h/dia | 24 h/dia | 6 h/dia a 50% |
|---|---:|---:|---:|---:|---:|
| Calmo | 3571 | 1190 | 595 | 297 | 595 |
| Típico | 1492 | 497 | 248 | 124 | 248 |
| Intenso | 404 | 134 | 67 | 33 | 67 |

#### Salas que nunca hibernam (pior caso de duração)

| Salas acordadas | 6 h/dia | 12 h/dia | 24 h/dia |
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

| Simultâneos, 12 h/dia | Msgs extras/dia | DO req. extras | % da franquia |
|---:|---:|---:|---:|
| 10 | 14.400 | 720 | 0,7% |
| 20 | 28.800 | 1.440 | 1,4% |
| 30 | 43.200 | 2.160 | 2,2% |
| 50 | 72.000 | 3.600 | 3,6% |
| 100 | 144.000 | 7.200 | 7,2% |
<!-- tabelas:fim -->

### Leitura dos resultados

- **No perfil Típico, a alpha cabe com folga.** Com 30 simultâneos por 12 h, o maior consumo é 12% das requisições de DO.
- **O gargalo é a requisição de DO por mensagem recebida.** No perfil Intenso com 100 simultâneos por 12 h, o consumo chega a 148%. Então a frequência de envio do cliente é a alavanca principal: amostragem de teclado, coalescência de eventos e limites por usuário.
- **Duração não é problema enquanto a sala hiberna.** O máximo é 31% no pior cenário de mensagens. Ela vira o problema assim que algo impedir a hibernação: duas salas acordadas o dia todo estouram a franquia (166%).
- **No perfil Calmo, o gargalo passa a ser o Worker.** As conexões e chamadas HTTP pesam mais que as mensagens. Por isso a interface não deve fazer *polling*: presença de amigos e notificações vêm pelo WebSocket.
- **A concorrência "máxima sustentável" da tabela é só um teto teórico das franquias.** Valores acima de ~100 esbarram antes em limites não modelados: CPU de uma sala (*single-thread*), *fan-out* de mensagens, banda do cliente e legibilidade. Só valem depois de um teste de carga ([estratégia de qualidade](quality-strategy.md#7-carga)).
- **Picos:** a franquia é diária, não por segundo. Um pico de 100 pessoas por 30 min no perfil Intenso custa 120.000 mensagens, ou ~6% das requisições de DO. O risco de pico é de **CPU por sala e de experiência**, não de franquia. A ocupação por sala limita isso ([§5](#5-limites-iniciais)).

## 4. Custo de manter salas ativas com poucas mensagens

| Situação | Custo por dia |
|---|---|
| Sala vazia, objeto inativo | 0 |
| Sala com pessoas paradas e heartbeat por **auto-resposta** | ~0 de duração (o objeto hiberna 10 s após o último evento); 0 de requisições |
| Sala com pessoas paradas e heartbeat como **mensagem de aplicação** a cada 30 s | Acorda a sala a cada poucos segundos. Com 30 pessoas são 86.400 mensagens/dia (4.320 requisições, ~4%) e duração quase contínua |
| Sala **sem hibernar** por 24 h (timer, I/O pendente, `ws.accept()` comum, conexão de saída aberta) | **10.800 GB-s = 83% da franquia** |
| Duas salas sem hibernar por 24 h | 166%: **estoura** |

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
| Movimento (clique ou amostra de teclado) | 3/s | 6 |
| Chat | 1 a cada 1,5 s; 20/min | 3 |
| Emote | 1 a cada 2 s | 2 |
| Interação com móvel | 2/s | 4 |
| Troca de aparência | 6/min | 2 |
| Total por conexão | 8/s | 16 |
| Tamanho | 2 KB por mensagem; chat com até 200 caracteres | — |

**Uso diário**
- Teto de **6.000 mensagens recebidas por conta por dia**, cerca de 10 h no perfil Típico.
- Ao atingir o teto, a conta passa ao modo econômico: amostra de teclado a 1 Hz e chat com 1 mensagem a cada 3 s.
- Não há teto de tempo online: o produto é social, e o custo é das mensagens, não do tempo conectado.

## 6. Medição do consumo

A Cloudflare não expõe um contador de franquia ao próprio Worker. A Vizin mantém o seu.

1. **Cada sala conta** conexões e mensagens recebidas na memória e no anexo das conexões. Quando uma conexão fecha, a sala grava o acumulado numa linha `usage_daily(dia_utc, sala)` no D1. É 1 gravação por sessão, já incluída no modelo.
2. **O Worker consulta** essa tabela na admissão (no *upgrade* do WebSocket), com cache de 60 s na memória do isolate. O custo são poucas linhas lidas.
3. **Reconciliação (opcional, depende de aprovação):** um *cron trigger* a cada 30 min consulta a API GraphQL de Analytics da Cloudflare e grava o consumo oficial. Isso exige um token de API só de leitura, guardado como *secret*.

O contador próprio subestima o consumo real: não vê *retries*, erros nem chamadas de administração. Por isso os limiares da §7 têm margem.

## 7. Comportamento seguro quando as franquias acabam

| Modo | Gatilho (maior % entre as franquias, no dia UTC) | Comportamento |
|---|---|---|
| **Normal** | < 60% | — |
| **Econômico** | 60–80% | Teclado amostrado a 1 Hz; indicador de digitação desligado; não abre novas instâncias de sala; aviso discreto para administradores |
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
- **Limites por conta e por IP** em memória no Worker e na sala.
- **Regra de *rate limiting* do Cloudflare** na zona, se o plano gratuito oferecer: **verificar na P1.8**.
- **Lista de permissão na alpha:** contas fora dela nem chegam à sala.

## 9. Riscos

| Risco | Efeito | Mitigação |
|---|---|---|
| Tempo por mensagem maior que 10 ms (validação, JSON, *fan-out*) | Mais duração | Medir na P1.0 com `performance.now()` e Analytics; a margem atual é grande (≤ 31%) |
| Algo impede a hibernação (biblioteca com timer, `waitUntil`, *fetch* pendente) | Duração explode | Teste em staging que verifica a hibernação; revisão de código proíbe timers no DO |
| Mudanças de preço ou de franquia da Cloudflare | Modelo desatualizado | Revisar as fontes a cada fase; o modelo é parametrizado |
| Limite de 10 ms de CPU por requisição no Worker Free | Falha em OAuth ou JWT | Usar WebCrypto (assíncrono, fora do orçamento de JS) e medir. O DO tem 30 s por evento |
| Plataforma derruba as conexões em deploys | Rajada de reconexões | *Backoff* com *jitter*; o *snapshot* inteiro é barato |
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
