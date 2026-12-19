# Estratégia de qualidade

**P0.5 · Versão 1.1 · 2026-12-06**

**Objetivo:**
- cada fase do [roadmap](roadmap.md) sai com critérios de aceite verificáveis e **evidências reproduzíveis**;
- o CI continua sendo o portão de todo PR;
- a capacidade multiplayer é afirmada **somente** com base em testes reais de rede e carga.

**Estado atual (P0.4):**
- 23 arquivos de teste, 197 testes com Vitest, incluindo o modelo de orçamento da P0.5;
- typecheck, testes e build no GitHub Actions;
- evidências visuais geradas por script (`evidence:p03`, `evidence:p04`);
- verificação manual no navegador com o agent-browser.

---

## 1. Pirâmide de testes

| Camada | Ferramenta | O que cobre | Onde roda |
|---|---|---|---|
| **Unitários** | Vitest | Módulos puros: `src/core` (incluindo `motion.ts`), `src/world`, `src/avatar`, `src/net` (validadores), `server/src/room/state.ts` e `limits.ts` | CI, todo PR |
| **Arquitetura** | Vitest (análise de imports) | Pureza de `src/core`, `src/world`, `src/avatar` e `src/net`; `server/` sem renderizador nem DOM | CI |
| **Contrato do protocolo** | Vitest + *golden files* | Mensagens válidas e inválidas por versão; o servidor aceita todas as versões do intervalo; o cliente produz só mensagens válidas | CI |
| **Integração do servidor** | `@cloudflare/vitest-pool-workers` (Miniflare)* | `RoomDO` com WebSockets reais: admissão, ordem, assentos, limites, reconstrução a partir dos anexos (simulada), D1 local com *migrations* | CI |
| **E2E multi-cliente** | agent-browser (2+ navegadores) + bots Node | Jornadas J1–J7, critérios CA-xx, teclado/clique (D13), reconexão com rede simulada | Antes de cada alpha e em fases com UI de rede; staging |
| **Regressão visual** | Pranchas por script + capturas de navegador | Avatar, sala, legibilidade por zona (Art Bible §10) | Por fase, quando a arte ou o renderizador mudam |
| **Segurança** | Vitest (fuzz, autorização), cliente malicioso, análise estática, `npm audit`, skill `security-review` | §6 | CI + antes de cada alpha |
| **Carga** | Bots Node contra staging | §7 | P1.0, entrada da A1, A2, P1.8 |
| **Hibernação e custo** | Staging + Analytics da Cloudflare | Sala hiberna; duração e requisições conferem com o modelo | P1.0, A1, P1.8 |

\* Dependência de desenvolvimento a aprovar na P1.0, junto com o Wrangler.

## 2. Regras para todo PR

- Typecheck, testes e build passam no CI (já é o caso).
- Mudança de comportamento traz um teste que falharia sem ela.
- Mudança no protocolo traz um *golden file* novo e atualiza o intervalo de versões.
- Mudança nas premissas de custo traz `npm run budget` atualizado. `tests/budget.test.ts` garante que a tabela do documento é a saída do modelo.
- Nada de `innerHTML` com dado externo (teste estático, a partir da P1.3).
- Nenhuma dependência nova sem justificativa no PR. Dependências de produção exigem aprovação do proprietário.

## 3. Critérios de aceite e evidências por fase

Cada fase entrega um registro `docs/p1.x-*.md`, no mesmo formato das fases P0. O registro traz:
- tabela de entregas e de critérios com o resultado;
- comandos para reproduzir as evidências (testes, bots com parâmetros e semente, scripts de pranchas);
- evidências geradas localmente em `evidence/`, com medições e registros técnicos relevantes preservados em `docs/evidence/`;
- limitações e dívidas novas, consolidadas em [tech-debt.md](tech-debt.md).

