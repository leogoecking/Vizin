# VIZIN — Mini Art Bible

**Colaí na resenha. O mundo do seu jeito.**

Versão: 0.1 | Direção artística do MVP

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

A paleta orienta a atmosfera inicial, sem restringir a diversidade dos avatares ou ambientes futuros.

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

A customização deverá ser modular, permitindo combinar corpo, pele, cabelo, roupas, calçados e acessórios sem criar um sprite completo para cada combinação.

## 05. Animações

Animações iniciais:

- Idle.
- Caminhada.
- Sentar.
- Digitar.
- Acenar.
- Reações e emotes básicos.

O movimento deve ser responsivo, natural e compatível com teclado e mouse.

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

## 08. Padrões técnicos preliminares

| Elemento              | Especificação proposta                     |
| --------------------- | ------------------------------------------ |
| Renderização          | PixiJS                                     |
| Tile isométrico       | 64 × 32 px                                 |
| Sprite-base do avatar | 48 × 64 px                                 |
| Retrato do avatar     | 96 × 96 px                                 |
| Direções iniciais     | 4 direções isométricas                     |
| Formato dos sprites   | PNG transparente                           |
| Organização           | Sprite sheets e texturas agrupadas         |
| Escala                | Pixels nítidos, sem suavização dos sprites |
| Profundidade          | Ordenação por posição dos pés              |
| Iluminação            | Camadas, sombras e efeitos leves           |

Esses padrões deverão ser validados em um protótipo antes de serem consolidados.

A lógica do mundo deve permanecer separada da renderização gráfica, facilitando futuras evoluções do motor.

## 09. Restrições artísticas

Evitar:

- Estética excessivamente infantil.
- Ambientes corporativos genéricos.
- Excesso de neon ou efeitos visuais.
- Mistura de sprites com escalas de pixels incompatíveis.
- Complexidade gráfica desnecessária ao MVP.

## 10. Critérios de aceitação visual

Uma entrega artística será considerada adequada quando:

- Respeitar a identidade da Vizin.
- Manter consistência de perspectiva, escala e iluminação.
- Permitir identificar personagens e objetos interativos.
- Funcionar adequadamente em diferentes resoluções.
- Ser compatível com a customização modular.
- Preservar a legibilidade da interface.
- Possuir origem e licenciamento documentados.

## 11. Evolução futura

A direção artística deverá permitir a introdução progressiva de novos bairros, residências, estabelecimentos, roupas, pets, eventos, estações climáticas e períodos do dia.

O MVP estabelece a linguagem visual. Não estabelece o limite gráfico definitivo da Vizin.

---

**Vizin — Colaí na resenha. O mundo do seu jeito.**
