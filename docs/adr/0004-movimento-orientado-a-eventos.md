# ADR-0004 — Movimento orientado a eventos com servidor autoritativo, sem *tick* contínuo

**Situação:** Proposta · **Data:** 2026-12-05 · **Revisão 1.1:** 2026-12-06 · **Fase:** P0.5

> **Revisão 1.1** ([registro](../p0.5-product-architecture.md#revisão-11--contratos-de-arquitetura)):
> - A versão 1 combinava amostras de teclado a 2 Hz com interpolação de 150–200 ms. Isso produz movimento entrecortado, porque o buffer de interpolação esvazia entre amostras de 500 ms. O teclado passa a usar **intenção com âncora** (alternativa E), e as amostras viram plano B com o atraso correto.
> - A tolerância fixa de 0,3 tile por mensagem se acumulava com a frequência de envio. Ela é substituída por um **orçamento de deslocamento** baseado no tempo do servidor.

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
  2. valida `p` contra `ps` e contra o **orçamento de deslocamento** (abaixo);
  3. aceita `p`, ou a corta até o ponto alcançável, como nova âncora com `t0 = agora`;
  4. difunde `move {id, p, d, t0}`.
- **Outros clientes:**
  - simulam a partir da âncora com `moveWithCollision`, convertendo `t0` pelo *offset* de relógio ([ADR-0005](0005-protocolo-versionado.md#relógio-heartbeat-rtt-e-sincronização));
  - desenham com **~100 ms** de atraso, só para absorver o *jitter*;
  - uma âncora nova que diverge da posição desenhada é **mesclada em 100–150 ms**: interpolação da diferença, sem salto.
- **O próprio cliente:** move-se na hora (predição). Só corrige ao receber uma âncora do servidor diferente da sua (corte ou recusa), também mesclada em 100–150 ms.
- **Clique e teclado:** o último comando vence, como hoje. Ao trocar de clique para teclado, o servidor avalia a posição no caminho e a usa como origem.

### Orçamento de deslocamento (validação de velocidade)

O problema da versão 1: uma tolerância fixa por mensagem (`+0,3 tile`) dá mais distância a quem envia mais mensagens. Com 10 mensagens/s, isso somaria 3 tiles/s extras, quase dobrando a velocidade.

A regra nova é um *token bucket* de distância, por avatar, guardado no anexo:

```
crédito(t) = min(Cmax, crédito(t_ant) + k · v · (t − t_ant))      // t = relógio do servidor na chegada
aceita deslocamento d (comprimento do segmento validado) se d ≤ crédito(t)
crédito ← crédito(t) − d_aceito
```

| Parâmetro | Valor inicial | Papel |
|---|---|---|
| `v` | `AVATAR_SPEED` = 3,2 tiles/s | Velocidade nominal |
| `k` | 1,10 | Folga de 10% para diferenças de relógio e arredondamento |
| `Cmax` | 0,75 tile (≈ 230 ms de caminhada) | Teto do crédito: absorve mensagens que chegam agrupadas por *jitter* e impede acumular crédito parado |

- **Garantia:** em qualquer intervalo de tempo do servidor de duração `T`, a distância total aceita é ≤ `Cmax + k·v·T`. **A garantia não depende do número de mensagens.** Enviar mais mensagens não aumenta o crédito, só o divide. Ficar parado não acumula mais que `Cmax`. Em 10 s, o máximo é 35,95 tiles contra 32 nominais (+12%), e o excedente fica limitado a `Cmax + 10%`.
- **O deslocamento `d` é medido ao longo do segmento validado,** da última posição aceita até `p`. O segmento é amostrado a cada 0,1 tile com o raio de colisão; se cruzar um tile bloqueado, a mensagem é **recusada**.
- **Excesso de distância sem cruzar parede: corta, não recusa.** O servidor aceita o ponto do segmento a `crédito` de distância e devolve essa âncora ao autor. Mensagens atrasadas e agrupadas por rede ruim viram uma correção suave, não uma punição.
- **Recusa (parede, tile inválido, salto impossível) e pontos de suspeita:**
  - o servidor devolve `move.reject {p, d}` com a última posição válida;
  - mais de 10 recusas por minuto geram aviso; mais de 30, desconexão e registro.
  - Cortes **não** contam como suspeita, a menos que sejam sistemáticos (> 50% das mensagens em 30 s).
- **O caminho do clique também consome crédito:** o servidor só aceita um novo `move.to` partindo da posição que ele mesmo avalia.
- **Δt usa o relógio do servidor** no início do evento. Nos Workers, `Date.now()` só avança entre operações de I/O, o que basta para o instante de chegada. O relógio do cliente nunca entra na validação.

## Critérios de validação na P1.0

Medidos com bots e dois navegadores em staging, sob latência simulada de 50, 150 e 250 ms, com *jitter* de ±50 ms. Cada critério tem relatório reproduzível ([qualidade](../quality-strategy.md#7-carga)).

**Fluidez** (trajetória desenhada no cliente remoto × trajetória de origem, amostradas por quadro):

| Critério | Meta |
|---|---|
| Paradas falsas: o remoto parado ≥ 100 ms enquanto a origem anda em linha reta | 0 por minuto de movimento |
| Saltos: deslocamento por quadro > 2× o esperado a 3,2 tiles/s | ≤ 1 por minuto, e só em correção de recusa |
| Erro de posição durante o movimento (p95) | ≤ 0,35 tile |
| Convergência após parar | Erro ≤ 0,1 tile em até 300 ms |
| Mensagens recebidas por minuto de teclado contínuo | ≤ 90 (E). Acima disso, o orçamento da [§3](../infrastructure-budget.md#3-cenários-10-20-30-50-e-100-simultâneos) precisa ser refeito |

**Segurança** (testes negativos, todos automatizados):

| Ataque | Resultado esperado |
|---|---|
| Teleporte (âncora a 5 tiles) | Recusa, sem difusão da posição falsa |
| Atravessar parede, quina e móvel bloqueante | Recusa |
| Velocidade 1,5× constante | Corte; deslocamento aceito ≤ `Cmax + k·v·T` em 10 s |
| **Frequência alta**: 20 mensagens/s, cada uma com +0,3 tile | Distância aceita em 10 s ≤ 35,95 tiles (igual à de quem envia 1/s) |
| Rajada após 5 s parado | Ganho ≤ `Cmax` |
| Âncora com `t` do cliente adulterado | Sem efeito (só o relógio do servidor conta) |
| Retomada de posição falsa após reconexão | Ignorada ([arquitetura §4](../architecture.md#reconexão)) |

**Se E reprovar** em fluidez ou custo, testar D com atraso adaptativo e D′ nos mesmos critérios, e registrar a escolha numa revisão desta ADR.

## Consequências

- **Nenhum *tick* e nenhum timer:** a sala permanece elegível à hibernação entre eventos.
- **O custo cresce com a atividade, não com o número de pessoas paradas.**
- **A* no servidor por clique:** ~11 ms em 128×128 sem otimização (D8). A Resenha tem 14×11, então o custo é desprezível.
- **Folga máxima: 10% de velocidade + `Cmax` de vantagem pontual.** É um risco aceito para um mundo social, sem competição por posição. Rever se surgirem minijogos com disputa.
- **`src/core/motion.ts` passa a concentrar regras críticas:** avaliação sob demanda, orçamento de deslocamento, validação de segmento. Exige testes de propriedade (a garantia acima, com geradores de semente fixa).
- **Avatares não colidem entre si** (D9). Isso continua assim: não há disputa de espaço, só de assentos.