**Relatórios de carga** são gerados pelo próprio *harness*, com parâmetros, ambiente, horário UTC, versão (SHA) e métricas, e comparados ao modelo de orçamento. Um número de capacidade só vale com o relatório correspondente.

## 4. Testes do protocolo

- **Fixtures por versão:** `tests/protocol/v1/*.json`, com mensagens válidas e inválidas comentadas (campo extra, número infinito, string longa, tipo desconhecido).
- **Propriedade:** para todo `t`, `validate(encode(x)) == x` com geradores determinísticos (semente fixa, sem dependência nova).
- **Compatibilidade:** o servidor da versão N aceita os *golden files* de N−1 durante a janela de transição.
- **Fechamentos:** cada código 4000–4008 tem um teste de integração que o provoca.

## 5. E2E com múltiplos clientes

Cenários mínimos, cada um gravado como vídeo curto na alpha:

| Cenário | Clientes | Verifica |
|---|---|---|
| Encontro | 2 navegadores | CA-01: movimento visto dos dois lados; caminhos terminam no mesmo tile |
| Disputa de assento | 10 bots + 1 navegador | CA-03 |
| Flood | 1 bot hostil + 2 navegadores | CA-07: os outros recebem no máximo a taxa permitida |
| Bloqueio e denúncia | 3 navegadores (usuário, alvo, moderador) | CA-05, CA-06 |
| Queda de rede | 1 navegador com rede cortada por 20 s | CA-09 |
| Versão desatualizada | Cliente com `proto` antigo | Tela de recarregar |
| Hibernação | 2 navegadores parados por 30 s, depois um anda | Estado intacto; `snapshot` de época antes do evento; sem duração cobrada enquanto ociosa (staging) |
| Reenvio após queda | Chat enviado durante a queda | Exatamente uma vez com `lastQ` conhecido; "não enviada" com `lastQ = null` |
| Orçamento | Modo forçado Econômico/Restrito/Fechado | CA-13 e telas de estado |

## 6. Segurança

