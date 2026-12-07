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
| **P1.0** Multiplayer Proof of Concept | **Encerrada com GO com ressalvas** (2026-12-06). Staging publicado em `https://colai.vizin.workers.dev` (plano Free, 25 jogadores por sala); ressalvas de latência p95 (~177 ms > 150 ms) e de fluidez em staging, e pendências abertas: [registro, critérios e evidências](docs/p1.0-multiplayer-poc.md), [evidências](docs/evidence/p1.0/README.md) |

Este é um protótipo técnico. O modo offline continua o padrão; o multiplayer experimental só liga com `?net=staging` e um link de convite. Ainda não há contas nem chat. A aparência do avatar fica salva só no navegador.

### Planejamento do MVP (P0.5)

O planejamento do MVP multiplayer está documentado, mas **ainda não foi implementado**.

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

```
src/core/      grade isométrica, colisão, pathfinding, profundidade, mundo (puro)
src/world/     formato de salas e cenário: validação, resolução, composição, interações, assets (puro)
src/avatar/    catálogos, compatibilidade, camadas, paletas indexadas, PNG, validação e persistência (puro)
src/editor/    editor visual de avatar (estado puro + interface DOM)
src/ui/        interface da sala (rótulos, aviso de interação, áreas)
src/input/     teclado, mouse e bots de teste
src/render/    renderizador PixiJS, carregamento dos assets e a arte procedural histórica
assets/avatar/ arte de produção (PNGs indexadas), catálogo, paletas e manifesto de licenças
assets/world/  arte de cenário (PNGs indexadas), catálogo de mobiliário, salas e manifesto de licenças
tests/         testes unitários (Vitest)
bench/         medições de desempenho da lógica
tools/         desenho e build da arte (tools/art), pranchas de evidência, modelo de orçamento (tools/budget)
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
| `npm run net:e2e-entry` | P1.2a: entrada por nickname em navegadores reais com o D1 local; evidências em `docs/evidence/p1.2a/` ([P1.2a](docs/p1.2a-identidade-acesso.md)) |
| `npm run deploy:staging` | P1.0: publicação manual no staging (👤 exige `wrangler login` do proprietário) |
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
- `?net=staging#token=…`: multiplayer experimental na mesma origem (P1.0); `?net=local#token=…` conecta em `ws://127.0.0.1:8787`. Sem token, nada de rede é aberto

### Controles

| Tecla | Ação |
|---|---|
| WASD / setas / clique | Andar (clique num objeto: vai até ele) |
| `E` | Interagir no ponto de acesso (as ações ainda dizem "em breve") |
| `I` | Mapa de áreas e objetos interativos |
| Roda do mouse, `+` / `-` | Zoom (somente inteiro) |
| `C` ou botão **Personalizar** | Editor de avatar (`Esc` fecha) |
| Só com `?debug=1`: `L` `N` `K` | Luz noturna, ambiente histórico, modo legibilidade |
| Só com `?debug=1&scene=compare`: `V` `G` `E` `1`–`0` | Atalhos históricos de proposta, expressão, itens e cores |
| Só com `?debug=1`: `B` `P` `H` | Footprints, caminhos, ocultar HUD |

## Recursos gráficos e licenciamento

- **Arte:** toda a arte do protótipo é **original**. Os avatares de produção (`assets/avatar/`) foram desenhados pixel a pixel em `tools/art/urban/`, e cada PNG tem origem, autor e licença registrados em `assets/avatar/ASSETS.json`, verificados no CI. A arte de cenário (`assets/world/`) foi desenhada pixel a pixel em `tools/art/env/`, com manifesto próprio em `assets/world/ASSETS.json`, também verificado no CI. A sala de teste e as propostas históricas são geradas por código (`src/render/art/`). A amostra da P0.2.1 (`assets/samples/`) foi desenhada em `tools/samples/`. Não há sprites, fontes, texturas ou áudio de terceiros. As imagens em `docs/evidence/` são capturas e exportações desse mesmo código.
- **Dependências:** o PixiJS (runtime) e suas dependências usam licenças MIT, ISC ou BSD. As ferramentas de desenvolvimento (Vite, Vitest, TypeScript) usam MIT ou Apache-2.0, e o `lightningcss` (usado só pelo Vite no build, não distribuído) usa MPL-2.0. Nenhum código de terceiros foi copiado para o repositório.
- **Licença do projeto:** ainda **não definida**. Até o proprietário decidir, todos os direitos ficam reservados. Nenhuma licença de software foi adicionada.
