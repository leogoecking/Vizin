# Dívidas técnicas consolidadas

**P0.5 · 2026-12-05**

Este documento consolida as dívidas das fases P0.1 a P0.4 (Art Bible §12, D1–D22) e os problemas da revisão da P0.4 (R1–R5), classificados pelo impacto no MVP. Cada item tem a fase do [roadmap](roadmap.md) em que será tratado.

| Classe | Significado |
|---|---|
| **A — Bloqueia a alpha** | Precisa estar resolvida antes da alpha fechada 1 |
| **M — Bloqueia o MVP público** | Pode existir na alpha, mas não no lançamento aberto |
| **P — Pós-MVP** | Não afeta os critérios do MVP; monitorar |

## Problemas da revisão da P0.4

| # | Problema | Evidência no código | Impacto com rede | Classe | Fase |
|---|---|---|---|---|---|
| **R1** | Uma interação pendente não é cancelada explicitamente quando o destino muda | `RoomUI.pending` (`src/ui/room-ui.ts`) só é limpo ao chegar ou num novo clique em móvel. Clicar no chão ou andar pelo teclado mantém a pendência. A ação só não dispara por acaso: a checagem do tile de acesso ao parar | Viraria um pedido `sit`/`interact` enviado ao servidor fora de hora | **A** | P1.1 — **Resolvida na P1.1** ([registro](p1.1-sincronizacao-avatares.md#3-interações-r1-r2-n1-n4)): `PendingInteraction` cancela ao clicar no chão, andar pelo teclado ou escolher outro móvel |
| **R2** | Interações pendentes são processadas com o editor aberto | Em `RoomUI.update` o bloco `if (this.pending && …)` roda antes de qualquer checagem de `paused`. Se o avatar chegar ao destino com o editor aberto, `perform()` dispara (vira o avatar e mostra o *toast*) | Ação enviada sem a pessoa ver | **A** | P1.1 — **Resolvida na P1.1:** com a interface pausada (editor), a pendência é cancelada e nunca executa, nem depois de fechar |
| **R3** | HUD de depuração na experiência padrão | `src/main.ts` monta o `#hud` com fps, p95, zoom, luz e atalhos de depuração (L/N/K/B/P/H) sempre visíveis, via `innerHTML` | Polui a experiência; `innerHTML` é um caminho de XSS se algum dado de rede entrar | **A** | P1.1 — **Resolvida na P1.1:** HUD técnico e atalhos só com `?debug=1`; HUD do jogador, avisos e erros montados com `textContent` (sem `innerHTML` de dados) |
| **R4** | Legibilidade e zoom em telas menores | Zoom só inteiro (D10). Em 1280×720 A Resenha cai para 1× (D16) | Com chat, nomes e balões, 1× fica pequeno em notebooks | **M** | P1.8 (avaliar zoom 1,5× com *pixel snapping* nos avatares ou *layout* de interface compacto; medir com usuários da alpha) |
| **R5** | Avatares de teste (NPCs) e parâmetros de depuração na URL padrão | `?npcs=`, `?scene=compare`, atalhos históricos | Confunde com jogadores reais | **A** | P1.1 — **Resolvida na P1.1:** NPCs só com `?debug=1` ou em `?room=test`; `scene`, `body`, `ambient` só com `?debug=1` |

## Dívidas das fases anteriores (D1–D22)

| # | Dívida | Classe | Fase | Nota |
|---|---|---|---|---|
| ~~D1~~, ~~D2~~ | Escolha do avatar; pipeline de PNGs | — | — | Resolvidas na P0.3 |
| D3 | Retrato 96×96 com arte final | M | P1.6 | O perfil usa o retrato |
| D4 | Animações sentar, digitar, acenar e emotes + ocupação de assentos. **Ocupação feita na P1.5a** ([registro](p1.5a-assentos.md)): sentar e levantar com autoridade do servidor, pose provisória (quadro parado no assento, ordenado pelo lado do acesso). Faltam a arte de sentar (P1.5b), digitar, acenar e emotes (P1.5c) | M (a parte A, ocupação, foi resolvida) | P1.5b/P1.5c | A alpha 1 pode ter sentar sem animação final; a alpha 2 exige o conjunto |
| D5 | Medição em GPU integrada, mobile, Firefox e Safari; caminho sem aceleração | M | P1.8 | Define o público real (RNF-03, RNF-10) |
| D6 | Ordenação de profundidade O(n²) | P | — | 30 avatares por sala: irrelevante |
| D7 | Passe emissivo redesenha a cena | P | — | Monitorar em GPU integrada (D5) |
| D8 | A* aloca buffers por chamada | P | — | Servidor e cliente em salas 14×11. Rever se surgirem salas grandes |
| D9 | Avatares não colidem entre si | P (decisão) | — | Mantido de propósito ([ADR-0004](adr/0004-movimento-orientado-a-eventos.md)) |
| D10 | Zoom só inteiro | M | P1.8 | Ver R4 |
| D11 | Modo legibilidade ilumina o avatar por inteiro | P | — | Avaliar com a arte final |
| D12 | Troca de paleta em CPU: uma textura por combinação | P | P1.8 (medir) | 30 avatares ≈ 30–60 texturas. Migrar para LUT se a medição mostrar VRAM alta |
| ~~D13~~ | Camada de entrada (DOM) sem teste automatizado | — | P1.1 | **Resolvida na P1.1:** `tests/input.test.ts` (12 testes do `InputController` com eventos sintéticos, no CI) e E2E com teclado e clique reais (`npm run net:e2e`) |
| D14 | Arte final dos itens piloto | M | P1.9 | Polimento antes do público |
| D15 | Cache de texturas do avatar sem limite | M | P1.8 | Com pessoas reais trocando de cor em sessões longas, cresce. Contagem de referências + `destroy()` |
| D16 | Em 1280×720, A Resenha cai para 1× | M | P1.8 | Ver R4 |
| D17 | Arte de cenário sem retoque manual | P | — | Polimento contínuo |
| D18 | Interações de cenário só anunciadas ("em breve"). **Sentar deixou de ser anúncio na P1.5a**; as demais seguem "em breve" | M (a parte A, sentar, foi resolvida) | P1.5d | Os pontos de acesso já existem |
| D19 | Sem objetos sobre mesas nem estados de móvel | P | — | O formato prevê evolução |
| D20 | Retângulo escuro fora do mapa de luz em telas largas | M | P1.8 | Visual; barato |
| D21 | `connections` sem transição entre salas | P | — | Uma sala no MVP |
| D22 | Preview do editor usa o piso histórico | M | P1.2 | O editor é revisitado quando a aparência passa a ser salva na conta. A aparência já é salva na conta (P1.2a); o preview fica para a P1.2b |
| D23 | Sessões expiradas ou revogadas não são apagadas do D1 | P | P1.2b | Inofensivas (~200 B cada); *cron trigger* diário (ADR-0007) |
| D24 | Suspensão não derruba uma conexão já aberta | M | P1.4 | Vale no próximo pedido; o logout já derruba (RPC 4003). **A0:** a suspensão por `POST /api/admin` derruba na hora (4007); só a SQL direta continua sem derrubar |
| D25 | Confiança no `CF-Connecting-IP` não confirmada na documentação | P | P1.8 | Só afeta os limites por rede; as garantias globais no D1 seguem. (O `siteverify` passou a conferir `hostname`/`action` na revisão pré-merge.) ([P1.2a §10](p1.2a-identidade-acesso.md#10-revisão-de-segurança-skill-security-review)) |

## Dívidas novas previstas pela arquitetura

| # | Dívida | Classe | Fase |
|---|---|---|---|
| N1 | `World` sem modo de avatar remoto (interpolado) — lacuna L3. **Parcial na P1.0:** `Avatar.external` (posição vinda da rede, só animação local). **Resolvida na P1.1:** `Avatar.remote`, `World.upsertRemote/setRemoteState/setLook/removeAvatar`; a lógica local (`setIntent`, `moveTo`) ignora remotos; `WorldSync` liga sessão e mundo | **A** | P1.1 |
| N2 | Avaliação de movimento sob demanda, validação de segmento e orçamento de deslocamento (`src/core/motion.ts`) — lacuna L2. **Resolvida na P1.0** ([registro](p1.0-multiplayer-poc.md)) | **A** | P1.0 |
| N3 | Teste de arquitetura estendido a `src/net` e `server/` — lacuna L8. **Resolvida na P1.0** (`tests/architecture.test.ts`) | **A** | P1.0 |
| N4 | Ações da `RoomUI` passam a ser pedidos com confirmação do servidor — lacuna L4. **Encaminhamento feito na P1.1:** `RoomUI` executa via `InteractionPort`; no multiplayer o porto é `Multiplayer.requestInteraction`. **Sentar resolvido na P1.5a:** pedido `sit`/`stand` com confirmação pelo evento `seat` ([registro](p1.5a-assentos.md)); as demais interações ainda aplicam o efeito local (P1.5d) | M (a parte A, sentar, foi resolvida) | P1.5d, ~~P1.5a (sentar)~~, ~~P1.1 (encaminhamento)~~ |

## Resumo por fase

| Fase | Dívidas |
|---|---|
| P1.0 | N2, N3 |
| P1.1 | ~~R1, R2, R3, R5, D13, N1, N4 (encaminhamento)~~ — resolvidas ([registro](p1.1-sincronizacao-avatares.md)) |
| P1.2 | D22, D23 (P1.2b) |
| P1.4 | D24 |
| P1.5 | D4, D18, N4 |
| P1.6 | D3 |
| P1.8 | R4, D5, D10, D12 (medir), D15, D16, D20 |
| P1.9 | D14 |
| Pós-MVP | D6, D7, D8, D9, D11, D17, D19, D21 |
