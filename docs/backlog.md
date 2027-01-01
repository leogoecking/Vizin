# Backlog priorizado

**Atualização P1.2b:** a alpha usa visitantes e não reserva nicknames permanentemente. Os itens históricos abaixo preservam o planejamento; prioridades futuras dependem de decisão do proprietário.

Os itens estão ordenados por fase do [roadmap](roadmap.md) e, dentro de cada fase, pela ordem sugerida de execução.

**Prioridade:**
- **P0:** sem isso, a fase não sai.
- **P1:** esperado na fase.
- **P2:** desejável; pode deslizar para a fase seguinte.

**Referências:** RF/RNF/CA no [PRD](prd.md), ADR nas [decisões](adr/README.md), R/D/N nas [dívidas](tech-debt.md).

## P1.0 — Prova de conceito multiplayer

**Situação (2026-12-06): encerrada com GO com ressalvas.** B-001 a B-009a foram entregues. B-009 e B-009b ficam **parciais**: construtor só estimado, faturamento sem confirmação, hibernação com duração, negativos contra staging e recusa sem acordar o DO. As pendências estão em [p1.0-multiplayer-poc.md §10](p1.0-multiplayer-poc.md#10-encerramento-da-p10).

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-001 | `server/` com Wrangler, `tsconfig` de Workers, Static Assets com `run_worker_first` em `/api/*` e `/ws/*` | P0 | ADR-0002 |
| B-002 | `src/core/motion.ts`: avaliação de posição sob demanda (caminho ou intenção + t0), validação de segmento; deslocamento autoritativo a 3,2 tiles/s e crédito de correção (0,32 tile/s, teto 0,75); testes de propriedade (distância aceita ≤ `0,75 + 3,52·T` para qualquer frequência e troca de modo; cliente honesto nunca cortado) | P0 | ADR-0004, N2 |
| B-003 | `src/net/protocol.ts` mínimo (inclui `time`, `resync`, `snapshot`, época e `rs`) + validadores puros + testes | P0 | ADR-0005 |
| B-004 | `RoomDO`: `acceptWebSocket`, tags, anexos, reconstrução no construtor, auto-resposta `ping` | P0 | ADR-0003 |
| B-005 | Teste de arquitetura: `src/net` puro; `server/` sem `src/render`/`src/ui`/`src/editor` | P0 | N3 |
| B-006 | Cliente `?net=staging`: conecta, envia `move.to`/`move.key`, simula os remotos pela intenção (e o plano B por amostras, para comparação) | P0 | ADR-0004 |
| B-007 | Bots de carga em Node, parametrizados pelos perfis do orçamento | P0 | quality §7 |
| B-008 | Deploy em staging protegido (Access ou token de convite) | P0 | — |
| B-009 | Medições: CPU por mensagem, construtor, latência no Brasil, hibernação, consumo × modelo; atualizar `ASSUMPTIONS` | P0 | budget §2 |
| B-009a | Medição de fluidez com trajetórias alinhadas no tempo (atraso `δ*` × erro de posição) sob latência e *jitter* simulados; 60 s de movimento legítimo sem cortes | P0 | ADR-0004 |
| B-009b | Suíte negativa da P1.0: movimento, reconexão, hibernação e acesso não autorizado ao staging | P0 | roadmap P1.0 |

## P1.1 — Sincronização de avatares

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-010 | Protocolo v1 completo de movimento e aparência; *golden files* `tests/protocol/`; classes de mensagem (estado, efêmera, direcionada) | P0 | ADR-0005 |
| B-011 | Modo de avatar remoto no `World`: simulação pela intenção ou caminho, com ~100 ms de atraso e mescla de correções | P0 | N1, ADR-0004 |
| B-012 | Predição local + `move.reject` com *snap* suave | P0 | RF-22, CA-02 |
| B-013 | Época, `rs`, `resync`, *snapshot* de época; sincronização de relógio por `time` (separada do *heartbeat*) | P0 | ADR-0005 |
| B-013a | Idempotência: `cs`/`q`, marco gravado ao fechar, caixa de saída do cliente, garantias por tipo | P0 | ADR-0005 |
| B-014 | Reconexão com *backoff* e retomada de posição pelo servidor | P0 | RF-23, CA-09 |
| B-015 | Uma aba por conta (4002) | P1 | RF-24 |
| B-016 | `look` sincronizado com `sanitizeLook` no servidor | P0 | RF-11, RF-12 |
| B-017 | Cancelar a interação pendente quando o destino muda (teclado, clique no chão, novo alvo) | P0 | R1 |
| B-018 | Não processar pendências com o editor aberto (cancelar ao abrir o editor) | P0 | R2 |
| B-019 | HUD de depuração só com `?debug=1`; HUD do jogador com `textContent` | P0 | R3 |
| B-020 | NPCs e parâmetros históricos só no modo de depuração | P1 | R5 |
| B-021 | *Harness* E2E multi-cliente (agent-browser + bots) cobrindo teclado e clique | P0 | D13 |
| B-022 | Ações da `RoomUI` encaminhadas ao cliente de rede | P1 | N4 |

**Situação na P1.1 (2026-12-06, [registro](p1.1-sincronizacao-avatares.md)):**
- **Feitos na P1.1:** B-016 (`look`), B-017 (R1), B-018 (R2), B-019 (R3), B-020 (R5), B-022 (N4, só o encaminhamento), B-011 (modo remoto do `World`, sobre o `RemoteAvatar` da P1.0) e as *golden files* de B-010.
- **B-014:** a retomada de posição passa a sobreviver à hibernação do objeto durante a queda (achado do E2E).
- **Já entregues na P1.0 e reaproveitados sem reimplementar:** B-012, B-013, B-013a (agora também para `look`) e B-015.
- **B-010:** o protocolo em produção é o **v2** (revisão da movimentação), não o "v1" do texto original; o `look` entrou como mudança aditiva, sem trocar a versão.
- **B-021 parcial:** dois navegadores reais cobrem teclado e clique (`npm run net:e2e`). Bots não entram no mesmo roteiro: a carga com bots é a da P1.0 (`net:load`, não reexecutada) e a frota simulada (`net:fleet`, reexecutada sem diferença).

## P1.2 — Identidade e autenticação

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-030 | ✅ P1.2a: D1 + *migrations* `0001` (users, identities, sessions, looks) | P0 | ADR-0007 |
| B-030a | ✅ P1.2b: visitante por nickname, sessão autenticada, tetos e interruptor | P0 | RF-01, ADR-0010 |
| B-031 | Avaliar acesso persistente em etapa futura; sem provedor escolhido | P1 | RF-01, ADR-0006/0010 |
| B-032 | ✅ P1.2a: sessão opaca (hash no D1), cookie `__Host-`, renovação e logout (API). "Sair de todos": só por SQL do operador | P0 | RF-04 |
| B-033 | ✅ P1.2a: admissão WebSocket: sessão + `Origin` + identidade interna para o DO | P0 | segurança §3 |
| B-034 | Cadastro: 18+, nome, @handle, normalização e lista de bloqueio | P0 | RF-02, RF-03 |
| B-035 | ~~Lista de convidados~~ (substituída: sem convite, ADR-0010) | — | RF-06 |
| B-036 | ✅ P1.2b: aparência do visitante salva no navegador e sincronizada na sala | P0 | RF-10 |
| B-037 | Exportar e excluir conta (esqueleto + cron de expurgo) | P1 | RF-05, CA-12 |
| B-038 | Pipeline de deploy de produção (GitHub *environment*, *secrets*) | P0 | arquitetura §8 |
| B-039 | Preview do editor com o piso novo | P2 | D22 |

## P1.3 — Chat e presença

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-040 | Chat da sala: validação, limites, balão, histórico de sessão, texto puro | P0 | RF-30, RF-31, CA-04 |
| B-041 | Filtro de termos graves + modo lento automático | P1 | segurança §10 |
| B-042 | Teste estático contra `innerHTML` com dados externos (CI) | P0 | segurança §6 |
| B-043 | CSP e cabeçalhos de segurança | P0 | segurança §6 |
| B-044 | `usage_daily` + modos de orçamento + telas de estado | P0 | ADR-0009, CA-13 |
| B-045 | Presença global no D1 | P1 | RF-33 |
| B-046 | Indicador de digitação (desligado no modo econômico) | P2 | RF-34 |
| B-047 | Chat recente no anexo e gravação ao fechar a conexão (retenção 72 h por alarme) | P0 | ADR-0007 |

## P1.4 — Moderação base

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-050 | Silenciar (cliente) e bloquear (D1 + RPC para a sala) | P0 | RF-32, RF-60, CA-05 |
| B-051 | Denúncia com contexto automático | P0 | RF-60, CA-06 |
| B-052 | Silenciar na sala, expulsar e banir; fechamento em tempo real | P0 | RF-61 |
| B-053 | `audit_log` só de inserção + testes | P0 | RF-62 |
| B-054 | Painel de moderação atrás de Cloudflare Access + papel | P0 | RF-63, segurança §13 |
| B-055 | Regras de convivência na entrada e no menu | P0 | RF-64 |

## Entrada da alpha 1

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-060 | Teste de carga com 30 bots (perfil Típico, 15 min) e relatório | P0 | CA-10 |
| B-061 | Verificação de hibernação em produção | P0 | CA-08 |
| B-062 | Revisão de segurança geral | P0 | segurança §14 |
| B-063 | Textos mínimos: termos, privacidade e regras (versão alpha) | P0 | S1, S2, S4 |

## P1.5 — Interações com mobiliário e emotes

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-070 | Sentar e levantar com ocupação autoritativa — **feito na P1.5a** ([registro](p1.5a-assentos.md); pose provisória até a B-071) | P0 | RF-40, CA-03 |
| B-071 | Arte e animação: sentar (4 direções) | P0 | D4 |
| B-072 | 6 emotes (arte, protocolo, limites) | P0 | RF-41, D4 |
| B-073 | Interações `order`/`play`/`watch`/`rest`/`work` com estado visível | P1 | RF-42, D18 |

## P1.6 — Perfis e amizades

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-080 | Perfil curto ao clicar no avatar | P0 | RF-50 |
| B-081 | Amizades: pedir, aceitar, recusar, desfazer, pedidos cruzados | P0 | RF-51 |
| B-082 | Lista de amigos com presença e "ir até lá" | P1 | RF-33 |
| B-083 | Retrato 96×96 final | P1 | D3 |
| B-084 | Interesses (lista fechada) | P2 | PRD §5 |

## P1.7 — Áudio

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-090 | Trilha ambiente original + manifesto de licença de áudio — manifesto e ambiência na [SX.1.1](p1.7-audio.md); trilha musical pendente | P0 | RF-70 |
| B-091 | Volume e mudo persistentes; política de *autoplay* — [SX.1.1](p1.7-audio.md) | P0 | RF-70 |
| B-092 | Efeitos sonoros discretos — confirmação de visual salvo na [SX.1.1](p1.7-audio.md) | P1 | RF-71 |
| B-093 | Trilhas por zona | P2 | — |

## P1.8 — Hardening e testes de carga

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-100 | Carga com 50 e 100 bots, picos, *soak* de 2 h, caos (deploy, rede) | P0 | CA-15 |
| B-101 | Medição em GPU integrada, Firefox e Safari | P0 | D5 |
| B-102 | Legibilidade e zoom em telas menores | P0 | R4, D10, D16 |
| B-103 | Cache de texturas com contagem de referências | P1 | D15 |
| B-104 | Retângulo fora do mapa de luz | P2 | D20 |
| B-105 | *Rate limiting* na borda, varredura de segredos, `npm audit` no CI | P0 | segurança §9, §12 |
| B-106 | Plano de incidentes e *runbook* com ensaio | P0 | segurança §8 |

## P1.9 — Lançamento público

| Id | Item | Prio. | Ref. |
|---|---|---|---|
| B-110 | Turnstile no cadastro; cadastro aberto para 18+ | P0 | CA-14 |
| B-111 | Textos jurídicos revisados | P0 | S1–S7 |
| B-112 | Arte final dos itens piloto | P1 | D14 |
| B-113 | Página pública de status | P1 | ADR-0009 |
