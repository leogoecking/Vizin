# VIZIN — Mini Art Bible

**Colaí na resenha. O mundo do seu jeito.**

Versão: 0.4 | Direção artística do MVP, consolidada após a P0.1 ([registro](p0.1-motor-grafico.md)), a fundação de avatar da P0.2 ([registro](p0.2-avatar-foundation.md)), o refinamento da P0.2.1 ([registro](p0.2.1-avatar-refinement.md)) o sistema de customização da P0.3 ([registro](p0.3-avatar-customization.md)) e o primeiro ambiente da P0.4 ([registro](p0.4-world-foundation.md))

> **Identidade dos avatares (consolidada na P0.3):** a **proposta D — Urban Fashion** é a fundação artística dos avatares. A produção é **pixel a pixel**, e a cor é customizada por **paletas indexadas** (seção 04). As propostas A, B e C, e a versão procedural da D, ficam como **referências históricas**: continuam no repositório (`src/avatar/catalog.json`, cena `?scene=compare`), mas não aparecem no editor. Os sprites procedurais não são arte definitiva.

> **Primeiro ambiente (P0.4):** **A Resenha**, bar-café noturno de bairro, layout B — Varanda (seção 06). Salas e cenário seguem um formato declarativo validado no CI ([especificação](world-format.md)).

---

## 01. Visão artística

Vizin é um mundo virtual social, inspirado na nostalgia dos jogos isométricos, combinado com uma estética contemporânea, urbana, brasileira e acolhedora.

O ambiente deve transmitir companhia, liberdade, diversão, tranquilidade e pertencimento.

**Conceito artístico: Night Urban Cozy.**

## 02. Identidade visual

- Estilo gráfico: HD Pixel Art.
- Perspectiva: isométrica 2D com profundidade simulada.
- Atmosfera inicial: noturna e relaxante.
- Personagens: Pixel Fashion.
- Arquitetura: urbana contemporânea.
- Iluminação: quente, localizada e aconchegante.
- Interface: moderna, discreta e intuitiva.

A estética deve equilibrar nostalgia e modernidade, sem reproduzir diretamente a identidade visual de outros jogos.

## 03. Paleta cromática

**Ambientes**

- Azul noite — #111827
- Azul petróleo — #203B46
- Grafite — #252B35
- Madeira — #594237

**Iluminação e detalhes**

- Âmbar — #F5B86B
- Creme — #F4E9D7
- Ciano — #76CED4
- Coral — #E88B80

**Identidade da marca**

- Verde floresta — #182F26
- Verde lima — #B6EF99

A paleta orienta a atmosfera inicial, sem restringir a diversidade dos avatares ou ambientes futuros. As paletas de customização (8 tons de pele, 10 cores de cabelo, 12 cores de roupa) ficam no catálogo de avatar (`src/avatar/catalog.json`).

## 04. Avatares

Os avatares representam a identidade dos usuários e constituem um dos principais diferenciais da Vizin.

**Características:**

- Proporções estilizadas e próprias.
- Rostos expressivos.
- Cabelos modernos e variados.
- Vestuário casual, urbano, gamer e alternativo.
- Diversidade de aparência.
- Silhuetas facilmente reconhecíveis.

O avatar será apresentado em dois formatos:

- Sprite de corpo inteiro para exploração do mundo.
- Retrato detalhado para perfil, chat e personalização.

