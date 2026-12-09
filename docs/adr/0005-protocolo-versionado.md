# ADR-0005 — Protocolo multiplayer versionado: JSON, *snapshot* + eventos, época da sala

**Situação:** Proposta · **Data:** 2026-12-05 · **Revisão 1.1:** 2026-12-06 · **Revisão 1.2:** 2026-12-06 · **Revisão 1.3:** 2026-12-06 · **Revisão 1.4:** 2026-12-07 · **Revisão 1.5:** 2026-12-07 · **Revisão 1.6:** 2026-12-09 · **Fase:** P0.5

> **Revisão 1.1** ([registro](../p0.5-product-architecture.md#revisão-11--contratos-de-arquitetura)):
> - **Idempotência:** os *nonces* guardados só no anexo da conexão não deduplicavam após reconexão. Passam a valer **sessão do cliente + sequência**, com um marco persistido ao fechar a conexão e garantias de reenvio explícitas.
> - **Relógio:** separados heartbeat, medição de RTT e sincronização de relógio. O `pong` da auto-resposta é estático e não contém o horário do servidor.
> - **Época e sequência:** definidas as classes de mensagem (estado sequenciado, efêmera, direcionada), o *resync*, o *snapshot* de época e o tratamento de mensagens filtradas por bloqueio. Isso alinha esta ADR com a [arquitetura](../architecture.md).
>
> **Revisão 1.2** (2026-12-06, protocolo **v2**, revisão da movimentação; [ADR-0004 rev. 1.4](0004-movimento-orientado-a-eventos.md#reaplicação-de-entradas-agrupadas-rev-14)):
> - `move.key` e `move.to` aceitam `a` (inteiro, 0–600: a entrada aconteceu `a` ms antes do envio) e `h` (1 a 7 entradas anteriores ainda não enviadas, `[ms, x, y, d]` ou `[ms, x, y, tx, ty]`, instantes inteiros não crescentes e ≥ `a`). O validador recusa qualquer outra forma.
> - O movimento difundido ganha `a` opcional (o movimento começou `a` ms antes do envio; usado na estimativa de latência e para o atraso extra do observador) e `h` opcional: até 7 trechos reaplicados antes dele na mesma mensagem, no formato de `m`.
> - `PROTO_MIN = PROTO_MAX = 2`: um cliente v1 recebe `proto_unsupported` e o aviso "Versão desatualizada — recarregue". Aceitar v1 deixaria esse cliente prever cliques com o caminho antigo, e ele seria corrigido a cada clique.
>
> **Revisão 1.3** (2026-12-06, P1.1, [registro](../p1.1-sincronizacao-avatares.md)) — **aditiva dentro do v2, `PROTO` continua 2:**
> - `look` implementado como na tabela de mensagens: C→S `{t:'look', look, q}` (`q` inteiro ≥ 1; `look` objeto com JSON ≤ 1.200 B, o mesmo teto do `hello`); S→C de **estado** `{t:'look', ep, rs, id, look}`.
> - Servidor: `q ≤ lastQ` → só `ack {q}`, sem efeito (duplicata ou reenvio); senão `sanitizeLook`, grava no anexo com `lastQ = q`, difunde **só se a aparência saneada mudou** e responde `ack {q}` ao autor (a confirmação não depende do eco, que não acontece quando nada muda). *Bucket* novo `look` (0,25/s, rajada 5; revisado antes do merge, era 1/s), contido no `total` (8/s, inalterado).
> - Cliente: uma única `look` em voo; as mais novas se fundem (vence a última); 0,2/s com rajada 4. **Recuperação limitada:** `error rate_limited` com `re: look` ou 5 s sem `ack` devolvem a enviada à fila (a mais nova, se houver, vence) e a próxima tentativa espera 1, 2, 4 e 8 s; na 5ª falha seguida, estaciona até nova gravação ou reconexão. Erro de conteúdo com `re: look` descarta só aquela. Ao reconectar, `q` nunca fica abaixo do `lastQ` do `welcome`; a enviada sem confirmação é dada como recebida se `lastQ ≥ q`, senão reenviada com `q` novo. O `hello` já leva a aparência atual, então ela sobrevive a reconexão, hibernação e *resync*.
> - Cliente v2 anterior à P1.1 não conhece o evento `look`: o validador o recusa, o `rs` fica com buraco e o cliente se recupera pelo *resync* (já previsto). Nenhum cliente antigo trava.
> - **Marco:** além de `lastQ`, o registro do marco (`marks`, SQLite do DO) passa a guardar o **ponto de retomada** (posição e crédito) na mesma linha, sem gravação extra. Antes, esse ponto ficava só na memória do objeto e se perdia se ele hibernasse durante a queda: o avatar voltava ao *spawn* (achado no E2E da P1.1, CA-09). A retomada continua limitada a 60 s e à mesma página (`cs`). **O ponto é de uso único:** toda entrada admitida (`hello`) apaga os pontos guardados daquela identidade, em memória e no SQLite (`UPDATE … WHERE back IS NOT NULL`: grava só se houver ponto). E o ponto só vale se for recente e não futuro, se estiver num tile caminhável e se tiver crédito entre 0 e o teto. Sem isso, um ponto de outra página ou anterior a um deploy sem *hook* voltaria depois de a pessoa ter andado para longe, um teleporte fora do orçamento de deslocamento.
> - Contrato verificado por *golden files* (`tests/protocol/`): uma mensagem canônica de cada tipo, inválidas com o código de erro e a transcrição de uma sessão real.
>
> **Revisão 1.4** (2026-12-07, P1.3a, [registro](../p1.3a-chat-publico.md)) — **aditiva dentro do v2, `PROTO` continua 2:**
> - `chat` implementado como na tabela: C→S `{t:'chat', text, q}` (só essas chaves; `text` ≤ 600 unidades UTF-16 no fio, ≤ 200 grafemas depois da limpeza). S→C efêmera `{t:'chat', id, from, name, text, ts, q?}`: **`name` é novo** (o nickname do anexo, para o cliente não depender da lista de presença ao desenhar), `id` = `<época>-<contador base 36>`, `ts` do relógio da sala, `q` só no eco ao autor. O validador recusa `from`/`name`/`ts`/`id` vindos do cliente.
> - `error` ganha `wait?` (ms, inteiro, modo lento) e `notice` ganha `until?` (fim do modo lento, relógio da sala). Códigos novos de `error` com `re:'chat'`: `chat_empty`, `chat_too_long`, `chat_invalid`, `chat_blocked`, `slow_mode`; `duplicate` quando `q ≤ lastQ` (o cliente trata como confirmado; **corrigido na rev. 1.5**: só quando a `q` foi aceita).
> - Garantias como na tabela de reenvio: com marco, exatamente uma vez (reenvio com a mesma `q`); `lastQ = null`, no máximo uma vez ("não enviada", reenvio manual com `q` nova).
> - Cliente v2 anterior à P1.3a não conhece `chat`: recusa o evento sem `rs`, sem *resync* nem travamento (efêmera).
>
> **Revisão 1.5** (2026-12-07, revisão pré-merge da P1.3a) — **aditiva dentro do v2, `PROTO` continua 2. `lastQ` não prova entrega de chat:** `lastQ` é o marco de todas as operações com `q` (aparência, chat, *probe*), e uma recusa de chat não o avança, mas a operação seguinte com `q` maior, sim. Com a rev. 1.4, uma mensagem recusada cuja resposta se perdeu era dada como entregue depois de outra operação e de uma reconexão.
> - A sala guarda, por `cs`, as `q` de chat **aceitas** (as 16 mais novas) e a partir de qual `q` essa lista é completa. Ficam no anexo e no marco gravado (mesma linha).
> - `welcome` ganha `chat?: {qs, from}` (só com marco). Para uma `q` pendente: `q > lastQ` → reenvio com a mesma `q`; `q ∈ qs` → entregue; `q ≤ lastQ`, fora de `qs` e `≥ from` → **recusada** (`chat_stale`); abaixo de `from` ou sem a lista → **indeterminada**.
> - Resposta a um chat com `q ≤ lastQ`: `duplicate` **só se a `q` foi aceita**; `chat_stale` se foi processada e não aceita; `chat_unknown` se está fora da janela lembrada.
> - Sem marco (`lastQ = null`, deploy sem *hook*): a mensagem fica **indeterminada** ("entrega não confirmada"), não "não enviada" — ela pode ter chegado antes do deploy. Continua sem reenvio automático (no máximo uma vez); a pessoa decide.
> - O cliente tem três desfechos: entregue (só com prova: eco, `duplicate` ou `qs`), recusada (com o código) e indeterminada. Nunca mostra como entregue sem prova.
>
> **Revisão 1.6** (2026-12-09, P1.5a, protocolo **v3**, [registro](../p1.5a-assentos.md)) — assentos com ocupação autoritativa:
> - **C→S** `{t:'sit', seat, q}` (`seat` = id da sala `"<móvel>#<índice>"`, formato fechado) e `{t:'stand', q}`. Só essas chaves: posição e instante nunca vêm do cliente. *Bucket* novo `interact` (2/s, rajada 4, o valor do [orçamento §5](../infrastructure-budget.md#5-limites-iniciais)), contido no `total`.
> - **S→C de estado** `{t:'seat', ep, rs, id, seat | null, t0, dir, m?}` no lugar de `sit`/`stand` separados: `seat` = assento ocupado ou reservado (`null` = em pé); `t0` = quando vale, no relógio da sala; `m`, quando há, é o movimento autoritativo depois do evento (parado no centro do tile de acesso). **Um `move` do avatar também o tira do assento**, a partir do início do movimento (levantar implícito, sem evento a mais).
> - O *snapshot* leva o assento **em cada avatar** (`seat?: {id, t0}` em `AvatarWire`), não numa lista `seats` à parte: mesmo conteúdo, um só lugar para validar.
> - **Movimento nunca entra no assento:** o tile do assento fica dentro do móvel (bloqueado); a posição autoritativa fica no tile de acesso, andável. Retomada, substituição e crédito de correção não mudam.
> - **Regra:** assento existente; ninguém mais o ocupa ou reservou; avatar a até 0,6 tile do centro do acesso (senta agora; o deslocamento até o centro é uma correção da ADR-0004, julgada por `judgeAnchor`: rota livre e crédito suficiente, senão `too_far`) **ou** com um caminho em curso que termina no acesso e chega em até 750 ms (**reserva**: o assento é dele desde já, `t0` = chegada, sem `m`). Um assento por pessoa. Recusas: `error {code, re:'sit', q}` com `seat_taken`, `too_far` ou `no_seat` (esta soma suspeita).
> - **Cancelamento da reserva e levantar implícito:** só um movimento **válido que desloca** (teclado com direção, clique com caminho) levanta ou cancela a reserva. Parar, clicar no próprio acesso, mensagem malformada ou recusada por taxa não levantam; a sala responde `error {code:'seated', re}` ao autor quando o movimento não tem efeito, para que toda mensagem de movimento tenha resposta.
> - **Idempotência:** `sit`/`stand` com `q ≤ lastQ`, o mesmo assento de novo ou `stand` em pé → só `ack {q}`, sem difusão. A confirmação normal é o eco do evento `seat`.
> - **Ciclo de vida:** o assento vive no anexo (sobrevive à hibernação); a ocupação é derivada dos anexos vivos (sem índice que se perca). Fechar a conexão libera; reconexão e substituição (4002) entram em pé no acesso.
> - **Observadores** aplicam `seat` quando o instante desenhado alcança `t0` (linha do tempo por avatar): nunca sentado antes de a caminhada terminar na tela.
> - **`PROTO_MIN = PROTO_MAX = 3`**, como na rev. 1.2 e não pela janela de transição da seção "Evolução": um cliente v2 não conhece o evento `seat` (buraco de sequência a cada assento) e mostraria todos em pé, com a própria interface "sentando" só localmente. Ele recebe `proto_unsupported` (4001) e o aviso "Versão desatualizada — recarregue".

## Decisão

### Transporte, formato e versão
- **Transporte e formato:**
  - WebSocket em `wss://<host>/ws/room/<sala>`;
  - mensagens de **texto JSON** com envelope curto: `{"t":"<tipo>", ...}`;
  - binário só se a P1.0 medir que o JSON pesa em CPU ou banda. Mensagens enviadas são grátis; o custo é por mensagem recebida, não por byte.
- **Versão:**
  - inteiro `proto` (começa em 1), enviado no `hello` com `build` e `catalog` (hash dos catálogos de avatar e cenário);
  - o servidor aceita um intervalo `[min, max]`;
  - fora dele, fecha com **4001** (`proto_unsupported`) e o cliente pede para recarregar.
- **Validação:**
  - cada tipo tem um validador puro em `src/net/` (sem dependência externa);
  - o validador recusa campos desconhecidos;
  - números precisam ser finitos e dentro de faixas;
  - strings têm limite de tamanho e passam por normalização NFC.

### Época, sequência e classes de mensagem

Toda mensagem do servidor pertence a uma de três classes:

| Classe | Exemplos | Destino | Sequência | Perda |
|---|---|---|---|---|
| **Estado** | `join`, `leave`, `move`, `look`, `sit`, `stand`, `interact` (estado visível) | **Todas** as conexões da sala, sem filtro | `ep` + `rs` consecutivo | Buraco ⇒ *resync* |
| **Efêmera** | `chat`, `emote`, `typing` | Todas, **menos** quem bloqueou o autor ou foi bloqueado por ele (filtro no servidor e de novo no cliente) | **Sem `rs`**. Leva `id` do evento para deduplicação visual | Aceita: não há reenvio nem *resync* |
| **Direcionada** | `welcome`, `snapshot`, `move.reject`, `ack`, `error`, `notice`, `time` | Uma conexão | **Sem `rs`** | Não se aplica (resposta a um pedido ou aviso) |

Consequências da separação:
- **O filtro por bloqueio nunca cria buracos de sequência,** porque só atinge mensagens efêmeras. Um avatar bloqueado continua **visível** ([segurança §7](../security-and-safety.md#7-bloqueio-silenciamento-denúncias-e-moderação)), então os eventos de estado dele vão para todos.
- **Mensagens direcionadas não consomem `rs`.** Uma recusa para um cliente não faz os outros verem um buraco.

**Regras de sequência:**
- `rs` é um contador da sala, **na memória**, incrementado a cada evento de estado difundido.
- `ep` (época) é um valor aleatório gerado quando o construtor roda: na primeira vez, após hibernar ou após ser despejado. Uma época nova recomeça `rs` em 0.
- **Na mesma `ep`, o cliente aplica um evento de estado só se `rs = último + 1`:**
  - `rs ≤ último` → duplicado, ignora;
  - `rs > último + 1` → buraco: pede `resync` e descarta eventos até receber o *snapshot*.
- **Mudança de época:**
  - o primeiro evento de estado difundido numa época nova é **precedido** por um `snapshot {ep, rs: 0, ...}` enviado a todas as conexões, e o evento segue com `rs: 1`;
  - o envio é grátis, e o *snapshot* é serializado uma vez por acordada;
  - uma acordada sem evento de estado (ex.: só um pedido `time`) não gera *snapshot*;
  - o cliente que recebe um evento de estado com `ep` desconhecida **sem** o *snapshot* antes trata como buraco e pede `resync`.
- **`resync`:**
  - mensagem cliente → servidor, sem campos;
  - resposta direcionada: `snapshot {ep, rs, avatars[], seats}`;
  - limite de 1 a cada 5 s por conexão;
  - também é usada quando o cliente detecta inconsistência (ex.: evento para um avatar que ele não conhece).
- **`snapshot` e `welcome`:**
  - o `welcome` contém um *snapshot* completo + `you` + `now` + `lastQ` (ver idempotência);
  - o *snapshot* leva o `rs` do último evento já refletido nele; o próximo evento é `rs + 1`;
  - não há *delta log*: o estado efêmero inteiro é pequeno (30 avatares ≈ 9 KB), e o envio é grátis.

### Idempotência e garantias de reenvio

**Identificadores:**
- `cs` é a sessão do cliente: aleatória, 96 bits, gerada a cada carregamento da página;
- `q` é um contador crescente por `cs`, só nas mensagens **com efeito**.

**Marco do servidor** (*high-water mark*): `{userId, cs, lastQ}`.
- Fica no **anexo** enquanto a conexão existe.
- Ao fechar, é gravado na **mesma linha** em que o chat recente do usuário já é gravado ([ADR-0007](0007-camadas-de-persistencia.md)). Não custa gravação extra.
- É consultado só por **5 minutos** após o fechamento (retenção limitada). Depois disso, um `hello` com aquele `cs` é tratado como uma sessão nova.
- Mensagens com `q ≤ lastQ` são descartadas como duplicadas. A sequência do WebSocket é ordenada, então o servidor exige `q > lastQ`.

**Retomada:**
1. o `hello` traz `cs` e `resume`;
2. o `welcome` devolve `lastQ`, ou `null` se o marco não existir (sessão nova, marco expirado, ou sala derrubada por deploy/despejo **antes** de gravar);
3. o cliente mantém uma **caixa de saída** com as mensagens com efeito ainda sem confirmação;
4. as confirmações são implícitas, pelo eco: o próprio `chat` difundido com `q`, o `sit` refletido no estado, ou `ack {q}` quando não há eco.

**Garantia por tipo:**

| Tipo | Natureza | Com `lastQ` conhecido | Com `lastQ = null` |
|---|---|---|---|
| `chat` | **Não idempotente** | Reenvia só `q > lastQ`: **exatamente uma vez** | **No máximo uma vez:** não reenvia sozinho; a mensagem aparece como "não enviada", com botão de tentar de novo |
| `sit`, `stand`, `look` | Idempotente por natureza (define estado) | Reenvia se não confirmada (`look`: P1.1, confirmada por `ack`) | Reenvia (repetir não muda o resultado) |
| `interact` | Pode ser idempotente (estado) ou efêmera | Como `sit` se definir estado; senão, descarta | Descarta |
| `emote` | Efêmera | Não reenvia | Não reenvia |
| `move.*` | Estado contínuo | Não reenvia: o *snapshot* manda | Idem |

**Limites conhecidos:** se a plataforma derrubar a sala sem *hook* (deploy, atualização, despejo), o marco das conexões abertas se perde. Nesse caso vale a coluna `lastQ = null`. **Nunca se perde a garantia de "no máximo uma vez" do chat;** o que se perde é o reenvio automático.

### Relógio: heartbeat, RTT e sincronização

São três mecanismos com finalidades distintas:

| Mecanismo | Como | Para quê | Custo |
|---|---|---|---|
| **Heartbeat** | O cliente envia `"ping"` a cada 25 s. `setWebSocketAutoResponse` responde `"pong"`, **uma string fixa**, sem acordar a sala | Manter a conexão ativa em proxies e NAT; o cliente detecta conexão morta (sem `pong` em 2 intervalos → reconecta); o servidor detecta conexões mortas por `getWebSocketAutoResponseTimestamp(ws)` | Não acorda o objeto; sem cobrança de duração |
| **RTT** | O cliente mede, **com o próprio relógio**, o tempo entre o `"ping"` e o `"pong"` | Estimar a latência de rede (indicador de conexão, escolha do atraso de interpolação) | Zero extra |
| **Sincronização de relógio** | Mensagem `time {c}` (instante do cliente) → resposta direcionada `time {c, s}` (instante do servidor). O `welcome` também traz `now` | Converter os `t0` dos movimentos para o relógio local | Mensagens recebidas (contadas no orçamento) |

- **O `pong` não serve para sincronizar relógio:** é estático e não contém o horário do servidor.
- **Algoritmo de sincronização:**
  - no início de cada conexão, 3 pedidos `time`, espaçados de 1 s;
  - para cada resposta: `rtt = agora − c` e `offset = s − (c + rtt/2)`;
  - adota-se o *offset* da amostra de **menor RTT**, a menos sensível a filas;
  - depois, 1 pedido a cada 5 minutos;
  - se a nova amostra divergir mais de 50 ms, o *offset* é ajustado gradualmente, a no máximo 10 ms por segundo, sem saltos no tempo da simulação.
- **Refinamento passivo, sem custo:** todo evento de estado leva `t0` do servidor. Se um evento chegar "antes" do instante local estimado (`recebido − offset < t0`), o *offset* está adiantado e é corrigido para baixo.
- **Precisão alvo:** ±30 ms. Os eventos usam `t0` do servidor, e o cliente desenha com ~100 ms de atraso ([ADR-0004](0004-movimento-orientado-a-eventos.md)), o que absorve o erro residual.

## Mensagens iniciais (v1; v2 na rev. 1.2)

| Direção | Tipo | Classe | Campos | Notas |
|---|---|---|---|---|
| C→S | `hello` | — | `proto, build, catalog, cs, resume?` | Primeira mensagem; o resto é recusado antes dela |
| S→C | `welcome` | Direcionada | `you, ep, rs, now, lastQ, room{id,version}, avatars[], seats` | Contém o *snapshot* |
| C→S | `time` | — | `c` | Até 3 no início + 1 a cada 5 min |
| S→C | `time` | Direcionada | `c, s` | |
| C→S | `resync` | — | — | ≤ 1 a cada 5 s |
| S→C | `snapshot` | Direcionada (resposta) ou para todos (época nova) | `ep, rs, avatars[], seats` | |
| C→S | `move.to` | — | `to:[x,y], p?, a?, h?` | Clique (C). `a`, `h`: entradas agrupadas (v2) |
| C→S | `move.key` | — | `d, p, a?, h?` | Intenção com âncora (E). `a`, `h`: entradas agrupadas (v2) |
| S→C | `move` | Estado | `ep, rs, id, from, path[] \| {p, d}, t0, ts?, a?, h?` | `a`, `h` (v2): início antes do envio e trechos intermediários do lote |
| S→C | `move.reject` | Direcionada | `p, d, cut?` | `cut: true` = corte por crédito (não é suspeita) |
| C→S | `chat` | — | `text, q` | ≤ 200 caracteres |
| S→C | `chat` | Efêmera | `id, from, name, text, ts, q?` | `q` só no eco para o autor. Sempre texto puro no cliente |
| C→S/S→C | `emote` | — / Efêmera | `id` / `id, from, emote` | Lista fechada; sem `q` |
| C→S | `sit`, `stand` | — | `seat, q` / `q` | v3 (rev. 1.6) |
| S→C | `seat` | Estado | `ep, rs, id, seat \| null, t0, dir, m?` | v3 (rev. 1.6). O primeiro a chegar ao assento vence |
| C→S | `interact` | — | `id, q` | P1.5d |
| S→C | `interact` | Estado | `ep, rs, who, id` | P1.5d |
| C→S | `look` | — | `look, q` | Saneado com `sanitizeLook` |
| S→C | `look` | Estado | `ep, rs, id, look` | |
| S→C | `join`, `leave` | Estado | `ep, rs, avatar` / `ep, rs, id` | |
| S→C | `ack` | Direcionada | `q` | Para mensagens com efeito sem eco natural |
| S→C | `notice` | Direcionada | `code, text?, until?` | Modo de orçamento, aviso de limite, manutenção |
| S→C | `error` | Direcionada | `code, q?` | Mensagem inválida, limite, assento ocupado |
| C→S | `"ping"` | — | — | Texto puro. **Auto-resposta** `"pong"` sem acordar a sala; sem horário |

**Códigos de fechamento:**

| Código | Nome | Quando |
|---|---|---|
| 4000 | `bad_request` | |
| 4001 | `proto_unsupported` | Versão do protocolo fora do intervalo |
| 4002 | `replaced` | Sessão aberta em outra aba |
| 4003 | `unauthorized` | |
| 4004 | `room_full` | |
| 4005 | `budget_closed` | Franquia esgotada (modo Fechado) |
| 4006 | `kicked` | |
| 4007 | `banned` | |
| 4008 | `rate_limited` | |

## Evolução

- **Campo novo e opcional:** mantém o `proto`; o validador do servidor aceita a ausência.
- **Mudança de significado ou remoção:** sobe o `proto`. O servidor aceita `proto-1` por uma janela de transição (ao menos um deploy).
- **Golden files:** `tests/protocol/*.json` traz um arquivo por versão. Os testes de contrato garantem que o servidor aceite todas as versões do intervalo.
