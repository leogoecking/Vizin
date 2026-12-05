# VIZIN — Mini Art Bible

**Colaí na resenha. O mundo do seu jeito.**

Versão: 0.2 | Direção artística do MVP, consolidada após a P0.1 ([registro](p0.1-motor-grafico.md)) e com a fundação de avatar da P0.2 ([registro](p0.2-avatar-foundation.md))

> **Estado da identidade dos avatares:** nenhuma das propostas A, B e C será adotada integralmente. A proposta D — Urban Fashion ([P0.2.1](p0.2.1-avatar-refinement.md)) é a candidata atual e aguarda aprovação visual do proprietário. Até lá, este documento fixa apenas as regras comuns a todas as propostas. Em avaliação na P0.2.1: luz ambiente mais clara (#6A789E) e rim light sem tint para cabelos escuros.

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

A customização é modular: corpo, pele, expressão, cabelo, roupas, calçados e acessórios se combinam sem um sprite completo para cada combinação. A especificação técnica completa está na [P0.2](p0.2-avatar-foundation.md#especificação-preliminar-dos-assets). Resumo das regras **consolidadas**:

**Camadas.** Cada peça pertence a uma camada. A ordem muda com a vista:

| Vista | Ordem (fundo → frente) |
|---|---|
| Frente (SE/SW) | `back` → `hairBack` → `body` → `face` → `bottom` → `shoes` → `top` → `torso` → `faceAcc` → `hairFront` → `head` |
| Costas (NE/NW) | `body` → `face` → `bottom` → `shoes` → `top` → `torso` → `hairBack` → `hairFront` → `head` → `back` → `faceAcc` |

**Camadas traseiras e dianteiras.** Um item pode ter peças em mais de uma camada. A mochila, por exemplo, tem o volume em `back` (atrás do corpo na frente, à frente nas costas) e as alças em `torso`. Cabelos volumosos ou longos têm `hairBack` além de `hairFront`.

**Itens assimétricos.** Por padrão, SW e NW são o espelho de SE e NE. Um item cuja leitura muda com o espelho (risca lateral, bolsa transversal, logos, estampas com texto, bolsa de um ombro) declara `asymmetric: true` e traz arte própria para as quatro direções. O lado de um detalhe é definido no corpo do personagem (ex.: "ombro direito"), nunca no lado da tela.

**Cor (tint).** As peças tingíveis são desenhadas em tons de cinza e coloridas por multiplicação. Os canais são `skin`, `hair`, `primary` e `secondary`. Uma peça de várias cores é dividida em peças, uma por canal (ex.: jaqueta = `shell` primária + `inner` secundária). Detalhes que não devem mudar (rosto, solado, jeans, lentes) são pré-coloridos (`channel: none`). Como o tint só escurece, o tom mais claro da arte deve ser branco puro.

**Contorno (preliminar, depende da proposta).** Toda peça tem contorno de 1 px, exceto rosto e detalhes finos pré-coloridos. Há três variantes em avaliação: escuro neutro (#161B26), sel-out (versão escura da cor vizinha) e preto forte. A escolha acompanha a proposta final.

**Compatibilidade.** É um item por slot. Os conflitos são declarados por item ou por tag. Um chapéu exige que o cabelo tenha a variante `underHat`; um cabelo sem essa variante é recusado com explicação, nunca cortado em silêncio.

## 05. Animações

Animações iniciais:

- Idle (2 quadros, validado).
- Caminhada (4 quadros, validado).
- Sentar.
- Digitar.
- Acenar.
- Reações e emotes básicos. As expressões faciais (neutra, feliz e surpresa) já existem como camada `face`.

O movimento deve ser responsivo, natural e compatível com teclado e mouse. Todas as camadas de um avatar seguem o mesmo layout de quadros (colunas `idle0, idle1, walk0…walk3`), para que qualquer combinação anime em sincronia.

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

Todo objeto declara um **footprint** retangular em tiles (`x, y, w, h`) e se é bloqueante. Objetos de vários tiles (sofá 3×1, balcão 1×4) são uma única imagem e não precisam ser fatiados.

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
| Retrato do avatar | 96 × 96 px | Pendente (não validado) |
| Direções | 4 direções isométricas (SE, SW, NE, NW). Frente e costas desenhadas; SW/NW por espelhamento, exceto itens assimétricos | **Consolidado** |
| Formato | PNG transparente, sprite sheets por peça, layout de quadros comum (ver seção 04 e a P0.2) | **Consolidado** (pipeline de importação pendente) |
| Escala | Somente múltiplos inteiros do pixel do dispositivo (escala CSS = zoom ÷ DPR); posições de sprite em pixel inteiro do mundo; amostragem `nearest` | **Consolidado** (100% de alinhamento medido em DPR 1, 1,25, 1,5 e 2) |
| Profundidade | **Ordenação por footprint** (comparação de caixas no chão + ordenação topológica), substituindo a ordenação pela posição dos pés, que falha com objetos de vários tiles | **Consolidado** |
| Iluminação | Mapa de luz na resolução do mundo: cor ambiente + luzes radiais em faixas com dither, aplicadas por multiplicação; emissivos (janelas, telas, cúpulas) num passe com oclusão | **Consolidado** |
| Legibilidade dos avatares à noite | Avatares recebem a luz calculada na sua posição, nunca abaixo de um piso mínimo (#B4B9CC), para que tons de pele e cabelos escuros mantenham detalhe | **Consolidado** (valor do piso ajustável com a arte final) |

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
- Ser compatível com a customização modular (layout de quadros, pivô, camadas, canais de cor).
- Preservar a legibilidade da interface.
- Possuir origem e licenciamento documentados.
- Para itens de avatar: funcionar nas 4 direções e nos 8 tons de pele do catálogo, com e sem iluminação noturna.

## 11. Evolução futura

A direção artística deverá permitir a introdução progressiva de novos bairros, residências, estabelecimentos, roupas, pets, eventos, estações climáticas e períodos do dia.

O MVP estabelece a linguagem visual. Não estabelece o limite gráfico definitivo da Vizin.

## 12. Dívidas técnicas

Limitações restantes das fases P0.1 e P0.2.

**Bloqueiam o MVP**

| # | Dívida | Por quê |
|---|---|---|
| D1 | Escolha da proposta de avatar (A, B ou C) pelo proprietário | Precede a arte final e o catálogo |
| D2 | Pipeline de importação de PNGs reais + validação contra o catálogo, substituindo a arte procedural | A arte atual é provisória, gerada por código |
| D3 | Retrato 96×96 do avatar (perfil e chat) | Exigido na seção 04; não prototipado |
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
| D12 | Tint por multiplicação não clareia nem muda tonalidade por região | Avaliar troca de paleta por shader, se a arte final exigir |
| D13 | Camada de entrada (DOM) sem teste automatizado | Validada no navegador |

---

**Vizin — Colaí na resenha. O mundo do seu jeito.**