A customização é modular: corpo, pele, expressão, cabelo, roupas, calçados e acessórios se combinam sem um sprite completo para cada combinação. A especificação técnica completa está na [P0.2](p0.2-avatar-foundation.md#3-especificação-preliminar-dos-assets), e o pipeline de produção e as paletas, na [P0.3](p0.3-avatar-customization.md). Resumo das regras **consolidadas**:

**Fundação: proposta D — Urban Fashion** (consolidada na P0.3)

| Decisão | Valor | Status |
|---|---|---|
| Proposta artística | D — Urban Fashion: cabeça grande e expressiva, olhos com brilho, roupas com volume e dobras, silhueta de streetwear | **Consolidado** |
| Método de produção | Pixel a pixel, desenhado à mão (quadros-chave SE e NE; derivação de idle/caminhada por rig, revisável à mão) | **Consolidado** |
| Contorno | Escuro neutro **#161B26**, 1 px, em toda peça, exceto rosto, lentes e detalhes finos | **Consolidado** |
| Luz ambiente noturna padrão | **#6A789E** (a anterior, #56648A, fica como referência histórica) | **Consolidado** |
| Piso de legibilidade dos avatares | **#B4B9CC** | **Consolidado** |
| Rim light do cabelo | Degrau frio da rampa do cabelo (mistura de 30%–42% com #9FB6E0 conforme a luminância), na borda superior/direita | **Provisório** (intensidade atual até a revisão de arte final) |
| Cor customizável | Paletas indexadas com rampas próprias por cor (seção abaixo) | **Consolidado**, sujeito à validação técnica em escala (P0.3: validado com 500 avatares) |
| Propostas A, B, C e D procedural | Referência histórica; fora do editor | **Arquivado** |

**Camadas.** Cada peça pertence a uma camada. A ordem muda com a vista:

| Vista | Ordem (fundo → frente) |
|---|---|
| Frente (SE/SW) | `back` → `hairBack` → `body` → `face` → `bottom` → `shoes` → `top` → `torso` → `faceAcc` → `hairFront` → `head` |
| Costas (NE/NW) | `body` → `face` → `bottom` → `shoes` → `top` → `torso` → `hairBack` → `hairFront` → `head` → `back` → `faceAcc` |

**Camadas traseiras e dianteiras.** Um item pode ter peças em mais de uma camada. A mochila, por exemplo, tem o volume em `back` (atrás do corpo na frente, à frente nas costas) e as alças em `torso`. Cabelos volumosos ou longos têm `hairBack` além de `hairFront`.

**Itens assimétricos.** Por padrão, SW e NW são o espelho de SE e NE. Um item cuja leitura muda com o espelho (risca lateral, bolsa transversal, logos, estampas com texto, bolsa de um ombro) declara `asymmetric: true` e traz arte própria para as quatro direções. O lado de um detalhe é definido no corpo do personagem (ex.: "ombro direito"), nunca no lado da tela.

**Cor (paleta indexada, P0.3).** A arte é desenhada com **cores-chave**: a rampa de uma cor de referência por canal (`skin` #A86B4A, `hair` #3B2418, `primary` #E88B80, `secondary` #F4E9D7). Cada degrau da rampa (luz, base, sombra, profunda e, no cabelo, rim light) é trocado pelo degrau correspondente da rampa da cor escolhida. Cada cor do catálogo tem rampa própria, com deslocamento de matiz (luz para o amarelo quente; sombra para o vermelho na pele, magenta no cabelo e azul-violeta na roupa), e pode ficar mais clara que a chave. Uma peça pode usar vários canais na mesma PNG (ex.: boné com copa primária e aba secundária). Detalhes que não mudam (rosto, jeans, lentes, contorno) usam cores fixas, que não podem coincidir com cores-chave. Especificação completa: [P0.3 — paletas](p0.3-avatar-customization.md#especificação-das-paletas-indexadas).

*Histórico:* nas propostas A–D procedurais, as peças eram desenhadas em cinza e coloridas por multiplicação (o tom mais claro precisava ser branco). Essa técnica foi substituída por só escurecer, não deslocar matiz e achatar o volume.

**Contorno (consolidado na P0.3).** Escuro neutro #161B26, 1 px, desenhado na própria arte (não gerado). Exceções: rosto, lentes, brilhos e detalhes finos. As variantes sel-out e preto forte ficam como referência histórica (propostas B e C).

**Compatibilidade.** É um item por slot. Os conflitos são declarados por item ou por tag. Um chapéu exige que o cabelo tenha a variante `underHat`; um cabelo sem essa variante é recusado com explicação, nunca cortado em silêncio.

## 05. Animações

Animações iniciais:

- Idle (2 quadros, validado).
- Caminhada (4 quadros, validado).
- Sentar (P1.5b: `sit` para cadeiras e `sitLow` para puff e rede, 2 quadros cada).
- Digitar.
- Acenar.
- Reações e emotes básicos. As expressões faciais (neutra, feliz e surpresa) já existem como camada `face`.

O movimento deve ser responsivo, natural e compatível com teclado e mouse. Todas as camadas de um avatar seguem o mesmo layout de quadros (colunas `idle0, idle1, walk0…walk3, sit0, sit1, sitLow0, sitLow1`), para que qualquer combinação anime em sincronia.

## 06. Construção do mundo

Os ambientes serão construídos a partir de tiles, mobiliários e objetos reutilizáveis.

O primeiro ambiente deverá reunir elementos de convivência, descanso, estudo, trabalho e entretenimento.

Características ambientais:

- Janelas com vista noturna.
- Iluminação indireta.
- Vegetação e elementos naturais.
- Computadores e equipamentos eletrônicos.
- Sofás, mesas e espaços de convivência.
- Decorações urbanas.
- Pequenas animações ambientais.

O cenário deve parecer habitado, mesmo quando houver poucos usuários conectados.

Todo objeto declara um **footprint** retangular em tiles (`x, y, w, h`) e se é bloqueante. Objetos de vários tiles (sofá 2×1, balcão 1×3) são uma única imagem e não precisam ser fatiados.

### Primeiro ambiente: A Resenha (P0.4)

Bar-café de bairro à noite: um lugar para colar, trabalhar um pouco, jogar e ver o jogo. Layout adotado: **proposta B — Varanda** ([registro](p0.4-world-foundation.md)).

- **Gradiente de energia.** O barulho fica na entrada (café, fliperamas, telão), o lounge no meio, e a calma nas janelas de trabalho e no terraço.
- **Luz conta a história.** Cada área tem a própria fonte quente ou fria (pendente do café, telas, monitores, luminárias, varal do terraço). Nenhuma área depende só do ambiente.
- **Materiais:** taco em espinha, ladrilho hidráulico, cimento queimado, deck; tijolinho aparente, parede com lambri petróleo, janela industrial, granilite, madeira.
- **Brasilidade sem clichê:** chita, rede listrada, espada-de-são-jorge, cardápio de café coado e pão de queijo, lambe-lambes, totó.
- **Sinalização própria da Vizin:** neon "A Resenha", capacho "Colaí", placar "VZN". Nenhuma marca real.
- **Animações ambientes discretas:** vapor, telas, neon com uma letra falhando, luzes oscilando de leve. Nada pisca forte nem compete com os avatares.
- **Escala do MVP:** salas de até ~200 tiles com 55–80% de área andável. Pequenas o bastante para parecerem cheias com poucas pessoas.

### Regras de arte de cenário

- Tile 64×32; parede de 104 px com espessura de 6 px; mesmo pixel do avatar (um avatar em pé ≈ 60 px, encosto de sofá ≈ 30 px, balcão ≈ 36 px).
- Sombreamento em rampas de 5 tons: topo claro, face +y base, face +x sombra, com realce nas arestas. Luz de cena vem do motor, nunca pintada.
- Superfícies opacas. Semitransparência só em sombra de contato, vapor e halo (alfa ≤ 160).
- Brilho (telas, neon, vidro) vai no sprite `.emissive`, com quadros lado a lado.
- Texto e objetos assimétricos recebem orientação desenhada. Espelho só para o que é simétrico.
- Formato, âncoras, footprints, nomes e validação: [especificação](world-format.md) e [pipeline](p0.4-world-foundation.md#4-pipeline-de-arte-de-ambiente).

## 07. Interface

A interface deve complementar o mundo, sem competir visualmente com ele.

- Tipografia moderna e legível.
- Menus compactos.
- Ícones consistentes.
- Balões de conversa.
- Painéis de personalização.
- Atalhos de teclado.
- Transições discretas.
- Contraste adequado para ambientes escuros.

A interface não precisa utilizar pixel art. A combinação entre mundo pixelado e interface contemporânea faz parte da identidade do produto.

## 08. Padrões técnicos consolidados

Validados no protótipo da P0.1 (medições e evidências no [registro](p0.1-motor-grafico.md)):

| Elemento | Padrão | Status |
|---|---|---|
| Renderização | PixiJS v8 (WebGL), atrás de uma interface própria de renderizador; a lógica do mundo não importa o motor | **Consolidado** |
| Tile isométrico | 64 × 32 px, projeção 2:1; bordas desenhadas pelo centro do pixel | **Consolidado** |
| Sprite-base do avatar | Quadro 48 × 64 px; pivô em (24, 62), a linha dos pés; pés na linha 61 | **Consolidado** |
| Avatar sentado | Pivô do quadril em (24, 45), a linha de contato com o assento; o renderer põe essa linha a `height` px acima do ponto `hip` declarado em cada assento. Pernas sentadas desenhadas à mão; tronco e cabeça iguais ao `idle0`. A "frente" do móvel (braço, encosto visto por trás, borda) é um subconjunto da própria arte, desenhado por cima de quem senta ([P1.5b](p1.5b-arte-assentos.md)) | **Consolidado** (P1.5b) |
| Retrato do avatar | 96 × 96 px, desenhado na resolução nativa (não é ampliação do sprite), mesmos atributos e paletas do sprite | **Validado como prova de conceito** (P0.3; arte final pendente) |
| Direções | 4 direções isométricas (SE, SW, NE, NW). Frente e costas desenhadas; SW/NW por espelhamento, exceto itens assimétricos | **Consolidado** |
| Formato | PNG **indexada** (tipo 3) transparente, uma sprite sheet por peça (10 colunas × 2 ou 4 direções de 48×64; 6 até a P1.5b), manifesto de origem/licença por arquivo, validação automática no CI | **Consolidado** (pipeline da P0.3) |
| Escala | Somente múltiplos inteiros do pixel do dispositivo (escala CSS = zoom ÷ DPR); posições de sprite em pixel inteiro do mundo; amostragem `nearest` | **Consolidado** (100% de alinhamento medido em DPR 1, 1,25, 1,5 e 2) |
| Profundidade | **Ordenação por footprint** (comparação de caixas no chão + ordenação topológica), substituindo a ordenação pela posição dos pés, que falha com objetos de vários tiles | **Consolidado** |
| Iluminação | Mapa de luz na resolução do mundo: cor ambiente (**#6A789E**) + luzes radiais em faixas com dither, aplicadas por multiplicação; emissivos (janelas, telas, cúpulas) num passe com oclusão | **Consolidado** |
| Legibilidade dos avatares à noite | Avatares recebem a luz calculada na sua posição, nunca abaixo de um piso mínimo (#B4B9CC), para que tons de pele e cabelos escuros mantenham detalhe | **Consolidado** |
| Cor dos avatares | Paleta indexada: troca de cores-chave por rampas, em CPU, com cache de texturas por combinação de cores | **Consolidado** (shader como evolução; ver D12) |
| Ambientes | Salas declarativas `vizin.room/0.1` + catálogo `vizin.furniture/0.1`, validados no CI; a sala vira o mesmo `TileMap` do motor ([especificação](world-format.md)) | **Consolidado** (P0.4) |
| Arte de cenário | PNG indexada por orientação, âncora no canto do footprint, espelho troca eixos, emissivo `.emissive` em quadros, manifesto de origem/licença | **Consolidado** (P0.4; retoque final pendente, D17) |
| Piso e paredes | Compostos uma vez na CPU (`src/world/compose.ts`) em três camadas: piso, paredes e emissivo das paredes | **Consolidado** (P0.4) |
| Objetos interativos | Realce aditivo sob o ponteiro + rótulo; pontos de acesso declarados no catálogo | **Validado** (P0.4; sistemas por trás pendentes, D18) |

A lógica do mundo permanece separada da renderização gráfica, facilitando futuras evoluções do motor.

## 09. Restrições artísticas

Evitar:

- Estética excessivamente infantil.
- Ambientes corporativos genéricos.
- Excesso de neon ou efeitos visuais.
- Mistura de sprites com escalas de pixels incompatíveis.
- Complexidade gráfica desnecessária ao MVP.
- Escala fracionária de sprites (borra o pixel; ver seção 08).
- Iluminação que apague a identidade do avatar: nenhum tom de pele ou cabelo do catálogo pode perder olhos, boca ou silhueta no ambiente noturno.

## 10. Critérios de aceitação visual

Uma entrega artística será considerada adequada quando:

- Respeitar a identidade da Vizin.
- Manter consistência de perspectiva, escala e iluminação.
- Permitir identificar personagens e objetos interativos.
- Funcionar adequadamente em diferentes resoluções.
- Ser compatível com a customização modular (layout de quadros, pivô, camadas, canais de cor) e passar no validador de assets (`npm test`).
- Preservar a legibilidade da interface.
- Possuir origem e licenciamento documentados.
- Para itens de avatar: funcionar nas 4 direções e nos 8 tons de pele do catálogo, com e sem iluminação noturna, e em todas as cores das paletas do canal.
- Para itens de avatar: ter retrato 96×96 quando a peça aparecer do peito para cima.
- Para itens de cenário: ter footprint, âncora e orientações válidas, passar em `validateWorldAssets`, e não deixar avatar sem leitura no ponto onde fica (luz no peito ≥ piso de legibilidade).

## 11. Evolução futura

A direção artística deverá permitir a introdução progressiva de novos bairros, residências, estabelecimentos, roupas, pets, eventos, estações climáticas e períodos do dia.

O MVP estabelece a linguagem visual. Não estabelece o limite gráfico definitivo da Vizin.

## 12. Dívidas técnicas

Limitações restantes das fases P0.1 a P0.4.

**Bloqueiam o MVP**

| # | Dívida | Por quê |
|---|---|---|
| ~~D1~~ | ~~Escolha da proposta de avatar~~ | **Resolvida na P0.3**: proposta D — Urban Fashion |
| ~~D2~~ | ~~Pipeline de importação de PNGs reais + validação~~ | **Resolvida na P0.3** ([pipeline](p0.3-avatar-customization.md#pipeline-de-assets)) |
| D3 | Retrato 96×96 com arte final desenhada à mão | P0.3 validou o sistema com um esboço paramétrico; a arte final é pendente |
| D14 | Arte final dos itens piloto: cabelo cacheado de costas, quadros de caminhada revisados à mão, bolsa nas costas | Os quadros-chave são pixel a pixel; a derivação por rig é aproximada |
| D4 | Animações sentar, digitar, acenar e emotes, com ocupação de assentos e tiles interativos | Exigidas na seção 05 |
| D5 | Medição em GPU integrada, mobile, Firefox e Safari, e definição de um caminho para máquinas sem aceleração (SwiftShader: 6,5 fps) | Só uma GPU desktop foi medida |

**Podem ser resolvidas depois**

| # | Dívida | Situação atual |
|---|---|---|
| D6 | Ordenação de profundidade O(n²) | 0,9 ms com 200 itens; 6,8 ms com 500. Particionar por região se as salas crescerem |
| D7 | Passe emissivo redesenha a cena para fazer a oclusão | Custo próximo ao do draw principal; restringir às regiões emissivas |
| D8 | A* aloca buffers a cada chamada; caminhos sem suavização | ~11 ms em 128×128; adequado para cliques |
| D9 | Avatares não colidem entre si | Comum em mundos sociais; rever junto com D4 |
| D10 | Zoom só inteiro: telas intermediárias cortam até ~20% ou ficam pequenas | Decisão consciente pela nitidez |
| D11 | Modo legibilidade ilumina o avatar por inteiro (sem gradiente sobre o corpo) | Pode parecer "recortado" perto de luzes fortes; avaliar contorno de leitura ou rim light com a arte final |
| D12 | Troca de paleta em CPU cria uma textura por combinação sheet + cores | Resolvido o problema de cor (P0.3). Com 500 avatares de cores aleatórias: ~730 texturas (estimativa de ~100 MB de VRAM). Migrar para shader com textura de paleta (LUT) quando houver muitos usuários |
| D13 | Camada de entrada (DOM) sem teste automatizado | Validada no navegador |
| D16 | Em 1280×720 A Resenha cai para zoom 1× | Consequência de D10; a câmera segue o jogador |
| D17 | Arte de cenário sem retoque manual num editor de pixel art | Desenhada pixel a pixel em código e revisada em prancha ([P0.4](p0.4-world-foundation.md#7-limitações-e-dívidas)) |
| D18 | Interações de cenário só anunciadas ("em breve") | Pontos de acesso prontos; sistemas junto com D4 |
| D19 | Sem objetos sobre mesas como itens separados nem estados de móvel | O formato prevê evolução |
| D20 | Fora do mapa de luz aparece um retângulo mais escuro que a página em telas largas | Já existia na P0.3 |
| D21 | `connections` sem transição entre salas | Só há uma sala |
| D22 | Preview do editor de avatar ainda usa o piso histórico | Editor fora do escopo da P0.4 |
| D15 | Cache de texturas do avatar (`AvatarArt.frames` em `PixiRenderer.ts`) cresce sem limite explícito: cada combinação sheet + cores vista na sessão fica na memória até a página fechar, sem LRU nem liberação quando nenhum avatar a usa | Registrada no hardening da P0.3, sem otimização por ora. Irrelevante com poucos looks; com muitos usuários trocando de cor, crescimento contínuo de VRAM. Resolver junto com D12 (LUT) ou com contagem de referências + `destroy()` |

---

**Vizin — Colaí na resenha. O mundo do seu jeito.**
