# ADR-0004 — Movimento orientado a eventos com servidor autoritativo, sem *tick* contínuo

**Situação:** Proposta · **Data:** 2026-12-05 · **Fase:** P0.5

## Contexto

No cliente, o movimento hoje é contínuo:
- **Teclado:** intenção normalizada.
- **Clique:** caminho A* até um tile.

O passo é `World.update(dt)` com `moveWithCollision` (raio 0,25 tile, 3,2 tiles/s).

O servidor precisa impedir teleporte, atravessar paredes e velocidade acima do limite. Ao mesmo tempo, precisa receber poucas mensagens e **hibernar** ([orçamento](../infrastructure-budget.md)).

## Alternativas comparadas

| # | Abordagem | Mensagens recebidas | Segurança | Custo de duração | Complexidade |
|---|---|---|---|---|---|
| A | Cliente envia a posição a 10–20 Hz e o servidor só repassa | Muito alto: 30 pessoas × 12 h a 10 Hz ≈ 13 M/dia = 650 mil req. (**6,5× a franquia**) | Nenhuma | Baixo | Baixa |
| B | Servidor simula com *tick* fixo (10–20 Hz) a partir das entradas | Baixo (só mudanças de entrada) | Alta | **Sala nunca hiberna: 83% da franquia por sala por dia** | Alta |
| C | **Destino por clique**: o cliente envia o tile; o servidor roda o mesmo A*, valida e difunde caminho + instante de início; todos simulam o caminho | 1 por clique | Alta (o servidor decide o caminho) | Mínimo | Baixa (reaproveita `findPathToNearest`) |
| D | **Amostras de teclado validadas**: o cliente prediz localmente e envia a posição a ≤ 2 Hz em movimento, mais uma ao mudar de direção e outra ao parar; o servidor valida velocidade e segmento contra a colisão | ~2/s andando, 0 parado | Média-alta (desvio limitado por tolerância) | Mínimo | Média |
| E | **Intenção de teclado com simulação preguiçosa**: o cliente envia mudanças de direção; o servidor integra `moveWithCollision` desde o último evento quando chega o próximo | ~1–3/s ao manobrar | Alta | Mínimo | Alta (sensível a *jitter*; correções frequentes) |

## Decisão

- **Clique: C. Teclado: D.** Avaliar E na P1.0 como otimização, se as amostras de teclado pesarem no orçamento.
- **O servidor é autoritativo e orientado a eventos:**
  - não há *tick*;
  - o estado de movimento de cada avatar é `{origem, caminho ou amostra, t0}`;
  - a posição em qualquer instante é calculada sob demanda, por exemplo para validar a próxima mensagem ou montar o *snapshot*.
- **Validação de uma amostra de teclado** (pura, em `src/core`, compartilhada):
  1. o tile de destino é andável;
  2. a distância desde a última posição aceita é ≤ `AVATAR_SPEED × Δt_servidor × 1,25 + 0,3 tile`, com Δt medido pelo relógio do servidor e limitado a 1 s;
  3. o segmento não atravessa tiles bloqueados (amostragem a cada 0,1 tile com o mesmo raio de colisão);
  4. se falhar, o servidor responde `move.reject` com a última posição válida, o cliente faz *snap* suave e o evento conta como suspeita (limite de rejeições → *kick*).
- **Interpolação nos outros clientes:**
  - avatares remotos são desenhados ~150–200 ms no passado, com interpolação linear entre amostras;
  - caminhos de clique são simulados deterministicamente desde o `t0` do servidor, menos o *offset* de relógio estimado no `welcome`.
- **Predição só para o próprio avatar,** que responde ao teclado na hora. A reconciliação acontece apenas em `move.reject` e em correções de caminho.
- **Teclado e clique continuam com a regra atual:** o último comando vence. O servidor aplica a mesma regra pela ordem de chegada.

## Consequências

- **Nenhum *tick* e nenhum timer:** a sala hiberna entre eventos.
- **O custo cresce com a atividade, não com o número de pessoas paradas.**
- **A* no servidor por clique:** ~11 ms em 128×128 sem otimização (D8). A Resenha tem 14×11, então o custo é desprezível. Limitar o tamanho de sala e a taxa de cliques mantém isso.
- **Tolerância de velocidade:** permite ao trapaceiro andar até 25% mais rápido e cortar pequenas quinas. É um risco aceito para um mundo social: não há competição baseada em posição. Revisar se surgirem minijogos com disputa.
- **Avatares não colidem entre si** (D9). Isso continua assim e simplifica a autoridade: não há disputa de espaço, só de assentos.
