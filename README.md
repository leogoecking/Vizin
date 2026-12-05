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
| **P0.3** Avatar Customization System | Concluída, **aguardando revisão do proprietário**: [registro e evidências](docs/p0.3-avatar-customization.md) |
| P0.4 Design do primeiro ambiente | Não iniciada |

Este é um protótipo técnico. Ainda não há rede, contas ou chat. A aparência do avatar fica salva só no navegador.

## Stack

- [PixiJS](https://pixijs.com/) v8 (WebGL), atrás de uma interface própria de renderizador
- TypeScript, Vite e Vitest
- Lógica do mundo (`src/core`) e do avatar (`src/avatar`) sem dependência de renderizador ou DOM

```
src/core/      grade isométrica, colisão, pathfinding, profundidade, mundo (puro)
src/avatar/    catálogos, compatibilidade, camadas, paletas indexadas, PNG, validação e persistência (puro)
src/editor/    editor visual de avatar (estado puro + interface DOM)
src/input/     teclado, mouse e bots de teste
src/render/    renderizador PixiJS, carregamento dos assets e a arte procedural histórica
assets/avatar/ arte de produção (PNGs indexadas), catálogo, paletas e manifesto de licenças
tests/         testes unitários (Vitest)
bench/         medições de desempenho da lógica
tools/         desenho e build da arte (tools/art), pranchas de evidência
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
| `npm run art:build` | Regenera as PNGs, `palettes.json` e `ASSETS.json` da arte de produção a partir de `tools/art/urban/` |
| `npm run evidence:p03` | Regenera as pranchas de `docs/evidence/p0.3/` |
| `npm run export:sprites` | Histórico: pranchas da P0.2.1 em `docs/evidence/p0.2.1/` e a amostra em `assets/samples/` |

### Parâmetros de URL

- `?npcs=200`: quantidade de avatares de teste
- `?seed=7`: semente dos avatares aleatórios
- `?ambient=p02`: ambiente noturno histórico, mais escuro (o padrão é #6A789E)
- `?scene=compare`: propostas históricas A, B, C e D (procedurais) lado a lado
- `?body=a|b|c|d`: força uma proposta histórica em todos os avatares

### Controles

| Tecla | Ação |
|---|---|
| WASD / setas / clique | Andar |
| Roda do mouse, `+` / `-` | Zoom (somente inteiro) |
| `C` ou botão **Personalizar** | Editor de avatar (`Esc` fecha) |
| `L` `N` `K` | Luz noturna, ambiente histórico, modo legibilidade |
| Só em `?scene=compare`: `V` `G` `E` `1`–`0` | Atalhos históricos de proposta, expressão, itens e cores |
| `B` `P` `H` | Footprints, caminhos, ocultar HUD |

## Recursos gráficos e licenciamento

- **Arte:** toda a arte do protótipo é **original**. Os avatares de produção (`assets/avatar/`) foram desenhados pixel a pixel em `tools/art/urban/`, e cada PNG tem origem, autor e licença registrados em `assets/avatar/ASSETS.json`, verificados no CI. O cenário e as propostas históricas são gerados por código (`src/render/art/`). A amostra da P0.2.1 (`assets/samples/`) foi desenhada em `tools/samples/`. Não há sprites, fontes, texturas ou áudio de terceiros. As imagens em `docs/evidence/` são capturas e exportações desse mesmo código.
- **Dependências:** o PixiJS (runtime) e suas dependências usam licenças MIT, ISC ou BSD. As ferramentas de desenvolvimento (Vite, Vitest, TypeScript) usam MIT ou Apache-2.0, e o `lightningcss` (usado só pelo Vite no build, não distribuído) usa MPL-2.0. Nenhum código de terceiros foi copiado para o repositório.
- **Licença do projeto:** ainda **não definida**. Até o proprietário decidir, todos os direitos ficam reservados. Nenhuma licença de software foi adicionada.