- **Propriedade do limite de deslocamento** (`src/core/motion.ts`): para qualquer agenda de mensagens, âncora adversária, troca de modo e janela de tempo, `D ≤ 0,75 + 3,52·T`. Um cliente honesto com variação de latência ≤ 50 ms nunca é cortado ([ADR-0004](adr/0004-movimento-orientado-a-eventos.md#critérios-de-validação-na-p10)).
- **Propriedades da rota e do crédito** (ADR-0004 rev. 1.3):
  - toda posição aceita ou cortada está no fio, livre e alcançável de `ps` por rota exata (reta ou L), também quando a âncora só era alcançável em L (`tests/motion.test.ts`);
  - reconexões e substituições em agendas aleatórias, parado, não aceitam mais que `0,75 + 0,32·T` (`tests/room.test.ts`).
- **Fuzz dos validadores:** mensagens geradas (estruturas aleatórias, tipos trocados, Unicode hostil, tamanhos-limite) nunca derrubam a sala, e toda mensagem aceita satisfaz o esquema.
- **Cliente malicioso** (bot):
  - **movimento:** teleporte, atravessar parede, velocidade acima do limite, **frequência alta para acumular tolerância** e **alternância rápida teclado/clique** (a distância aceita deve respeitar `0,75 + 3,52·T`), rajada após ficar parado, `t` do cliente adulterado;
  - **reconexão:** retomada com posição falsa, mensagem repetida com `q ≤ lastQ`, `resync` em excesso;
  - **outros:** assento remoto, emote inexistente, aparência inválida, cabeçalho `X-Vz-Identity` forjado no *upgrade*, `Origin` de outro site, mensagem antes do `hello`.
- **Acesso não autorizado ao staging** (desde a P1.0): sem token ou Access, token inválido ou expirado, `Origin` fora da lista. A resposta deve vir do Worker **sem acordar o DO**, conferido no Analytics.
- **Autorização:** uma matriz rota × papel × relação (dono, amigo, bloqueado, estranho), com teste para cada célula relevante.
- **Sessão:** cookie com os atributos corretos; sessão revogada fecha o WebSocket; *state*/*nonce* de uso único.
- **Estático:**
  - proibição de `innerHTML` e equivalentes com dados externos;
  - varredura de padrões de segredo;
  - `npm audit --omit=dev` falhando com vulnerabilidade alta.
- **Revisão humana assistida:** skill `security-review` nas fases P1.2, P1.4 e P1.8 e antes de cada alpha. Achados altos bloqueiam a saída da fase.

## 7. Carga

**Os bots usam o protocolo real e os perfis do [orçamento](infrastructure-budget.md#2-premissas-do-modelo):**
- Calmo, Típico e Intenso;
- movimento por clique em tiles andáveis aleatórios com semente;
- teclado com amostras a 2 Hz;
- chat sintético sem conteúdo real.

| Ensaio | Fase | Configuração | Aprovação |
|---|---|---|---|
| Base | P1.0 | 10 e 30 bots, 15 min, Típico | Medições registradas; consumo dentro de ±30% do modelo ou modelo corrigido |
| Fluidez | P1.0 | 2 clientes medidos + 10 bots; latência de 50/150/250 ms, *jitter* ±50 ms; trajetórias **alinhadas no tempo** (atraso `δ*` separado do erro de posição; latência completa origem→observador); aquecimento de 10 s reportado à parte; picos isolados de +200 ms | Critérios da [ADR-0004](adr/0004-movimento-orientado-a-eventos.md#critérios-de-validação-na-p10) (rev. 1.3) |
| Movimento legítimo | P1.0 | 60 s de teclado contínuo e 60 s alternando teclado/clique, nas três latências | 0 cortes e 0 recusas |
| Alpha 1 | Entrada A1 | 30 bots, 15 min, Típico (CA-10) | p95 < 150 ms; consumo projetado < 50% |
| Alpha 2 | Entrada A2 | 50 bots, 2 instâncias, 30 min | Sem erros; consumo projetado < 50% |
| Hardening | P1.8 | 100 bots, 4 instâncias, picos 0→100 em 60 s, *soak* de 2 h, deploy durante o teste | CA-15; reconexão de 100% após o deploy em < 60 s |

**O custo dos ensaios cabe na franquia.** 100 bots × 30 min × 40 msg/min = 120.000 mensagens, ou ~6.000 requisições de DO (6%).
- Os ensaios rodam em staging, que tem uma conta ou um orçamento separado do de produção quando possível (**👤**).
- Rodam **longe das 21h de Brasília**, para não competir com o pico no mesmo dia de franquia.
- O resultado é sempre registrado, inclusive quando reprova.

**O que não conta como evidência de capacidade:**
- renderizar NPCs locais (P0.1–P0.4);
- testes no Miniflare local (sem rede real e sem hibernação);
- extrapolação sem ensaio.

## 8. AccioQA e AccioCI

Integração opcional e **não obrigatória** para o produto:
- **Saídas padronizadas:** os testes e o *harness* geram relatórios JUnit XML, JSON e Markdown, além de evidências locais em `evidence/`. Ferramentas como AccioQA (QA exploratório e relatórios) e AccioCI (orquestração de pipelines) podem consumir essas saídas.
- **O CI oficial continua sendo o GitHub Actions** do repositório. Qualquer *job* adicional dessas ferramentas é complementar e não bloqueia o merge, salvo decisão do proprietário.
- Nenhum código do produto (`src/`, `server/`) depende delas.

## 9. Skills do fluxo de desenvolvimento

As skills do ambiente são usadas como apoio de processo, nunca como dependência do produto:
- `verification`: plano de verificação de cada fase;
- `agent-browser`: E2E e capturas;
- `security-review`: revisões dos marcos;
- `bug-hunt`: exploração adversarial antes de cada alpha;
- `diagnose`: investigação de falhas;
- `github-pr`: acompanhamento dos PRs.
