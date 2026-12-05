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
| **P0.2** Avatar Foundation | Concluída, **aguardando a escolha da proposta de avatar (A, B ou C) pelo proprietário**: [registro e evidências](docs/p0.2-avatar-foundation.md) |
| **P0.2.1** Avatar Art Refinement | Concluída, **aguardando aprovação visual da proposta D (Urban Fashion)**: [registro e evidências](docs/p0.2.1-avatar-refinement.md) |
| P0.3 | Não iniciada |

Este é um protótipo técnico. Ainda não há rede, contas, chat ou persistência.

## Stack

- [PixiJS](https://pixijs.com/) v8 (WebGL), atrás de uma interface própria de renderizador
- TypeScript, Vite e Vitest
- Lógica do mundo (`src/core`) e do avatar (`src/avatar`) sem dependência de renderizador ou DOM

```
src/core/      grade isométrica, colisão, pathfinding, profundidade, mundo (puro)
src/avatar/    catálogo de customização, regras de compatibilidade e camadas (puro)
src/input/     teclado, mouse e bots de teste
src/render/    renderizador PixiJS e a arte procedural provisória
tests/         testes unitários (Vitest)
bench/         medições de desempenho da lógica
tools/         exportação de sprites e pranchas de evidência
docs/          Art Bible, registros de fase e evidências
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
| `npm run typecheck` | Só o typecheck |
| `npm run bench` | Medições de desempenho da lógica |
| `npm run export:sprites` | Regenera sprites e pranchas em `docs/evidence/p0.2.1/` e a amostra em `assets/samples/` |

### Parâmetros de URL

- `?scene=compare`: as propostas A, B, C e D lado a lado, em condições iguais
- `?ambient=soft`: variação mais clara da luz ambiente noturna (em avaliação)
- `?npcs=200`: quantidade de avatares de teste
- `?body=a|b|c|d`: força uma proposta em todos os avatares
- `?seed=7`: semente dos avatares aleatórios

### Controles

| Tecla | Ação |
|---|---|
| WASD / setas / clique | Andar |
| Roda do mouse, `+` / `-` | Zoom (somente inteiro) |
| `V` / `G` | Trocar a proposta do jogador / de todos |
| `E` | Expressão |
| `1` `2` | Cabelo, cor do cabelo |
| `3` `4` `0` | Topo, cor primária, cor secundária |
| `5` `6` | Pele, parte de baixo |
| `7` `8` `9` | Boné, óculos, mochila/bolsa |
| `L` `N` `K` | Luz noturna, ambiente mais claro, modo legibilidade |
| `B` `P` `H` | Footprints, caminhos, ocultar HUD |

## Recursos gráficos e licenciamento

- **Arte:** toda a arte do protótipo (cenário, avatares e itens) é **original e gerada por código** neste repositório (`src/render/art/`). A amostra de arte final da P0.2.1 (`assets/samples/`) também é original, desenhada pixel a pixel em `tools/samples/`. Não há sprites, fontes, texturas ou áudio de terceiros. As imagens em `docs/evidence/` são capturas e exportações desse mesmo código.
- **Dependências:** o PixiJS (runtime) e suas dependências usam licenças MIT, ISC ou BSD. As ferramentas de desenvolvimento (Vite, Vitest, TypeScript) usam MIT ou Apache-2.0, e o `lightningcss` (usado só pelo Vite no build, não distribuído) usa MPL-2.0. Nenhum código de terceiros foi copiado para o repositório.
- **Licença do projeto:** ainda **não definida**. Até o proprietário decidir, todos os direitos ficam reservados. Nenhuma licença de software foi adicionada.
