# Vizin

**Um mundo virtual social. Colaí na resenha. O mundo do seu jeito.**

Vizin é um mundo virtual social que parte da nostalgia dos jogos isométricos, com uma estética contemporânea, urbana, brasileira e acolhedora. A ideia é um lugar para estar junto: conversar, relaxar, estudar, jogar e se expressar com um avatar que tenha a cara de quem o usa.

## Identidade

- **Conceito artístico:** *Night Urban Cozy*. Cidade à noite, luz quente e localizada, ambientes que parecem habitados.
- **Estilo:** HD Pixel Art em perspectiva isométrica 2D, com personagens *Pixel Fashion* e interface moderna e discreta.
- **Paleta:** azul noite, petróleo, grafite e madeira; âmbar, creme, ciano e coral nos detalhes; verde floresta e verde lima na marca.

A direção completa está no [Art Bible](docs/art-bible.md).

## Estágio atual

| Fase | Situação |
|---|---|
| **P0.1** Prova de conceito do motor gráfico | Concluída: [registro e evidências](docs/p0.1-motor-grafico.md) |
| **P0.2** Avatar Foundation | Concluída: [registro e evidências](docs/p0.2-avatar-foundation.md) |
| **P0.2.1** Avatar Art Refinement | Concluída; proposta D adotada na P0.3: [registro e evidências](docs/p0.2.1-avatar-refinement.md) |
| **P0.3** Avatar Customization System | Concluída: [registro e evidências](docs/p0.3-avatar-customization.md) |
| **P0.4** World Foundation: A Resenha | Concluída: [registro e evidências](docs/p0.4-world-foundation.md) · [formato de salas](docs/world-format.md) |
| **P0.5** Product Definition & Architecture | Concluída, **aguardando revisão do proprietário**: [registro e decisões pendentes](docs/p0.5-product-architecture.md) |
| **P1.0** Multiplayer Proof of Concept | **Encerrada com GO com ressalvas** (2026-12-06). Staging em `https://colai.vizin.workers.dev` (plano Free, 25 jogadores por sala); ressalvas de latência p95 (~177 ms > 150 ms) e de fluidez em staging: [registro, critérios e evidências](docs/p1.0-multiplayer-poc.md), [evidências](docs/evidence/p1.0/README.md) |
| **P1.1** Sincronização de avatares | Na `main`: aparência dos avatares sincronizada entre jogadores, HUD técnico só com `?debug=1`, pendências de interação canceláveis: [registro](docs/p1.1-sincronizacao-avatares.md) |
| **P1.2a** Identidade e acesso | Na `main`: entrada por nickname com sessão opaca (cookie `__Host-`) e D1; **cadastro público desabilitado** (`SIGNUP_ENABLED="0"`): [registro](docs/p1.2a-identidade-acesso.md) |
| **P1.3a** Chat público | Na `main`: chat da sala com balões, histórico recolhível, limites no servidor, silenciamento local e seletor de emojis (antecipação parcial da P1.3): [registro](docs/p1.3a-chat-publico.md) |
| **CR.1.2** Segurança das contribuições externas | Na `main`: issues e PRs de fora são triados em quarentena, sem acesso a credenciais: [procedimento](docs/cr.1.2-contribuicoes-externas.md) |
| **CR.1.3** Execução descartável | Na `main`: código de fora só roda numa VM descartável, sem rede: [procedimento](docs/cr.1.3-execucao-descartavel.md) |
| **CR.1.4** Preparação para a comunidade | Em revisão: [registro](docs/cr.1.4-preparacao-comunidade.md) |
| **A0** Alpha experimental | Em revisão (PR #20): multiplayer como padrão, entrada como visitante, saída offline, textos da alpha e moderação manual por `/api/admin`; **não publicada e com o cadastro fechado**: [registro](docs/a0-alpha-experimental.md) |

Este é um protótipo técnico em desenvolvimento, ainda **sem lançamento público**. A preparação para uma **alpha experimental de acesso aberto** (A0) está em revisão; ela ainda **não foi liberada**.

**Staging** (`https://colai.vizin.workers.dev`, plano gratuito da Cloudflare), situação conferida em 2026-12-08:

- roda em modo sessão: a entrada é por nickname, com a sessão e a aparência guardadas no D1 remoto, e o Turnstile está configurado;
- **o cadastro está fechado** (`SIGNUP_ENABLED="0"`). Com `?net=staging`, quem não tem conta vê a tela de entrada com o aviso de cadastro fechado;
- publica o código anterior à A0. Até o deploy da A0, o multiplayer só liga com `?net=staging`, e a URL principal abre offline;
- a configuração real do staging (banco, chaves) fica numa cópia local do proprietário, fora do repositório. O deploy é manual e só o proprietário faz; o staging pode ficar atrás da `main`.

Com a A0 publicada, a URL principal entra no multiplayer por padrão e cai para o modo offline quando a sala (25 pessoas) está cheia, quando o multiplayer está fechado ou quando o servidor não responde. A entrada continua exigindo nickname, a declaração de 18+ e o aceite dos [termos](public/alpha/termos.html), da [privacidade](public/alpha/privacidade.html) e das [regras](public/alpha/regras.html). A moderação é manual: suspender e expulsar, pausar cadastros e fechar o multiplayer sem deploy, e atender pedidos de dados com verificação de titularidade. O roteiro está em [A0 §5](docs/a0-alpha-experimental.md). Ainda não há denúncia nem bloqueio dentro do jogo (P1.4), nem login por e-mail ou Google.

### Planejamento do MVP (P0.5)

O planejamento do MVP multiplayer está documentado. A implementação começou na P1.0 e segue o [roadmap](docs/roadmap.md); fases P1.2b, P1.3 (restante) em diante ainda não foram feitas.

| Documento | Conteúdo |
|---|---|
| [PRD](docs/prd.md) | Visão, público, jornadas, escopo do MVP, requisitos, critérios de aceitação, indicadores |
| [Arquitetura](docs/architecture.md) · [ADRs](docs/adr/README.md) | Cloudflare Workers + Durable Objects (SQLite, hibernação) + D1; protocolo versionado; servidor autoritativo orientado a eventos |
| [Orçamento de infraestrutura](docs/infrastructure-budget.md) | Custo zero: modelo das franquias gratuitas, cenários de 10 a 100 simultâneos, limites e degradação (`npm run budget`) |
| [Segurança e convivência](docs/security-and-safety.md) | Autenticação sem senhas, validação, moderação, LGPD, decisões jurídicas pendentes |
| [Roadmap](docs/roadmap.md) · [Backlog](docs/backlog.md) | Fases P1.0–P1.9, com alphas fechadas antes do lançamento público |
| [Dívidas técnicas](docs/tech-debt.md) · [Qualidade](docs/quality-strategy.md) | Dívidas classificadas por impacto e fase; testes de contrato, E2E multi-cliente, segurança e carga |

## Stack

- [PixiJS](https://pixijs.com/) v8 (WebGL), atrás de uma interface própria de renderizador
- TypeScript, Vite e Vitest
- Lógica do mundo (`src/core`, `src/world`) e do avatar (`src/avatar`) sem dependência de renderizador ou DOM
- Servidor: Cloudflare Workers + Durable Objects (uma sala por objeto) + D1, com Wrangler para desenvolvimento local

```
src/core/      grade isométrica, colisão, pathfinding, profundidade, mundo (puro)
src/world/     formato de salas e cenário: validação, resolução, composição, interações, assets (puro)
src/avatar/    catálogos, compatibilidade, camadas, paletas indexadas, PNG, validação e persistência (puro)
src/editor/    editor visual de avatar (estado puro + interface DOM)
src/ui/        interface da sala (rótulos, aviso de interação, áreas)
src/input/     teclado, mouse e bots de teste
src/render/    renderizador PixiJS, carregamento dos assets e a arte procedural histórica
src/net/       cliente multiplayer, protocolo e texto do chat (compartilhado com o servidor)
src/account/   entrada por nickname e sessão (P1.2a)
server/        Worker, sala (Durable Object), autenticação, migrações do D1
assets/avatar/ arte de produção (PNGs indexadas), catálogo, paletas e manifesto de licenças
assets/world/  arte de cenário (PNGs indexadas), catálogo de mobiliário, salas e manifesto de licenças
tests/         testes unitários (Vitest)
itests/        testes de integração no runtime local da Cloudflare (wrangler dev)
bench/         medições de desempenho da lógica
tools/         arte (tools/art), evidências, orçamento (tools/budget), rede (tools/net),
               auditoria de contribuições externas (tools/contrib, só para o mantenedor)
docs/          Art Bible, registros de fase, evidências, PRD, arquitetura, ADRs e roadmap
```

## Como executar

Requer Node.js 26 ou superior.

```bash
npm ci
npm run dev          # http://localhost:5173
```

| Script | Faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento |
| `npm run build` | Typecheck + build de produção em `dist/` |
| `npm run preview` | Serve o build |
| `npm test` | Testes unitários |
| `npm run typecheck` | Só o typecheck (cliente e `server/`) |
| `npm run bench` | Medições de desempenho da lógica |
| `npm run art:build` | Regenera as PNGs, `palettes.json` e `ASSETS.json` da arte de produção a partir de `tools/art/urban/` |
| `npm run art:env` | Regenera as PNGs de cenário, `furniture.json` e `ASSETS.json` em `assets/world/` a partir de `tools/art/env/` |
| `npm run evidence:p03` | Regenera as pranchas de `docs/evidence/p0.3/` |
| `npm run evidence:p04` | Regenera as pranchas offline de `docs/evidence/p0.4/` |
| `npm run test:integration` | P1.0/P1.2a: Worker + RoomDO + D1 local no runtime local da Cloudflare (`wrangler dev`) |
| `npm run dev:worker` | P1.0: build + Worker local em `http://127.0.0.1:8787` (precisa de `.dev.vars`; ver [P1.0](docs/p1.0-multiplayer-poc.md#2-como-executar)) |
| `npm run net:fluidity` · `net:cpu` · `net:load` · `net:fleet` · `net:input` · `net:feel` | P1.0: fluidez simulada, CPU estimada e bots de carga (evidências em `docs/evidence/p1.0/`) |
| `npm run net:e2e` | P1.1: dois navegadores reais (agent-browser) contra o Worker local; evidências em `docs/evidence/p1.1/` ([P1.1](docs/p1.1-sincronizacao-avatares.md)) |
| `npm run net:e2e-alpha` | A0: multiplayer padrão, saídas offline e sala cheia em navegadores reais; evidências em `docs/evidence/a0/` ([A0](docs/a0-alpha-experimental.md)) |
| `npm run net:e2e-entry` | P1.2a: entrada por nickname em navegadores reais com o D1 local; evidências em `docs/evidence/p1.2a/` ([P1.2a](docs/p1.2a-identidade-acesso.md)) |
| `npm run deploy:staging` · `db:migrate:staging` · `secret:staging` | Alpha `colai`: publicação, migrations e secrets pela cópia local `wrangler.staging.local.jsonc`; sem ela, a trava recusa (👤 só o proprietário, com `wrangler login`; [CR.1.6](docs/cr.1.6-configuracao-local.md)) |
| `npm run deploy:test` · `db:migrate:test` · `secret:test` | CR.1.5: ambiente de homologação isolado `vizin-test` (acesso por convite), com trava de isolamento; 👤 só o proprietário, com `VZ_CONFIRM=vizin-test` ([CR.1.5](docs/cr.1.5-ambiente-test.md)) |
| `npm run config:local` | CR.1.6: cria as cópias locais (fora do git) dos ambientes remotos a partir dos modelos, sem sobrescrever ([CR.1.6](docs/cr.1.6-configuracao-local.md)) |
| `npm run check:config` | CR.1.6: confere os modelos versionados (`wrangler.jsonc` só de desenvolvimento; `staging` e `test` isolados), sem acesso remoto |
| `npm run budget` | Modelo de consumo das franquias gratuitas da Cloudflare (tabelas de `docs/infrastructure-budget.md`) |
| `npm run export:sprites` | Histórico: pranchas da P0.2.1 em `docs/evidence/p0.2.1/` e a amostra em `assets/samples/` |

### Parâmetros de URL

- `?room=a-resenha-salao`: proposta A de layout (o padrão é A Resenha, proposta B)
- `?room=test`: sala de teste da P0.1–P0.3 (tem os avatares de teste, como antes)
- `?debug=1` (P1.1): modo de depuração. Mostra o HUD técnico (fps, p95, zoom, luz), libera os atalhos de depuração e os parâmetros abaixo. Sem ele, a experiência padrão não tem HUD técnico nem avatares de teste (R3, R5)
- `?debug=1&npcs=200`: quantidade de avatares de teste (fora do debug, só em `?room=test`)
- `?seed=7`: semente dos avatares aleatórios
- `?debug=1&ambient=p02`: ambiente noturno histórico, mais escuro (o padrão é #6A789E)
- `?debug=1&scene=compare`: propostas históricas A, B, C e D (procedurais) lado a lado
- `?debug=1&body=a|b|c|d`: força uma proposta histórica em todos os avatares
- Sem parâmetros (alpha experimental): o cliente consulta `/api/health` na mesma origem e entra no multiplayer se o servidor estiver em modo sessão com o multiplayer aberto; caso contrário, ou se o servidor não responder (como no `npm run dev`), fica offline. `?room=…` e `?scene=…` continuam offline
- `?net=off`: força o modo offline
- `?net=staging#token=…`: multiplayer na mesma origem com token (P1.0); `?net=local#token=…` conecta em `ws://127.0.0.1:8787`
- Com `AUTH_MODE=session` (P1.2a), a entrada é por nickname em vez de token; como configurar localmente: [P1.2a §9](docs/p1.2a-identidade-acesso.md#9-operação)

### Controles

| Tecla | Ação |
|---|---|
| WASD / setas / clique | Andar (clique num objeto: vai até ele) |
| `E` | Interagir no ponto de acesso (as ações ainda dizem "em breve") |
| `I` | Mapa de áreas e objetos interativos |
| Roda do mouse, `+` / `-` | Zoom (somente inteiro) |
| `C` ou botão **Personalizar** | Editor de avatar (`Esc` fecha) |
| `Enter` | Com multiplayer: abre o chat e envia a mensagem (`Esc` sai do campo) |
| Só com `?debug=1`: `L` `N` `K` | Luz noturna, ambiente histórico, modo legibilidade |
| Só com `?debug=1&scene=compare`: `V` `G` `E` `1`–`0` | Atalhos históricos de proposta, expressão, itens e cores |
| Só com `?debug=1`: `B` `P` `H` | Footprints, caminhos, ocultar HUD |

## Recursos gráficos e dependências

- **Arte:** toda a arte do protótipo é **original**. Os avatares de produção (`assets/avatar/`) foram desenhados pixel a pixel em `tools/art/urban/`, e cada PNG tem origem, autor e licença registrados em `assets/avatar/ASSETS.json`, verificados no CI. A arte de cenário (`assets/world/`) foi desenhada pixel a pixel em `tools/art/env/`, com manifesto próprio em `assets/world/ASSETS.json`, também verificado no CI. A sala de teste e as propostas históricas são geradas por código (`src/render/art/`). A amostra da P0.2.1 (`assets/samples/`) foi desenhada em `tools/samples/`. Não há sprites, fontes, texturas ou áudio de terceiros. As imagens em `docs/evidence/` são capturas e exportações desse mesmo código.
- **Dependências:** o PixiJS (runtime) e suas dependências usam licenças MIT, ISC ou BSD. As ferramentas de desenvolvimento (Vite, Vitest, TypeScript) usam MIT ou Apache-2.0, e o `lightningcss` (usado só pelo Vite no build, não distribuído) usa MPL-2.0. Nenhum código de terceiros foi copiado para o repositório.
- **Licença do projeto:** veja [Licenciamento](#licenciamento) abaixo.

## Licenciamento

A Vizin tem três partes com regras diferentes. Na dúvida sobre um arquivo, vale a primeira linha da tabela que o descreve.

| Parte | Licença | O que inclui |
|---|---|---|
| **Arte e recursos gráficos** | **Todos os direitos reservados** (`LicenseRef-Vizin-AllRightsReserved`) | `assets/` inteiro (imagens, paletas, catálogos de arte e salas); os desenhos e paletas que geram a arte em código: `tools/art/urban/`, `tools/art/env/`, `tools/art/ramps.ts`, `tools/samples/` e `src/render/art/`; imagens em `docs/` (capturas, pranchas e evidências visuais) |
| **Marca e identidade visual** | **Uso reservado** | O nome "Vizin", o slogan "Colaí na resenha. O mundo do seu jeito.", logotipos e a identidade visual descrita no [Art Bible](docs/art-bible.md) |
| **Código-fonte** | **[GNU AGPL-3.0-only](LICENSE)** | Todo o resto: `src/` (exceto `src/render/art/`), `server/`, `tests/`, `itests/`, `bench/`, `tools/` (exceto as pastas de arte acima), configurações e o texto da documentação |

**Executar e testar com a arte existente.** Mesmo com a arte reservada, qualquer pessoa pode clonar este repositório ou fazer fork dele com os recursos gráficos e usá-los para **executar, testar, depurar e preparar contribuições para a Vizin**, localmente ou na CI do próprio fork, inclusive gerando builds e capturas de tela para issues e PRs. Sem autorização por escrito do proprietário, não é permitido: publicar ou distribuir os recursos gráficos fora de forks deste repositório; usá-los em outro projeto, jogo ou serviço acessível a terceiros; ou criar obras derivadas da arte que não sejam contribuições à Vizin. Quem publicar um serviço baseado no código precisa trocar a arte e a identidade.

**Marca, respeitando a AGPL.** Conforme a seção 7(e) da AGPL-3.0, a licença do código não concede direitos sobre o nome, o logotipo ou a identidade visual. A reserva da marca **não restringe** os direitos que a AGPL dá sobre o código: usar, estudar, modificar e redistribuir o código, manter avisos de autoria, identificadores e referências técnicas ao nome no código, e dizer com precisão que um trabalho é "baseado na Vizin". O que fica reservado é apresentar um projeto, fork ou serviço como a Vizin oficial, ou usar o nome, o logotipo e a identidade visual para identificá-lo.

**Rede (AGPL, seção 13).** Quem rodar uma versão **modificada** do código como serviço acessível pela rede precisa oferecer aos usuários o código-fonte dessa versão, sob a AGPL-3.0-only.

**Contribuições** entram sob a AGPL-3.0-only, com o [Certificado de Origem do Desenvolvedor](CONTRIBUTING.md#certificado-de-origem-do-desenvolvedor-dco) (`Signed-off-by` em cada commit, conferido pela CI). Arte para a Vizin só com combinação prévia ([CONTRIBUTING](CONTRIBUTING.md#arte-e-identidade)).

Este resumo não substitui o texto da [licença](LICENSE).

## Contribuir

Issues e PRs são bem-vindos. Leia antes o [CONTRIBUTING.md](CONTRIBUTING.md). Vulnerabilidades **não** devem virar issue pública: veja o [SECURITY.md](SECURITY.md). Agentes de IA que trabalham neste repositório seguem o [AGENTS.md](AGENTS.md).
