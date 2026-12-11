# Roadmap de implementação

**P0.5 · Versão 1.1 · 2026-12-06 · Situação: proposta, aguardando aprovação do proprietário**

A fundação (P0.1–P0.5) está concluída com esta fase. Daqui em diante, cada fase:
- é uma entrega incremental, com PR e CI aprovada;
- tem critérios de saída verificáveis e evidências reproduzíveis ([qualidade](quality-strategy.md));
- **só começa com autorização explícita do proprietário.**

**Princípio:** uma **alpha multiplayer fechada** vem antes de qualquer lançamento público. A capacidade gráfica de renderizar 500 avatares (P0.1–P0.4) **não é evidência de capacidade multiplayer**: a capacidade é medida nas fases P1.0, A1 e P1.8.

---

## Visão geral

```mermaid
flowchart TD
  P10[P1.0 Prova de conceito multiplayer<br/>staging · medições] --> P11[P1.1 Sincronização de avatares<br/>protocolo v1]
  P11 --> P12[P1.2 Identidade e autenticação<br/>P1.2a nickname · D1 · sessão<br/>P1.2b deploy de produção · OIDC]
  P12 --> P13[P1.3 Chat e presença<br/>modos de orçamento]
  P13 --> P14[P1.4 Moderação base<br/>painel · auditoria]
  P14 --> A1{{Alpha fechada 1<br/>até 25 convidados}}
  A1 --> P15[P1.5 Mobiliário e emotes]
  A1 --> P16[P1.6 Perfis e amizades]
  P15 --> P17[P1.7 Áudio]
  P16 --> A2{{Alpha fechada 2<br/>até 40 convidados}}
  P17 --> A2
  A2 --> P18[P1.8 Hardening e testes de carga]
  P18 --> P19[P1.9 Lançamento público gratuito]
  J[Avaliação jurídica<br/>S1–S7] -.-> A1
  J -.-> P19
```

**Caminho crítico:** P1.0 → P1.1 → P1.2 → P1.3 → P1.4 → A1. A avaliação jurídica corre em paralelo e bloqueia a A1 (textos mínimos) e a P1.9 (textos revisados e política de idade).

**Homologação (CR.1.5, 2026-12-09):** as versões passam pelo ambiente isolado `test` (Worker `vizin-test`, acesso por convite da P1.0) antes da alpha pública. A estrutura está em revisão, e o provisionamento é do proprietário ([registro](cr.1.5-ambiente-test.md)).

---

## P1.0 — Prova de conceito multiplayer

**Objetivo:** provar a arquitetura com o menor código possível e **substituir as premissas do orçamento por medições**.

