# ADR-0004 — Movimento orientado a eventos com servidor autoritativo, sem *tick* contínuo

**Situação:** Proposta · **Data:** 2026-12-05 · **Revisões:** 1.1 e 1.2, 2026-12-06; 1.3, 2026-12-06; 1.4, 2026-12-06 · **Fase:** P0.5

> **Revisão 1.1** ([registro](../p0.5-product-architecture.md#revisão-11--contratos-de-arquitetura)):
> - A versão 1 combinava amostras de teclado a 2 Hz com interpolação de 150–200 ms. Isso produz movimento entrecortado, porque o buffer de interpolação esvazia entre amostras de 500 ms. O teclado passa a usar **intenção com âncora** (alternativa E), e as amostras viram plano B com o atraso correto.
> - A tolerância fixa de 0,3 tile por mensagem se acumulava com a frequência de envio. Ela é substituída por um **orçamento de deslocamento** baseado no tempo do servidor.
>
> **Revisão 1.2** (2026-12-06):
> - O *bucket* da 1.1 cobrava todo o deslocamento com teto de 0,75 tile, o que cortaria os 3,2 tiles legítimos entre âncoras de 1 s. Agora o **deslocamento autoritativo** (calculado pelo servidor a 3,2 tiles/s) não consome crédito, e só as **correções residuais** pedidas pelas âncoras saem de um *bucket* de 0,32 tile/s com teto de 0,75 tile.
> - Inclui a demonstração do limite `0,75 + 3,52·T`, a validação nas trocas entre teclado e clique, testes de propriedade e a medição de fluidez com trajetórias alinhadas no tempo.
>
> **Revisão 1.3** (2026-12-06, *hardening* da P1.0 com as decisões do proprietário sobre os achados F1–F4 de [p1.0-multiplayer-poc.md §6](../p1.0-multiplayer-poc.md#6-achados-para-o-proprietário)). `v`, `r`, `Cmax`, o salto de 1,5 tile e o limite `0,75 + 3,52·T` **não mudam**:
> - **Crédito por avatar, não por conexão:** substituição (4002) e retomada (`resume`) herdam o crédito, que continua repondo a partir do instante do anexo antigo. Só a entrada no *spawn* recebe crédito novo. Antes, cada `hello` dava 0,75 tile de novo.
> - **Rota da correção exata, e corte e quantização sobre ela:** a correção é validada por uma reta ou por um "L" por eixo, verificados de forma exata (não por amostragem). O corte acontece **ao longo dessa rota**, e a quantização para o fio (1e-3) escolhe um ponto alcançável dela. Antes, o corte era sempre na reta, mesmo com a âncora aceita em L, e podia cair dentro da quina ou do outro lado dela.
> - **F1, opção A:** num pico isolado de +200 ms, aceitam-se cortes pequenos (≤ 2 por pico, cada ≤ 0,25 tile), suavizados sem salto. Correções levam ≥ 120 ms a no máximo 2,4 tiles/s além da caminhada.
> - **F2:** a "latência" do critério de atraso é a completa, do jogador de origem ao observador (A→servidor→B).
> - **F3:** o aquecimento (primeiros 10 s) é medido e reportado à parte.
> - **F4:** o envio do teclado (âncora a cada 1 s) fica como está até as medições reais em staging.
>
> **Revisão 1.4** (2026-12-06, revisão da movimentação após a homologação do PR #8; detalhes em [p1.0-multiplayer-poc.md §9](../p1.0-multiplayer-poc.md#9-revisão-da-movimentação-pós-pr-8)). `v`, `r`, `Cmax`, o salto de 1,5 tile, o limite `0,75 + 3,52·T` e os limites de taxa do servidor **não mudam**:
> - **A resposta local não depende mais da rede.** Toda entrada é aplicada na predição na hora, como no offline. O controle de frequência do cliente (PR #8) passa a limitar só o **envio**: o que se acumula enquanto não há ficha sai numa única mensagem.
> - **Agrupamento de comandos com reaplicação no servidor.** Cada entrada agrupada leva o seu instante relativo e a sua âncora; o servidor as reaplica em ordem, cada uma no seu instante, com as mesmas regras de uma mensagem isolada ([abaixo](#reaplicação-de-entradas-agrupadas-rev-14)).
> - **Observadores:** recebem os trechos intermediários do lote e desenham com atraso extra só o avatar que envia lotes; assim reproduzem a trajetória autoritativa sem saltos.
> - **Clique sem recuo:** o caminho vai direto ao primeiro centro quando o trecho reto está livre (verificação exata); só passa pelo centro do próprio tile quando a reta cortaria uma quina.

## Contexto

No cliente, o movimento hoje é contínuo:
- **Teclado:** intenção normalizada.
- **Clique:** caminho A* até um tile.

O passo é `World.update(dt)` com `moveWithCollision` (raio 0,25 tile, `AVATAR_SPEED` = 3,2 tiles/s).

O servidor precisa impedir teleporte, atravessar paredes e velocidade acima do limite. Ao mesmo tempo, precisa receber poucas mensagens e continuar **elegível à hibernação** ([orçamento](../infrastructure-budget.md)). Os outros clientes precisam ver um movimento **contínuo**, sem paradas e saltos.

## Alternativas comparadas

| # | Abordagem | Mensagens recebidas | Fluidez nos outros clientes | Segurança | Custo de duração | Complexidade |
|---|---|---|---|---|---|---|
| A | Cliente envia a posição a 10–20 Hz e o servidor só repassa | Muito alto: 30 pessoas × 12 h a 10 Hz ≈ 13 M/dia = 650 mil req. (**6,5× a franquia**) | Boa com 100–150 ms de atraso | Nenhuma | Baixo | Baixa |
| B | Servidor simula com *tick* fixo (10–20 Hz) a partir das entradas | Baixo (só mudanças de entrada) | Boa | Alta | **Sala não elegível à hibernação: 83% da franquia por sala por dia** | Alta |
| C | **Destino por clique**: o cliente envia o tile; o servidor roda o mesmo A*, valida e difunde caminho + instante de início; todos simulam o caminho | 1 por clique | **Ótima:** o caminho é determinístico | Alta (o servidor decide o caminho) | Mínimo | Baixa (reaproveita `findPathToNearest`) |
| D | **Amostras de posição de teclado** a 2 Hz, validadas | ~2/s andando, 0 parado | **Entrecortada** com 150–200 ms de atraso: o buffer esvazia entre amostras de 500 ms. Fica contínua só com **≥ 650 ms** de atraso (intervalo + *jitter*), o que descasa movimento, balões e emotes | Média-alta | Mínimo | Média |
| D′ | Amostras de teclado a 5 Hz com 300 ms de atraso | ~5/s andando | Boa | Média-alta | Mínimo | Média; custa **2,5×** as mensagens de D |
| E | **Intenção de teclado com âncora**: o cliente envia mudanças de direção (8 direções ou parar) com a posição local naquele instante e reancora a cada 1 s em linha reta. Todos simulam a intenção com o mesmo `moveWithCollision`. O servidor avalia a posição **sob demanda**, quando chega o próximo evento | ~1–2/s ao manobrar; 1/s em linha reta; 0 parado | **Boa com ~100 ms de atraso:** entre mensagens o movimento é previsto pela regra, não interpolado entre pontos | Alta, com o orçamento de deslocamento | Mínimo | Alta: correções e suavização |

## Decisão

- **Clique: C. Teclado: E (intenção com âncora).**
- **Plano B, se a P1.0 reprovar E:** D com atraso de interpolação **adaptativo** de pelo menos `intervalo + jitter p95` (≥ 650 ms a 2 Hz), ou D′ se o orçamento comportar. A troca é decidida pelos critérios de validação abaixo, não por preferência.
- **O servidor é autoritativo e orientado a eventos:**
  - não há *tick* nem timer;
  - o estado de movimento de cada avatar fica no anexo: `{âncora p0, t0 do servidor, intenção | caminho, crédito de deslocamento}`;
  - a posição em qualquer instante é avaliada sob demanda, integrando `moveWithCollision` desde `t0`, com o mesmo código do cliente (`src/core/motion.ts`, puro). Isso é feito ao validar a próxima mensagem e ao montar o *snapshot*.

### Teclado (E): mensagens e simulação

- **Cliente → servidor:** `move.key {d, p, q}`, em que `d` é a direção quantizada em 8 valores ou `0` para parar e `p` é a posição local no instante do envio. A mensagem vai:
  - a cada mudança de direção;
  - ao parar;
  - a cada **1 s** de movimento contínuo na mesma direção (âncora).
- **Servidor:**
  1. avalia a posição `ps` do avatar no instante de chegada (relógio do servidor);
  2. trata a diferença `ps → p` como **correção residual** e a valida contra o crédito de correção ([abaixo](#orçamento-de-deslocamento-validação-de-velocidade));
  3. aceita `p`, ou corta a correção até o crédito disponível, como nova âncora com `t0 = agora`;
  4. difunde `move {id, p, d, t0}`.
- **Outros clientes:**
  - simulam a partir da âncora com `moveWithCollision`, convertendo `t0` pelo *offset* de relógio ([ADR-0005](0005-protocolo-versionado.md#relógio-heartbeat-rtt-e-sincronização));
  - desenham com **~100 ms** de atraso, só para absorver o *jitter*;
  - uma âncora nova que diverge da posição desenhada é **mesclada em 100–150 ms**: interpolação da diferença, sem salto.
- **O próprio cliente:** move-se na hora (predição). Só corrige ao receber uma âncora do servidor diferente da sua (corte ou recusa), também mesclada em 100–150 ms.
- **Clique e teclado:** o último comando vence, como hoje. Ao trocar de clique para teclado, o servidor avalia a posição no caminho e a usa como origem.

### Reaplicação de entradas agrupadas (rev. 1.4)

- **Cliente:** aplica cada entrada (tecla, soltar, clique, reancoragem) na predição no instante do input e a registra com `t` local e âncora `p`. Quando há ficha, envia **uma** mensagem: a entrada mais recente como principal, com `a` = ms entre ela e o envio, e as anteriores em `h = [[ms, x, y, d] | [ms, x, y, tx, ty], …]`, da mais antiga para a mais nova (no máximo 8 entradas). Um lote cuja entrada mais antiga passa de 450 ms sai com 1 ficha, para nunca exceder a janela abaixo.
- **Servidor:** para cada entrada, em ordem, calcula `t_i = chegada − ms`, limitado a `[max(chegada − 600 ms, t0 do movimento vigente, instante do último julgamento de crédito), chegada]` e não decrescente. Avalia `ps` em `t_i`, julga a âncora (crédito, rota exata, salto) e começa o movimento da entrada em `t_i`. O estado final é difundido numa só mensagem, com `t0` possivelmente anterior à chegada e com os trechos intermediários (`h`).
- **Invariantes:**
  - uma mensagem continua custando **uma** ficha do *bucket* `move` (3/s, rajada 6), quantas entradas tiver: o agrupamento não amplia a frequência;
  - nenhum `t_i` é anterior ao movimento vigente: a reaplicação só reescreve o trecho que ainda não foi confirmado, e não ganha tempo de caminhada (um "comecei a andar há 600 ms" logo depois de um movimento confirmado anda só desde ele);
  - entre `t_i` e `t_{i+1}` o deslocamento é o autoritativo, a `v` com colisão; as correções saem do mesmo crédito. A história autoritativa final é uma sequência de trechos desse tipo, então o limite `Cmax + (v + r)·T` vale para ela como antes;
  - a janela de 600 ms limita quanto do passado recente um observador pode ver corrigido de uma vez (suavizado, nunca salto acima de 2 tiles).
- **Observadores:** dos trechos de um lote que já começaram no instante desenhado, só o último vale (uma correção suavizada, ≥ 120 ms, ≤ 2,4 tiles/s além da caminhada); os que ainda não começaram entram na fila e são reproduzidos exatamente. Um avatar que envia lotes passa a ser desenhado mais atrás (atraso extra por avatar, até 600 ms, subindo no máximo 20% mais devagar que o tempo real e voltando a zero após 8 s sem atraso), para que os lotes seguintes cheguem antes de começar. Movimentos comuns (`a` = 0) não mexem nele. Só o estado final foi medido antes: até 108 tiles/min de correção e saltos para quem observa.

### Orçamento de deslocamento (validação de velocidade)

O problema da versão 1: uma tolerância fixa por mensagem (`+0,3 tile`) dá mais distância a quem envia mais mensagens. Com 10 mensagens/s, isso somaria 3 tiles/s extras, quase dobrando a velocidade.

A revisão 1.1 trocou a tolerância por um único *token bucket* sobre **todo** o deslocamento, com reposição de `k·v` = 3,52 tiles/s e teto de 0,75 tile. **Esse desenho era inconsistente:** uma âncora legítima enviada após 1 s de caminhada pede 3,2 tiles, mas o crédito nunca passa de 0,75, então todo movimento contínuo seria cortado. A revisão 1.2 separa três grandezas:

| Grandeza | O que é | Quem calcula | Limite |
|---|---|---|---|
| **Deslocamento autoritativo** `A` | O movimento que o servidor **calcula** a partir da intenção (teclado) ou do caminho (clique) aceitos, integrando `moveWithCollision` à velocidade nominal `v` desde `t0` | Servidor, sob demanda | `≤ v · (tempo com movimento ativo)`. A colisão só reduz, e só um modo (intenção ou caminho) está ativo por vez |
| **Correção residual** `c` | A diferença que a âncora do cliente pede em relação à posição autoritativa: comprimento do segmento validado de `ps(t)` até `p` | Cliente propõe, servidor valida | Consome crédito do *bucket* |
| **Crédito de correção** `C` | Folga para divergências legítimas entre a simulação do cliente e a do servidor (variação de latência, arredondamento, quinas) | Servidor | Repõe `r` = 0,32 tile/s; teto `Cmax` = 0,75 tile |

**Regras:**

```
// ao chegar uma âncora p no instante t (relógio do servidor):
ps   ← posição autoritativa em t           // integra a intenção/caminho desde t0 a v = 3,2 tiles/s; não consome crédito
C(t) ← min(Cmax, C(t_ant) + r · (t − t_ant))
c    ← |p − ps|                            // distância cobrada (euclidiana)
rota ← reta ps→p, ou L por eixo (x→y ou y→x), verificadas de forma EXATA com a caixa de colisão (rev. 1.3)
se p é inválido, c > 1,5 ou não há rota livre: recusa (move.reject), âncora fica em ps
pq   ← p quantizado (1e-3) num ponto alcançável de ps pela rota
se |pq − ps| ≤ C(t): aceita pq;            C ← C(t) − |pq − ps|
senão:             corte no ponto DA ROTA a C(t) de ps, quantizado alcançável; C ← ~0; avisa o autor (move.reject {cut: true})
nova origem: âncora aceita, t0 ← t, intenção ← d da mensagem
```

| Parâmetro | Valor inicial | Papel |
|---|---|---|
| `v` | `AVATAR_SPEED` = 3,2 tiles/s | Velocidade nominal do deslocamento autoritativo |
| `r` | 0,32 tile/s (10% de `v`) | Reposição do crédito de correção |
| `Cmax` | 0,75 tile (≈ 230 ms de caminhada) | Teto do crédito: absorve um pico de latência e impede acumular folga parado |

**Por que o movimento legítimo não é cortado.** O cliente e o servidor integram a mesma intenção com o mesmo código. O servidor começa a contar quando a mensagem chega (`t0` = chegada), e o cliente começou ao enviar.
- **Latência constante `L`:** os dois relógios ficam deslocados pelo mesmo `L` no início e na âncora seguinte. A âncora após 1 s pede `p0 + v·1`, e o servidor avalia `ps = p0 + v·1`: **correção zero**.
- **Correção legítima:** é `c ≈ v · |L_k − L_{k−1}|`, a variação de latência entre duas mensagens. Com *jitter* de ±50 ms, isso dá até 0,32 tile por âncora no pior caso, e tipicamente bem menos. Com âncoras a cada 1 s, a reposição de 0,32 tile/s cobre a correção máxima sustentada.
- **Picos isolados:** o teto de 0,75 tile cobre a correção de **entrada** de um pico de até ~230 ms. A de **saída** (o tempo do servidor se comprime de novo) chega com o crédito ainda baixo e pode ser cortada em ~0,2 tile (achado F1 da P1.0). Pela rev. 1.3 (opção A), esse corte pequeno é aceito, suavizado sem salto.

**Demonstração do limite.** Seja `D(t1, t2)` a distância total aceita para um avatar no intervalo `[t1, t2]` do relógio do servidor, com `T = t2 − t1`. Todo deslocamento aceito é autoritativo ou correção, então:

```
D(t1, t2) = A(t1, t2) + Σ c_i     (correções aceitas em [t1, t2])
```

1. **Parte autoritativa:** `A(t1, t2) ≤ v · T`. Ela é a integral de uma velocidade de módulo ≤ `v`, porque `moveWithCollision` nunca acelera e só um modo está ativo por vez. Ao trocar de modo ou receber uma âncora, a integração recomeça da posição aceita, sem sobreposição de intervalos.
2. **Correções:** pelo invariante do *token bucket*, o total consumido num intervalo é ≤ o crédito no início mais a reposição no intervalo: `Σ c_i ≤ C(t1) + r · T ≤ Cmax + r · T`. Cortes consomem exatamente o crédito disponível; recusas não consomem nem deslocam. O *bucket* é **do avatar**: reconexões e substituições herdam `C` com o seu instante, e o único crédito novo vem com a posição fixa do *spawn* (rev. 1.3). Assim, reconectar não abre um segundo *bucket*. A quantização para o fio também é cobrada; com o crédito zerado, sobra um `ε` ≤ 1,42·10⁻³ tile por evento.
3. **Somando:** `D(t1, t2) ≤ v·T + Cmax + r·T = 0,75 + (3,2 + 0,32)·T = 0,75 + 3,52·T`.

**Nenhum dos termos depende do número de mensagens:**
- `A` é uma integral no tempo do servidor, e mensagens não a aceleram;
- o crédito se repõe por tempo, não por mensagem, então mensagens só o dividem;
- ficar parado não acumula mais que `Cmax`.

Em 10 s, o máximo é 35,95 tiles contra 32 nominais (+12%).

**Demais regras:**
- **Excesso de correção sem cruzar parede: corta, não recusa.** Mensagens atrasadas e agrupadas por rede ruim viram uma correção suave, não uma punição.
- **Recusa (parede, tile inválido, salto impossível) e pontos de suspeita:**
  - o servidor devolve `move.reject {p, d}` com a posição autoritativa;
  - mais de 10 recusas por minuto geram aviso; mais de 30, desconexão e registro.
  - Cortes **não** contam como suspeita, a menos que sejam sistemáticos (> 50% das âncoras em 30 s).
- **Alternância entre teclado e clique:**
  - **clique → teclado:** o servidor avalia a posição no caminho no instante da troca. Essa posição é a origem, e a âncora da mensagem `move.key` é uma correção, que consome crédito;
  - **teclado → clique:** o A* parte da posição autoritativa, nunca da posição informada pelo cliente;
  - em nenhum instante há dois movimentos autoritativos somados, e a demonstração acima vale para qualquer sequência de trocas.
- **O tempo usa o relógio do servidor** no início do evento. Nos Workers, `Date.now()` só avança entre operações de I/O, o que basta para o instante de chegada. O relógio e o `t` do cliente nunca entram na validação.

## Critérios de validação na P1.0

Medidos com bots e dois navegadores em staging, sob latência simulada de 50, 150 e 250 ms, com *jitter* de ±50 ms. Cada critério tem relatório reproduzível ([qualidade](../quality-strategy.md#7-carga)).

**Fluidez: trajetórias alinhadas no tempo.**

**Medição:**
- A trajetória de origem `s(t)` (cliente que anda) e a trajetória desenhada no remoto `r(t)` são registradas por quadro, com um relógio comum: os dois clientes na mesma máquina, com a rede emulada, ou com relógios sincronizados e erro conhecido.
- **Atraso** `δ*`: o deslocamento temporal que minimiza `Σ |r(t) − s(t − δ)|` (correlação cruzada). Ele mede o **atraso intencional**: latência + ~100 ms de buffer.
- **Erro de posição:** `e(t) = |r(t) − s(t − δ*)|` com as curvas já alinhadas. Ele mede só a **divergência**, sem confundir atraso com erro. Sem o alinhamento, 100 ms de atraso a 3,2 tiles/s já parecem 0,32 tile de "erro".

| Critério | Meta |
|---|---|
| Atraso `δ*` | ≤ latência **completa** de origem a observador p50 (A→servidor→B; rev. 1.3, F2) + 100 ms + 30 ms, estável (desvio-padrão ≤ 30 ms) |
| Erro alinhado durante o movimento (p95) | ≤ 0,15 tile |
| Erro alinhado máximo, incluindo correções | ≤ 0,40 tile |
| Paradas falsas: o remoto parado ≥ 100 ms enquanto a origem anda em linha reta (já alinhado) | 0 por minuto de movimento |
| Saltos: deslocamento por quadro > 2× o esperado a 3,2 tiles/s | ≤ 1 por minuto, e só em correção de recusa |
| Convergência após parar | Erro alinhado ≤ 0,1 tile em até 300 ms |
| Mensagens recebidas por minuto de teclado contínuo | ≤ 90 (E). Acima disso, o orçamento da [§3](../infrastructure-budget.md#3-cenários-10-20-30-50-e-100-simultâneos) precisa ser refeito |

**Aquecimento (rev. 1.3, F3):** os critérios acima valem depois dos primeiros 10 s de cada conexão, quando o atraso adaptativo já aprendeu a latência. O aquecimento é medido e reportado **à parte** (erro máximo e convergência), sem entrar na aprovação.

**Movimento legítimo:**

| Cenário | Meta |
|---|---|
| **60 s de teclado contínuo**, com curvas a cada 2–5 s, nas três latências e com *jitter* ±50 ms | **0 cortes e 0 recusas**; o crédito mínimo observado fica registrado no relatório |
| 60 s alternando clique e teclado a cada 1–3 s | 0 cortes e 0 recusas |
| Pico isolado de latência de +200 ms (rev. 1.3, F1 opção A) | 0 recusas; **≤ 2 cortes por pico** (entrada e saída), cada um com correção ≤ 0,25 tile; **0 saltos**: a correção é suavizada em ≥ 120 ms, a no máximo 2,4 tiles/s além da caminhada. O erro remoto e a convergência durante o pico são registrados, não são metas |

**Testes de propriedade** (unitários, sobre `src/core/motion.ts`, geradores com semente fixa e milhares de casos):

- **Limite:** para qualquer agenda de mensagens (0,1 a 50 por segundo), qualquer mistura de âncoras adversárias (sempre pedindo o máximo à frente, para trás ou para os lados), qualquer sequência de trocas teclado/clique e qualquer janela `[t1, t2]`, vale `D(t1, t2) ≤ 0,75 + 3,52·(t2 − t1) + ε`, com `ε` de ponto flutuante.
- **Independência da frequência:** para o mesmo cliente adversário, a distância aceita em 10 s com 1, 5, 20 e 50 mensagens por segundo é ≤ 35,95 tiles em todos os casos.
- **Honestidade:** um cliente honesto simulado com variação de latência ≤ 50 ms entre mensagens consecutivas nunca é cortado.
- **Parede:** nenhuma posição aceita fica dentro de um tile bloqueado, e nenhum segmento aceito atravessa um.
- **Rota do corte e da quantização (rev. 1.3):** toda posição aceita ou cortada está no fio, livre e alcançável de `ps` por uma rota exata (reta ou L), inclusive quando a âncora original só era alcançável em L; a distância de `ps` fica ≤ `C(t)` (+ `ε` de quantização).
- **Reconexão (rev. 1.3):** para qualquer agenda de substituições, `close` + `resume` e âncoras adversárias com o avatar parado, a distância aceita fica ≤ `Cmax + r·T` (+ `ε`). Reconectar não soma crédito.

**Segurança** (testes negativos, todos automatizados, contra staging):

| Ataque | Resultado esperado |
|---|---|
| Teleporte (âncora a 5 tiles) | Recusa, sem difusão da posição falsa |
| Atravessar parede, quina e móvel bloqueante | Recusa |
| Velocidade 1,5× constante | Cortes; deslocamento aceito ≤ `0,75 + 3,52·T` |
| **Frequência alta**: 20 mensagens/s, cada uma pedindo +0,3 tile além da posição autoritativa | Distância aceita em 10 s ≤ 35,95 tiles (igual à de quem envia 1/s) |
| **Alternância rápida teclado/clique** (a cada 100–200 ms), com âncoras adiantadas | Distância aceita ≤ `0,75 + 3,52·T`; nenhum ganho por troca |
| Rajada após 5 s parado | Ganho ≤ `Cmax` = 0,75 tile |
| Âncora com `t` do cliente adulterado | Sem efeito (só o relógio do servidor conta) |
| Retomada de posição falsa após reconexão | Ignorada ([arquitetura §4](../architecture.md#reconexão)) |
| **Reconexões ou substituições sucessivas** para recarregar o crédito (rev. 1.3) | Crédito herdado; a distância aceita parado fica ≤ `Cmax + r·T` |

**Se E reprovar** em fluidez ou custo, testar D com atraso adaptativo e D′ nos mesmos critérios, e registrar a escolha numa revisão desta ADR.

## Consequências

- **Nenhum *tick* e nenhum timer:** a sala permanece elegível à hibernação entre eventos.
- **O custo cresce com a atividade, não com o número de pessoas paradas.**
- **A* no servidor por clique:** ~11 ms em 128×128 sem otimização (D8). A Resenha tem 14×11, então o custo é desprezível.
- **Folga máxima: 0,32 tile/s de correção (10% de `v`) + `Cmax` = 0,75 tile de vantagem pontual.** É um risco aceito para um mundo social, sem competição por posição. Rever se surgirem minijogos com disputa.
- **`src/core/motion.ts` passa a concentrar regras críticas:** avaliação sob demanda (deslocamento autoritativo), crédito de correção, validação de segmento. Exige os testes de propriedade acima.
- **Avatares não colidem entre si** (D9). Isso continua assim: não há disputa de espaço, só de assentos.
