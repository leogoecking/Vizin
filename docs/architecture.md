# Arquitetura da Vizin — MVP multiplayer

**P0.5 · Versão 1.1 · 2026-12-06 · Situação: proposta, aguardando aprovação do proprietário** (revisão: [registro](p0.5-product-architecture.md#revisão-11--contratos-de-arquitetura))

Este documento define a arquitetura alvo do MVP. As decisões estão nas [ADRs](adr/README.md), os custos no [orçamento](infrastructure-budget.md), as proteções em [segurança](security-and-safety.md) e a ordem de construção no [roadmap](roadmap.md). **Nada aqui está implementado:** a P0.5 só planeja.

---

## 1. Visão geral

```mermaid
flowchart LR
  subgraph Navegador
    UI[Interface DOM<br/>src/ui, src/editor]
    R[Renderizador PixiJS<br/>src/render]
    W[World local<br/>src/core]
    N[Cliente de rede<br/>src/net/client]
  end
  subgraph Cloudflare["Cloudflare (plano Free)"]
    SA[Static Assets<br/>dist/ — grátis]
    WK[Worker<br/>/api/* e /ws/*]
    DO[(RoomDO<br/>1 por sala lógica<br/>SQLite + hibernação)]
    D1[(D1<br/>contas, social, moderação)]
  end
  OAuth[Google / Discord<br/>OIDC · OAuth]

  Navegador -- GET / e assets --> SA
  N -- HTTPS JSON --> WK
  N -- WebSocket --> WK
  WK -- upgrade autenticado --> DO
  WK <--> D1
  DO <--> D1
  WK <--> OAuth
```

| Componente | Responsabilidade | Não faz |
|---|---|---|
| **Static Assets** | Serve o cliente compilado. Funciona mesmo com as franquias esgotadas | Lógica |
| **Worker** | Autenticação OAuth, sessão, API HTTP (perfil, amigos, bloqueios, denúncias, administração), **admissão** nas salas (sessão, `Origin`, lista de permissão, modo de orçamento, lotação) | Estado de sala; laços; timers |
| **RoomDO** | Autoridade de uma sala: presença, movimento, assentos, chat, emotes, interações, limites por usuário, moderação local (silenciar, expulsar) | Contas; amizades; nada fora da própria sala |
| **D1** | Dados persistentes globais ([ADR-0007](adr/0007-camadas-de-persistencia.md)) | Tempo real |
| **Cliente** | Renderiza, prediz o próprio movimento, interpola os outros, aplica *snapshots* e eventos | Decidir regras (o servidor confirma ou recusa) |

## 2. Auditoria da fundação (P0.1–P0.4)

### Reutilizável no servidor (módulos puros, cobertos por testes)

| Módulo | O que o servidor usa | Observação |
|---|---|---|
| `src/core/iso.ts` | `tileCenter`, tipos `Vec2` | — |
| `src/core/map.ts` | `TileMap`, objetos com *footprint* | — |
| `src/core/collision.ts` | `collides`, `moveWithCollision` (raio 0,25) | Base da validação de segmento |
| `src/core/pathfinding.ts` | `findPathToNearest` (A*) | Clique → caminho autoritativo. Aloca buffers por chamada (D8); irrelevante em 14×11 |
| `src/core/direction.ts` | `directionFromVector` | Direção difundida |
| `src/core/world.ts` | Constantes `AVATAR_SPEED`, `AVATAR_RADIUS`; `followPath` como referência | A classe `World` integra por `dt` contínuo, o que é bom para o cliente. O servidor usa funções de avaliação sob demanda (lacuna L2) |
| `src/world/room.ts` | `validateCatalog`, `validateRoom`, `buildRoom` → `RoomScene` (o mesmo `TileMap`), `spawn()`, `zoneAt()` | A sala é empacotada como JSON no Worker. A validação roda nos testes, não no construtor do DO, para ele ser barato |
| `src/world/interact.ts` | `actionsOf`, `actionAt`, `nearestActionOf`, assentos e acessos | Valida `sit`/`interact`: o avatar precisa estar no tile de acesso |
| `src/avatar/outfit.ts` | `validateLook`, `equip` | Validação de aparência |
| `src/avatar/persistence.ts` | `sanitizeLook` (esquema `vizin.avatar-look/1`) | **Pronto para o servidor**: saneia, troca ids e recusa cores fora da paleta. É a função de entrada do `look` |

### Reutilizável no cliente sem mudança
- O renderizador (`src/render/pixi`) e a interface da sala (`src/ui/room-ui.ts`, com *hover*, aviso **E** e mapa de áreas).
- O editor de avatar. A persistência local continua como cache e como modo visitante offline.

### Lacunas

| # | Lacuna | Onde entra |
|---|---|---|
| L1 | Não há camada de rede nem protocolo (`src/net/`) | P1.0 |
| L2 | Falta avaliação de movimento sob demanda e validação de segmento (`src/core/motion.ts`, puro). Hoje só existe a integração por `dt` | P1.0 |
| L3 | O `World` não distingue avatar local (predito) de remoto (interpolado). É preciso um modo "remoto" que siga amostras com atraso de interpolação | P1.1 |
| L4 | `RoomUI` executa ações localmente ("em breve"). As ações precisam virar pedidos ao servidor, com confirmação | P1.4 |
| L5 | Não há estados de assento ocupado, animações de sentar nem emotes (D4). **Assentos resolvidos na P1.5a** (ocupação autoritativa, [registro](p1.5a-assentos.md)); animações e emotes seguem pendentes | P1.5b/P1.5c |
| L6 | Não há identidade: o nome de exibição e o id do jogador são locais | P1.2 |
| L7 | O HUD de depuração aparece na experiência padrão ([dívidas](tech-debt.md)) | P1.1 |
| L8 | O teste de arquitetura cobre `src/core`, `src/world` e `src/avatar`. Precisa cobrir `src/net` e garantir que `server/` não importe `src/render`, `src/ui` nem `src/editor` | P1.0 |
| L9 | Ainda não há medição em GPU integrada nem em mobile (D5). Isso define o público acessível | P1.8 |

### Riscos reais da fundação
- **Desempenho gráfico não comprova capacidade multiplayer.** Os 500 NPCs locais medem renderização, não rede, CPU de sala nem custo.
- **Teclado contínuo é o padrão mais caro de sincronizar.** O orçamento depende de amostrar a 2 Hz ([ADR-0004](adr/0004-movimento-orientado-a-eventos.md)).
- **Catálogo compartilhado:** cliente e servidor precisam da mesma versão de catálogo e de sala. Uma divergência faz o servidor recusar aparências válidas no cliente. O `hello` carrega o hash ([ADR-0005](adr/0005-protocolo-versionado.md)).
- **Determinismo:** a validação e a previsão usam o mesmo código em V8 dos dois lados. A tolerância de velocidade absorve as diferenças de tempo, não de regra.

## 3. Organização do código

```
src/core/        + motion.ts  (avaliação sob demanda, validação de segmento — puro, testado)
src/net/         protocol.ts (tipos + validadores), codes.ts, clock.ts, client.ts (WebSocket, reconexão)
                 → protocol/codes/clock são puros e compartilhados; client.ts só no navegador
server/
  wrangler.jsonc       Worker + assets + binding ROOM (RoomDO) + D1, só desenvolvimento/CI (CR.1.6)
  wrangler.staging.jsonc · wrangler.test.jsonc   modelos dos ambientes remotos; reais em *.local.jsonc (fora do git)
  tsconfig.json        tipos do Workers; inclui src/core, src/world, src/avatar, src/net
  src/index.ts         fetch: roteamento /api/*, /ws/*; nada além de roteamento e admissão
  src/auth/            OAuth (PKCE, state, nonce), sessões, cookies
  src/api/             perfil, amigos, bloqueios, denúncias, administração
  src/room/RoomDO.ts   classe do Durable Object (hibernação)
  src/room/state.ts    reconstrução a partir dos anexos, regras da sala (puro, testável sem runtime)
  src/room/limits.ts   token buckets (puro)
  src/budget.ts        modos de orçamento, contadores
  migrations/          SQL do D1, versionado
```

**Regra:** `server/src/room/state.ts` e `limits.ts` são puros e têm testes com Vitest comum. O `RoomDO` só adapta eventos do runtime para essas funções. É o mesmo princípio usado entre `World` e o renderizador.

## 4. Ciclo de vida de uma conexão

```mermaid
sequenceDiagram
  participant C as Cliente
  participant W as Worker
  participant D as D1
  participant R as RoomDO
  C->>W: GET /ws/room/a-resenha (Upgrade, cookie, Origin)
  W->>W: Origin permitido? modo de orçamento?
  W->>D: sessão (hash) válida? banida? (1 consulta, db.batch)
  W->>R: fetch(upgrade) + X-Vz-Identity {userId, nome, papéis}
  R->>R: lotação? conexão anterior do mesmo usuário → close 4002
  R->>R: ctx.acceptWebSocket(ws, ["u:<id>"]) · serializeAttachment(estado inicial)
  C->>R: hello {proto, build, catalog, cs, resume?}
  R-->>C: welcome {you, ep, rs, now, lastQ, room, avatars, seats}
  C->>R: time {c} ×3 (sincronização de relógio)
  R-->>C: time {c, s}
  R-->>Outros: join {avatar}
  loop eventos
    C->>R: move.to / move.key / chat / sit ...
    R->>R: valida (protocolo → limites → regra) · atualiza anexo
    R-->>Todos: estado {ep, rs, ...} ou efêmera (filtrada por bloqueio)
  end
  C--)R: "ping" a cada 25 s (auto-resposta "pong", sem acordar)
  C->>R: close
  R->>R: grava chat recente + marco {cs, lastQ} (1 linha SQLite) · contadores
  R-->>Outros: leave {id}
```

### Presença
- **Na sala, a presença é derivada das conexões:** `ctx.getWebSockets()` + anexos. Não há uma tabela que possa divergir.
- **Conexões mortas:** sem um *close* limpo, a plataforma entrega `webSocketClose`/`webSocketError` quando detecta. Além disso, a cada evento a sala verifica `getWebSocketAutoResponseTimestamp(ws)`. Sem `ping` há mais de 75 s, a conexão é encerrada e um `leave` é difundido.
- **Presença global** ("amigo online em A Resenha"):
  - na conexão e na saída, a sala grava `presence(user_id, room, since)` no D1;
  - são 2 gravações **por conexão** (reconexões incluídas), já no modelo de orçamento;
  - a lista de amigos consulta essa tabela.

  Não há *push* entre salas no MVP: o cliente atualiza a lista ao abrir o painel e a cada 2 min com ele aberto.

### Snapshot, sequência e época

O contrato completo está na [ADR-0005](adr/0005-protocolo-versionado.md#época-sequência-e-classes-de-mensagem). Resumo:

- **Classes de mensagem:**
  - **estado** (`join`, `leave`, `move`, `look`, `sit`/`stand`/`interact`): vai para todos, com `ep` + `rs` consecutivo;
  - **efêmera** (`chat`, `emote`, `typing`): sem `rs`, filtrada por bloqueio;
  - **direcionada** (`welcome`, `snapshot`, `move.reject`, `ack`, `error`, `notice`, `time`): uma conexão, sem `rs`.

  O filtro de bloqueio e as respostas individuais **nunca criam buracos de sequência**.
- **Snapshot:** para cada avatar, `id, nome, look, p, d, movimento em curso {path | intenção, t0} | null, assento | null`. Ele leva o `rs` do último evento refletido; o próximo evento é `rs + 1`. Tamanho: 30 avatares ≈ 9 KB. O envio é grátis, e é mais simples e robusto que *deltas*.
- **Buraco** (`rs > último + 1`) ou evento para um avatar desconhecido: o cliente envia `resync` (≤ 1 a cada 5 s) e recebe um `snapshot` direcionado. Não há histórico de eventos no servidor.
- **Época:**
  - `ep` muda quando o construtor roda (primeira vez, após hibernar, após despejo) e `rs` recomeça;
  - o **primeiro evento de estado da época nova é precedido** por um `snapshot {ep, rs: 0}` para todas as conexões. O cliente nunca "adivinha" a base;
  - uma acordada sem evento de estado não gera *snapshot*;
  - na hibernação, o estado continua íntegro nos anexos; só o contador muda;
  - no despejo sem conexões, não há quem receba.
- **Ordem:** o DO processa um evento por vez, e o WebSocket preserva a ordem por conexão.

### Relógio
- **Heartbeat** (`"ping"`/`"pong"` por auto-resposta, a cada 25 s): mantém a conexão e detecta conexões mortas. **Não carrega horário.**
- **RTT:** medido pelo cliente, com o próprio relógio, entre `"ping"` e `"pong"`.
- **Sincronização:** `welcome.now` + 3 pedidos `time` no início e 1 a cada 5 min. Usa o *offset* da amostra de menor RTT, com ajuste gradual (≤ 10 ms/s) e refinamento passivo pelos `t0` dos eventos.
- Os instantes de movimento (`t0`) são sempre do servidor ([ADR-0005](adr/0005-protocolo-versionado.md#relógio-heartbeat-rtt-e-sincronização)).

### Reconexão
- **Backoff:** exponencial com *jitter*: 0,5 s, 1 s, 2 s, 4 s… até 30 s.
  - Com `room_full` ou `budget_closed`, o cliente para e mostra o estado.
  - Com `proto_unsupported`, pede para recarregar.
  - Com `banned`, explica o motivo e não tenta de novo.
- **Retomada de posição:**
  - ao fechar, a sala guarda na memória `{userId → última posição, crédito de correção, instante}` por 60 s;
  - o `hello.resume` pede essa posição;
  - se a sala ainda tiver o registro (não hibernou nem foi despejada), o avatar volta ao lugar;
  - senão, entra pelo *spawn*.

  O cliente nunca escolhe a posição de retomada, o que impede teletransporte por reconexão.
- **Crédito de correção** ([ADR-0004 rev. 1.3](adr/0004-movimento-orientado-a-eventos.md#orçamento-de-deslocamento-validação-de-velocidade)): vai junto com a posição. A substituição (4002) herda o crédito do anexo antigo e a retomada herda o crédito guardado com a posição; os dois continuam repondo a partir do instante original. Só a entrada pelo *spawn* recebe crédito novo. Reconexões sucessivas, portanto, não recarregam a folga de correção.
- **Mensagens pendentes:** o cliente mantém uma caixa de saída das mensagens com efeito (`q`) sem confirmação.
  - O `welcome.lastQ` diz até onde o servidor processou.
  - Com `lastQ` conhecido, o cliente reenvia só `q > lastQ`.
  - Com `lastQ = null` (marco expirado após 5 min, ou sala derrubada sem *hook*):
    - o chat **não** é reenviado sozinho: aparece como "não enviada", com a opção de tentar de novo;
    - `sit`, `stand` e `look`, idempotentes, são reenviados.
  - Movimento nunca é reenviado: o *snapshot* manda.
  - Garantias completas na [ADR-0005](adr/0005-protocolo-versionado.md#idempotência-e-garantias-de-reenvio).
- **O marco `{cs, lastQ}`:**
  - fica no anexo e é gravado ao fechar, na mesma linha do chat recente, sem gravação extra;
  - se a reconexão chegar **antes** de a sala perceber que a conexão antiga morreu, a substituição (4002) copia o marco diretamente do anexo antigo.
- **Várias abas:** a conexão nova substitui a antiga (4002). A aba antiga mostra "Vizin aberta em outra aba" e não reconecta sozinha.

### Recuperação após hibernação
1. O runtime recria o objeto e chama o construtor:
   - carrega a sala do bundle (`buildRoom` sobre o JSON embutido; ~1 ms em 14×11, a medir);
   - lê `ctx.getWebSockets()` e `deserializeAttachment()` de cada conexão;
   - reconstrói os índices (assentos ocupados, mapa de usuários);
   - gera uma `ep` nova;
   - **não lê o SQLite** (lazy: só na denúncia, na moderação e na retomada com marco).
2. O evento que acordou o objeto é processado normalmente. Se ele difundir um evento de estado, o `snapshot` da época nova sai antes.
3. Por isso, todo estado que precisa sobreviver entre eventos **vive no anexo**: movimento, crédito de correção, assento, *buckets*, marco de idempotência e chat recente. É atualizado a cada mudança, com no máximo 16 KB por conexão. O orçamento de bytes do anexo é testado.

### Concorrência
- **Dentro de um evento,** validação e mutação acontecem sem `await`. Nada intercala.
- **Assentos:** quem chega primeiro leva. O cliente mostra "sentando…" até a confirmação e recebe `seat_taken` se perder.
- **Aparência:**
  - o cliente salva pela sala (`look`);
  - a sala saneia, difunde e grava no D1 de forma assíncrona, depois da difusão;
  - se a gravação falhar, a sessão segue com a aparência nova e o cliente recebe `notice: look_not_saved`.
- **Ações de moderação em paralelo** (dois moderadores banem a mesma pessoa): as linhas de ação são independentes e o efeito é idempotente.

## 5. Movimento

Resumo da [ADR-0004](adr/0004-movimento-orientado-a-eventos.md):

| Entrada | Cliente | Servidor | Outros clientes |
|---|---|---|---|
| **Clique** | Envia `move.to`. Começa a andar na hora pelo caminho local, que é idêntico ao do servidor quando o estado coincide | Roda o A* da posição atual, que ele mesmo avalia; difunde `move{path, t0}` | Simulam o caminho desde `t0` |
| **Teclado** | Prediz localmente. Envia `move.key {d, p}` na mudança de direção, ao parar e a cada 1 s em linha reta (âncora) | Avalia a posição sob demanda; valida o segmento e o **orçamento de deslocamento**. Aceita, corta até o ponto alcançável ou recusa (`move.reject`) | Simulam a intenção a partir da âncora com o mesmo `moveWithCollision`, com ~100 ms de atraso para *jitter*; correções mescladas em 100–150 ms |

**Orçamento de deslocamento:** o **deslocamento autoritativo** (intenção ou caminho integrados pelo servidor a 3,2 tiles/s) não consome crédito. Só a **correção residual** pedida por cada âncora sai de um crédito que se repõe a 0,32 tile/s, com teto de 0,75 tile. Em qualquer intervalo `T`, a distância aceita é ≤ `3,2·T + 0,75 + 0,32·T = 0,75 + 3,52·T`, **independentemente da frequência de envio** e das trocas entre teclado e clique. Fórmula, critérios de fluidez e testes negativos estão na [ADR-0004](adr/0004-movimento-orientado-a-eventos.md#orçamento-de-deslocamento-validação-de-velocidade).

**Por que não simular continuamente no servidor:** nenhum requisito do MVP precisa disso. Não há física, colisão entre avatares nem disputa por posição. Um *tick* (timer) deixaria a sala não elegível à hibernação, com cobrança contínua: 83% da franquia de duração por sala por dia.

## 6. Dados (D1)

Esquema inicial (a migração `0001` é escrita na P1.2):

| Tabela | Campos principais | Retenção |
|---|---|---|
| `users` | `id`, `handle` (único, normalizado), `display_name`, `created_at`, `status` (ativo, suspenso, banido, excluído), `birth_ym_ok` (booleano: declarou 18+) | Até a exclusão da conta |
| `identities` | `provider`, `subject` (únicos juntos), `user_id`, `created_at` | idem |
| `sessions` | `token_hash` (PK), `user_id`, `created_at`, `expires_at`, `last_seen_at`, `revoked_at`, `ua_family` | 30 dias após expirar |
| `looks` | `user_id`, `look_json` (saneado), `catalog`, `updated_at` | Até a exclusão |
| `friendships` | `a`, `b` (a < b), `status` (pedido_a, pedido_b, aceita), `updated_at` | Até desfazer ou excluir |
| `blocks` | `blocker`, `blocked`, `created_at` | idem |
| `presence` | `user_id`, `room`, `since` | Sobrescrita a cada sessão |
| `reports` | `id`, `reporter`, `target`, `room`, `category`, `note`, `context_json`, `created_at`, `status`, `resolved_by` | 180 dias após a resolução (**proprietário**) |
| `mod_actions` | `id`, `actor`, `target`, `action`, `reason`, `report_id?`, `created_at`, `expires_at?`, `revoked_by?` | 1 ano (**proprietário/jurídico**) |
| `audit_log` | `id`, `actor`, `action`, `subject`, `meta_json`, `created_at` | Somente inserção; 1 ano |
| `usage_daily` | `day_utc`, `room`, `conns`, `msgs` | 90 dias |
| `access_log` | `user_id`, `ip`, `created_at` | **Só se exigido** (Marco Civil, art. 15; jurídico) |

## 7. API HTTP (Worker)

Todas as rotas exigem sessão, exceto as de autenticação. Métodos que alteram estado exigem `Origin` permitido e corpo JSON.

| Rota | Função |
|---|---|
| `GET /api/auth/:provider/start`, `GET /api/auth/:provider/callback`, `POST /api/auth/logout` | OAuth e sessão |
| `GET /api/me`, `PATCH /api/me` | Conta, nome, aparência salva |
| `DELETE /api/me` | Exclusão de conta (LGPD) |
| `GET /api/me/export` | Exportação dos dados (LGPD) |
| `GET/POST/DELETE /api/friends[...]` | Pedidos, aceite, remoção, lista com presença |
| `GET/POST/DELETE /api/blocks[...]` | Bloqueios |
| `POST /api/reports` | Denúncia (a sala anexa o contexto via RPC) |
| `GET /api/status` | Modo de orçamento e horário de reabertura (cacheado) |
| `/api/admin/*` | Painel de moderação, atrás de Cloudflare Access + papel no D1 ([segurança §13](security-and-safety.md#13-procedimentos-administrativos-auditáveis)) |

## 8. Ambientes, deploy e observabilidade

- **Ambientes:**
  - `local`: `wrangler dev` (Miniflare), com D1 local. **Não hiberna.**
  - `staging`: `*.workers.dev`, com D1 próprio. Testes de hibernação, de carga e E2E.
  - `production`.
- **Deploy:** GitHub Actions com `wrangler deploy` e um token de API de escopo mínimo, guardado como *secret* do repositório. Só a partir da `main`, com aprovação manual no *environment* `production`. As *migrations* do D1 rodam antes do deploy do código e são sempre aditivas (expandir e depois contrair).
- **Observabilidade gratuita:**
  - Workers Logs, respeitando o limite gratuito;
  - logs estruturados sem dados pessoais: ids pseudônimos, sem texto de chat e sem IP;
  - contadores `usage_daily`;
  - métricas de cliente opcionais e agregadas, sem terceiros.

## 9. Desempenho e capacidade: o que precisa ser medido

| Métrica | Alvo inicial | Como medir |
|---|---|---|
| Latência de repasse (cliente → sala → outro cliente), Brasil | p95 < 150 ms | Bots em staging com relógio sincronizado |
| CPU por mensagem na sala | < 2 ms (o orçamento assume 10 ms de duração) | Métricas de CPU e duração por invocação (Workers Observability/Analytics); no DO, o relógio não avança durante a execução |
| Tempo do construtor (acordar) | < 5 ms | Log no staging |
| Anexo por conexão | < 4 KB típico, < 16 KB máximo | Teste unitário com o pior caso |
| *Snapshot* com 30 avatares | < 12 KB | Teste unitário |
| Pessoas por sala sem degradação | 30 (meta) | Teste de carga com 30, 50 e 100 bots |
| Hibernação | Sala ociosa hiberna em ≤ 15 s | Teste em staging (duração no Analytics) |