**Escopo:**
- `server/` com Wrangler, `RoomDO` com hibernação e auto-resposta de `ping`;
- `src/net/protocol.ts` mínimo: `hello`, `welcome`, `time`, `resync`, `snapshot`, `move.to`, `move.key`, `move`, `move.reject`, `join`, `leave`, com época e `rs` ([ADR-0005](adr/0005-protocolo-versionado.md));
- `src/core/motion.ts`: avaliação sob demanda, validação de segmento e **orçamento de deslocamento** (N2), com testes de propriedade;
- teclado por **intenção com âncora** e plano B por amostras, comparados pelos critérios de fluidez da [ADR-0004](adr/0004-movimento-orientado-a-eventos.md#critérios-de-validação-na-p10);
- reconexão mínima: retomada de posição pelo servidor e *snapshot* novo;
- teste de arquitetura estendido (N3).
- **Deploy manual em staging** (`*.workers.dev`), protegido por Cloudflare Access ou por um token de convite fixo. Ainda não há contas.
- Cliente: um *flag* `?net=staging` conecta e mostra outros avatares. O modo offline continua o padrão.
- **Bots de carga** (Node, WebSocket) parametrizados pelos perfis do orçamento.

**Fora:** autenticação, D1, chat, idempotência de chat (só o contrato é testado com mensagens sintéticas), polimento visual.

**Situação (2026-12-06): encerrada com GO com ressalvas** ([decisão](p1.0-multiplayer-poc.md#7-recomendação-go-com-ressalvas), [pendências](p1.0-multiplayer-poc.md#10-encerramento-da-p10)). Os critérios abaixo **não foram alterados**. Uma caixa só é marcada com evidência suficiente: STAGING para o que exige staging, ou LOCAL/SIMULAÇÃO para o que não exige. O que não foi atendido ou não tem evidência fica desmarcado, com a anotação.

**Critérios de saída:** (situação de cada um, com rótulos STAGING / LOCAL / SIMULAÇÃO / ESTIMATIVA / PENDENTE, em [p1.0-multiplayer-poc.md §4](p1.0-multiplayer-poc.md#4-critérios-de-saída-da-p10))
- [ ] Dois navegadores em redes diferentes se veem andar (clique e teclado). *PENDENTE: dois navegadores homologados no staging, sem registro de redes diferentes.*
- [ ] **Fluidez**, medida por **trajetórias alinhadas no tempo**: o atraso intencional `δ*` é estimado por correlação cruzada e separado do erro de posição. Critérios da [ADR-0004](adr/0004-movimento-orientado-a-eventos.md#critérios-de-validação-na-p10) com 50, 150 e 250 ms de latência e ±50 ms de *jitter*:
  - atraso `δ*` ≤ latência completa origem→observador + 130 ms (ADR-0004 rev. 1.3, F2), medido após 10 s de aquecimento, reportado à parte (F3);
  - erro alinhado p95 ≤ 0,15 tile e máximo ≤ 0,40 tile;
  - sem paradas falsas;
  - saltos ≤ 1/min;
  - convergência ≤ 300 ms.

  Se E reprovar, o plano B é medido e escolhido por esses números.

  *Ressalva: SIMULAÇÃO 180/180. STAGING: erro p95 e δ\* atendem, mas o erro máximo foi 0,866 / 0,471 tile (> 0,40) e houve 1 parada falsa (10 bots). Não atendido em staging.*
- [x] **Movimento legítimo:** *(SIMULAÇÃO nas três latências; STAGING, 10 e 30 bots × 15 min: 0 cortes e 0 recusas)*
  - [x] 60 s de teclado contínuo, com curvas, nas três latências → **0 cortes e 0 recusas**;
  - [x] 60 s alternando teclado e clique → 0 cortes e 0 recusas;
  - [x] pico isolado de +200 ms → 0 recusas, ≤ 2 cortes pequenos (≤ 0,25 tile) suavizados, 0 saltos (ADR-0004 rev. 1.3, F1 opção A);
  - [x] reconexões e substituições não recarregam o crédito; corte e quantização seguem a rota validada (rev. 1.3).
- [x] **Testes de propriedade** do limite de deslocamento em `src/core/motion.ts`:
  - [x] `D ≤ 0,75 + 3,52·T` para qualquer agenda de mensagens, âncora adversária, troca de modo e janela;
  - [x] independência da frequência (1, 5, 20 e 50 msg/s);
  - [x] cliente honesto nunca cortado. *(LOCAL/SIMULAÇÃO; STAGING: 10 e 30 bots × 15 min, 0 cortes e 0 recusas)*
- [ ] **Testes negativos de movimento** (automatizados, contra staging): *PENDENTE contra staging; todos aprovados em LOCAL contra o `RoomCore` real.*
  - [ ] teleporte, parede, quina e móvel → recusa sem difusão;
  - [ ] velocidade 1,5× → corte;
  - [ ] 20 mensagens/s com +0,3 tile cada → distância aceita em 10 s ≤ 35,95 tiles;
  - [ ] alternância rápida teclado/clique com âncoras adiantadas → distância ≤ `0,75 + 3,52·T`, sem ganho por troca;
  - [ ] rajada após ficar parado → ganho ≤ `Cmax` (0,75 tile);
  - [ ] `t` do cliente adulterado → sem efeito;
  - [ ] mais de 30 recusas/min → desconexão.
- [ ] **Testes negativos de reconexão:**
  - [x] `resume` com posição falsa → ignorado (*spawn* ou posição guardada pelo servidor);
  - [x] duas conexões da mesma identidade → a antiga fecha com 4002;
  - [x] `proto` fora do intervalo → 4001;
  - [x] mensagem antes do `hello` → recusa;
  - [x] `resync` acima do limite → recusa;
  - [x] queda de 20 s → reconexão automática com *snapshot* correto; *(LOCAL; STAGING: reconexão automática com posição preservada)*
  - [ ] deploy durante a sessão → todos os bots reconectam em < 60 s sem estado inconsistente. *PENDENTE em staging (LOCAL: reinício do workerd).*
  - Marco `cs/lastQ` com mensagens sintéticas:
    - [x] mensagem repetida com `q ≤ lastQ` → descartada;
    - [x] marco ausente → `lastQ = null`.
- [ ] **Testes de hibernação** (em staging; a hibernação não acontece no ambiente local): *Parcial: `room_wake` com dois sockets no staging (reativação após ociosidade). Os itens abaixo seguem PENDENTES por falta de registro; os timers estão cobertos pelo teste estático.*
  - [ ] sala ociosa por 30 s fica sem duração cobrada no Analytics;
  - [ ] a mensagem seguinte é processada com posições, movimento em curso e crédito de correção intactos (reconstruídos dos anexos);
  - [ ] a época nova gera `snapshot {rs: 0}` antes do primeiro evento de estado;
  - [ ] *heartbeat* por auto-resposta não acorda a sala (sem invocação no Analytics);
  - [ ] o código do DO não agenda timers (teste estático + verificação de duração).
- [ ] **Acesso não autorizado ao staging:**
  - [ ] *upgrade* sem token/Access → 401/403 no Worker, **sem acordar o DO** (requisições de DO inalteradas no Analytics); *Parcial: STAGING 426 sem* upgrade *e 401 sem token; "requisições de DO inalteradas" não registrado.*
  - [x] token inválido ou expirado → 401/403; *(STAGING: token inválido 401; expirado: LOCAL)*
  - [x] `Origin` fora da lista → 403; *(STAGING)*
  - [ ] cabeçalho `X-Vz-Identity` forjado pelo cliente → ignorado/sobrescrito;
  - [ ] o DO não é alcançável por nenhuma rota pública;
  - [ ] o token de staging não aparece no bundle do cliente nem nos logs.
- [ ] Medições:
  - [x] CPU e duração por mensagem; *(STAGING: CPU p50 0,64 ms, p99 1,51 ms por invocação; duração acumulada 3,17 GB-s, sem recorte por mensagem)*
  - [ ] tempo do construtor; *Só ESTIMATIVA local (1,06 ms).*
  - [x] latência p50/p95 de repasse a partir do Brasil; *(STAGING: p95 178,8 / 176,6 ms. **Medido, mas acima da meta de 150 ms do CA-10**: ressalva)*
  - [x] bytes de *snapshot* e de anexo; *(LOCAL; definidos pelo código publicado)*
  - [x] consumo real de 10 e 30 bots por 15 min, comparado ao modelo. *(STAGING: 2,91%/h com 30 → 34,92% em 12 h; faturamento sem confirmação específica: pendente)*
- [x] O [orçamento](infrastructure-budget.md) é atualizado com os valores medidos (o `ASSUMPTIONS` do modelo).
- [x] **Decisão go/no-go** do proprietário sobre a stack ([ADR-0002](adr/0002-cloudflare-workers-do-d1.md)), com as medições em mãos. **GO com ressalvas, 2026-12-06.**

**Depende de:** aprovação da arquitetura; conta Cloudflare no plano gratuito (👤).

## P1.1 — Sincronização de avatares

**Objetivo:** levar a sincronização do PoC à qualidade de produto.

**Escopo:**
- **Protocolo:** v1 completo para movimento e aparência; classes de mensagem, época, `rs` e *resync*; idempotência por `cs`/`q` com marco e caixa de saída; códigos de fechamento; *golden files*.
- **Cliente:**
  - modo remoto do `World` (N1);
  - simulação dos remotos pela intenção ou caminho, com ~100 ms de atraso e mescla de correções (ou o plano B escolhido na P1.0);
  - predição e correção suave em `move.reject` e em cortes;
  - sincronização de relógio (`time`) separada do *heartbeat*.
- **Conexão:** reconexão com *backoff* e retomada de posição; uma aba por conta.
- **Aparência sincronizada:** `sanitizeLook` no servidor; a identidade ainda é provisória, por convite.
- **Dívidas:** R1, R2, R3, R5 e D13; as ações da `RoomUI` passam pelo cliente de rede (N4, só o encaminhamento).
- **Testes:** *harness* E2E multi-cliente (2+ navegadores via agent-browser e N bots).

**Critérios de saída:** CA-01, CA-02, CA-09 e CA-11 (sem persistência em conta) do [PRD](prd.md#8-critérios-de-aceitação-do-mvp-verificáveis), mais testes de contrato do protocolo no CI.

**Situação (2026-12-06):** implementada e em revisão (PR aberto, sem merge nem deploy). Registro e evidências em [p1.1-sincronizacao-avatares.md](p1.1-sincronizacao-avatares.md).
- [x] Testes de contrato do protocolo e *golden files* no CI (`tests/protocol-contract.test.ts`).
- [x] CA-11: aparência pelo editor visível ao outro navegador em 121–269 ms (5 gravações na execução registrada, com os limites revisados antes do merge; máx. < 1 s em todas as execuções do roteiro; LOCAL); aparência adulterada enviada à mão saneada.
- [x] CA-09: queda de 20 s com reconexão automática, mesma posição e mesma aparência (LOCAL, workerd + Chromium).
- [x] CA-02: suítes de cliente malicioso da P1.0 reexecutadas sem falha; nada mudou na validação de movimento.
- [ ] CA-01: aprovado **só em LOCAL** (dois navegadores na mesma máquina, teclado e clique, mesmo tile). **Redes diferentes: pendente** (exige o staging, 👤).
- Ressalvas da P1.0 continuam abertas: latência p95 de 178,8 / 176,6 ms acima da meta do CA-10 e faturamento sem confirmação específica.

## P1.2 — Identidade e autenticação

**Objetivo:** contas reais sem senhas próprias.

> **Revisão 2026-12-06 (decisões do proprietário, [ADR-0010](adr/0010-identidade-por-nickname.md)):** entrada só por nickname, sem convite e sem OAuth obrigatório. A fase foi dividida:
> - **P1.2a — Identidade e acesso simplificado** ([documento](p1.2a-identidade-acesso.md)): D1 `0001`, sessão `__Host-`, admissão autenticada, tela de entrada, proteção contra abuso e cadastro fechado por padrão. **Implementada, em revisão.**
> - **P1.2b (a planejar):** deploy de produção, exportar/excluir (CA-12), preview do editor (D22) e vinculação Google OIDC (S10 passa a ser "quando vincular").
>
> O escopo original abaixo fica como referência. "OAuth" e "lista de convidados" foram substituídos.

**Escopo:**
- **OAuth:** um ou dois provedores (S10, 👤).
- **D1:** *migrations* `0001` (users, identities, sessions, looks).
- **Sessão:** cookie `__Host-`; admissão autenticada no WebSocket com `Origin`.
- **Cadastro:** declaração de 18+, nome e @handle; aparência salva na conta.
- **Acesso:** lista de convidados.
- **Esqueleto LGPD:** exportar e excluir.
- **Editor:** preview com o piso novo (D22).
- **Deploy de produção:** pipeline do GitHub Actions com *environment* protegido e *secrets*.

**Critérios de saída:**
- [ ] Revisão de segurança da autenticação (skill `security-review`) sem achados altos abertos.
- [ ] Testes de autorização por rota.
- [ ] CA-12 parcial (exclusão).
- [ ] Deploy de produção reproduzível a partir da `main`.

**Depende de:** P1.1; S2 e S10 decididos (👤).

## P1.3 — Chat e presença

> **Antecipação 2026-12-07 (decisão do proprietário, para testes sociais):**
> - **P1.3a — Chat público** ([documento](p1.3a-chat-publico.md)): chat da sala, balões, histórico de sessão, texto puro, limites, modo lento, silenciamento local e filtro configurável (lista 👤 pendente). **Implementada, em revisão.**
> - A antecipação não conclui etapas anteriores: a **P1.2b continua a planejar**, os critérios de saída da P1.2 continuam abertos, e o resto desta fase (presença, indicador de digitação, `usage_daily`, modos de orçamento, CSP) e a P1.4 (bloqueio, denúncia) continuam pendentes. Os critérios abaixo só fecham com a fase inteira.

**Escopo:**
- **Chat:** chat da sala, balões e histórico de sessão; texto puro; filtro de termos graves (S8, 👤); limites e modo lento.
- **Presença:** indicador de digitação; presença global no D1.
- **Orçamento:** contadores `usage_daily`; **modos de orçamento** e telas de estado (cheia, econômico, fechada até 21h) ([ADR-0009](adr/0009-degradacao-e-falha-fechada.md)).
- **Segurança:** cabeçalhos de segurança (CSP).

**Critérios de saída:** CA-04, CA-07 e CA-13; o teste estático contra `innerHTML` passa no CI.

## P1.4 — Moderação base

**Escopo:**
- **Usuário:** silenciar, bloquear, denunciar com contexto automático.
- **Moderador:** silenciar na sala, expulsar, banir.
- **Painel:** atrás de Cloudflare Access + papel; `audit_log` só de inserção.
- **Regras:** regras de convivência visíveis.

**Critérios de saída:** CA-05 e CA-06; a auditoria registra 100% das ações (teste).

## Alpha fechada 1 (A1)

> **A0 (antecipação, decisão do proprietário):** uma alpha experimental de acesso aberto, com entrada como visitante, pode rodar antes da A1, compensando a falta da P1.4 com moderação manual e interruptores de emergência. Registro: [A0](a0-alpha-experimental.md). As entradas da A1 abaixo não mudam.

**Entrada (todos obrigatórios):**
- [ ] P1.0–P1.4 concluídas, com as dívidas de classe **A** dessas fases resolvidas ([dívidas](tech-debt.md)).
- [ ] Teste de carga básico: **CA-10** (30 bots, perfil Típico, 15 min).
- [ ] CA-08 (hibernação) verificado em produção.
- [ ] Revisão de segurança geral sem achados altos abertos.
- [ ] Textos mínimos publicados: termos de uso, política de privacidade e regras de convivência, versão alpha (S4). Idade mínima decidida (S1). Controlador definido (S2).
- [ ] Moderadores designados (S9) e procedimento de resposta a denúncias.

**Durante (4 semanas):** até 25 convidados; coleta dos [indicadores](prd.md#9-indicadores-de-sucesso); acompanhamento diário do consumo.

**Saída:** relatório com indicadores, consumo real × modelo, denúncias e problemas. O proprietário decide se segue para P1.5/P1.6 ou se corrige antes.

## P1.5 — Interações com mobiliário e emotes

> **Antecipação durante a A0 (decisão do proprietário, 2026-12-09):** a P1.5 começa durante a alpha experimental [A0](a0-alpha-experimental.md), antes da A1, cujas entradas não mudam. Ela é entregue em incrementos, cada um com PR próprio: **P1.5a** ocupação autoritativa de assentos ([registro](p1.5a-assentos.md)); **P1.5b** arte de sentar e oclusão pelos móveis; **P1.5c** emotes; **P1.5d** interações `order`/`play`/`watch`/`rest`/`work`. A P1.5a troca o protocolo para v3 (ADR-0005 rev. 1.6): no deploy, quem estiver na alpha precisa recarregar a página. Os critérios de saída abaixo valem para a P1.5 inteira.

**Escopo:**
- sentar e levantar com ocupação autoritativa (CA-03);
- animações de sentar, acenar e emotes (D4);
- interações `order`, `play`, `watch`, `rest` e `work` com estados visíveis (D18), com as ações como pedidos confirmados (N4).

**Critérios de saída:** CA-03; legibilidade das novas animações nas sete zonas (Art Bible §10); regressão de avatar.

**Situação (2026-12-10):** P1.5a implementada: RF-40 e CA-03 verificados LOCAL (unidade, workerd e dois navegadores). P1.5b implementada (PR em revisão), com a arte de sentar nas 4 direções e a oclusão pela frente dos móveis nos 23 assentos, verificadas LOCAL ([registro](p1.5b-arte-assentos.md)). Homologação no staging PENDENTE (sem deploy). P1.5c–P1.5d não iniciadas.

## P1.6 — Perfis e amizades

**Escopo:**
- perfil curto com retrato final (D3);
- pedidos, aceite e remoção de amizade, com pedidos cruzados;
- lista de amigos com presença;
- efeitos do bloqueio sobre perfil e pedidos;
- interesses (lista fechada).

**Critérios de saída:** RF-50 a RF-52 com testes de integração; concorrência de pedidos cruzados testada.

## P1.7 — Áudio

**Escopo:**
- música ambiente original em loop (licença registrada no manifesto, como na arte; **👤** origem da trilha);
- volume e mudo persistentes; efeitos sonoros discretos;
- trilhas por zona (opcional).

**Critérios de saída:** RF-70 e RF-71; nenhum som antes da primeira interação; tamanho dos áudios < 1,5 MB no total.

## Alpha fechada 2 (A2)

**Entrada:** P1.5–P1.7 concluídas; dívidas de classe A zeradas; carga com 50 bots em 2 instâncias.

**Durante:** até 40 convidados, 4 semanas. **Saída:** relatório de indicadores e decisão do proprietário.

## P1.8 — Hardening e testes de carga

**Escopo:**
- **Carga:** testes com 30, 50 e 100 bots, picos e *soak* de 2 h, mais o caos: deploy durante a sessão e queda de rede (CA-15).
- **Plataformas:** medição em GPU integrada, Firefox e Safari (D5); legibilidade e zoom em telas menores (R4, D10, D16); D15, D20; D12 se a medição indicar.
- **Borda e segredos:** *rate limiting* na borda (se disponível); varredura de segredos; `npm audit` no CI.
- **Operação:** plano de resposta a incidentes; *runbook* de operação (modo fechado manual, rotação de segredos, restauração do D1 por *Time Travel*).

**Critérios de saída:** CA-15; revisão de segurança completa; *runbook* testado num ensaio.

## P1.9 — Lançamento público gratuito (MVP)

**Escopo:**
- cadastro aberto para 18+ com Turnstile;
- textos jurídicos revisados (S1–S7);
- arte final dos itens piloto (D14);
- limites do MVP ([orçamento §5](infrastructure-budget.md#5-limites-iniciais));
- página pública de status.

**Critérios de saída:** CA-14 e CA-15; todos os critérios do PRD; consumo < 70% da franquia no pico das duas primeiras semanas; **aprovação do proprietário para abrir.**

---

## Pós-MVP (P2+), em ordem de valor provável

1. **Pomodoro como status social** na mesa de trabalho (P2).
2. Cartão "no que estou trabalhando" no perfil, sem link clicável no início (P2).
3. Segunda sala e transição pelas `connections` (D21).
4. Minijogo assíncrono simples: placar do arcade (P3).
5. Otimização para mobile (depende de D5).
6. Mensagens privadas entre amigos (exige uma nova revisão de moderação).
7. Abertura para 13–17 anos (exige parecer jurídico: ECA Digital).
