# Formato de ambientes da Vizin

Especificação dos esquemas `vizin.room/0.1` (salas) e `vizin.furniture/0.1` (catálogo de cenário), introduzidos na [P0.4](p0.4-world-foundation.md).

Os dois são JSON declarativo e versionado. A lógica que os lê (`src/world/`) é pura: não importa PixiJS nem DOM e roda igual no navegador, nos testes e nas ferramentas de evidência. O renderizador só consome o resultado resolvido (`RoomScene`).

```
assets/world/
  furniture.json          catálogo: materiais de piso, painéis de parede e mobiliário (gerado por npm run art:env)
  ASSETS.json             manifesto de origem e licença de cada PNG (gerado)
  floors/*.png            pisos
  walls/*.png             painéis de parede (+ .emissive)
  furniture/*.png         móveis (+ .emissive)
  rooms/<id>.json         salas (escritas à mão)
```

| Módulo | Responsabilidade |
|---|---|
| `src/world/types.ts` | Tipos dos dois esquemas |
| `src/world/room.ts` | `validateCatalog`, `validateRoom`, `resolveRotation`, `buildRoom` → `RoomScene`, `interactionAt` |
| `src/world/compose.ts` | Composição estática (piso, paredes, emissivos) e posição dos sprites, em RGBA puro |
| `src/world/interact.ts` | Ações disponíveis por móvel, ação ao alcance, direção para encarar |
| `src/world/assets.ts` | Validação automatizada dos assets de cenário |

## Convenções de grade

- Grade isométrica 2:1, tile de 64×32 px. `gridToScreen(x, y) = ((x − y)·32, (x + y)·16)`.
- **x** cresce para baixo-direita na tela e **y** para baixo-esquerda. O tile (0, 0) fica no canto do fundo.
- Paredes de fundo: **N** é o plano y = 0 (parede direita na tela) e **W** é o plano x = 0 (parede esquerda). Não há paredes frontais: a câmera olha por cima delas.
- **Orientação (`facing`)** indica para onde aponta a frente do objeto, com os mesmos nomes das direções do avatar: SE = +x, SW = +y, NE = −y, NW = −x.
- Tiles são `[x, y]` inteiros. Retângulos são `[x, y, w, h]` em tiles.

## Catálogo — `vizin.furniture/0.1`

```jsonc
{
  "schema": "vizin.furniture/0.1",
  "root": "assets/world",
  "tile": { "width": 64, "height": 32 },
  "wall": { "height": 104, "thickness": 6 },
  "floors":    [ /* MaterialDef */ ],
  "walls":     [ /* WallPanelDef */ ],
  "furniture": [ /* FurnitureDef */ ]
}
```

### Material de piso (`MaterialDef`)

| Campo | Tipo | Significado |
|---|---|---|
| `id`, `name` | string | Identificador e nome exibível |
| `sprite` | string | Caminho sem extensão, relativo a `root` (ex.: `floors/taco`) |
| `variants` | int | Quantidade de tiles 64×32 lado a lado no sprite. A variante de cada tile é determinística (`variantOf(x, y, n)`) |

### Painel de parede (`WallPanelDef`)

Um painel cobre **1 tile** de parede. Os dois lados vêm em sprites separados porque a luz e os detalhes não são espelháveis.

| Campo | Tipo | Significado |
|---|---|---|
| `sprite` | `{N, W}` | Sprite de cada lado, com `variants` painéis lado a lado |
| `height` | int | Altura da parede neste painel (px). Painéis baixos (guarda-corpo) têm altura menor |
| `cap` | `#RRGGBB` | Cor do topo da espessura, usada também nas pontas e no canto |
| `anchor` | `{N, W}: [x, y]` | Pixel do painel que corresponde ao pé da parede no início do tile |
| `emissive` | bool | Existe `<sprite>.emissive` (vidro com a cidade, varal de luzes) |
| `low` | bool | Painel baixo: a vista aparece acima dele |
| `light` | `{color, intensity}` | Luz que o painel projeta para dentro da sala |

### Móvel (`FurnitureDef`)

| Campo | Tipo | Significado |
|---|---|---|
| `id`, `name` | string | `id` em minúsculas com `.`/`-`; `name` aparece no rótulo de hover |
| `category` | enum | `seating`, `table`, `cafe`, `work`, `entertainment`, `decor`, `plant`, `lighting`, `floor`, `wall`, `structure` |
| `layer` | enum | `object`: ordenado por profundidade. `floor`: composto no piso (tapete, capacho). `wall`: preso a uma parede de fundo |
| `blocking` | bool | Bloqueia os tiles do footprint. Itens `wall` e `floor` nunca bloqueiam |
| `height` | int | Altura aproximada em px (documentação e posição do rótulo) |
| `frames`, `framePeriod` | int, s | Quadros da arte base animada, lado a lado |
| `emissiveFrames`, `emissivePeriod` | int, s | Quadros de `<sprite>.emissive` (telas, neon, vapor), lado a lado |
| `rotations` | `{SE?, SW?, NE?, NW?}` | Orientações disponíveis (`RotationDef`) |

### Orientação (`RotationDef`)

| Campo | Significado |
|---|---|
| `sprite` | Sprite desta orientação (ausente quando `mirrorOf`) |
| `mirrorOf` | Usa o sprite de outra orientação espelhado na horizontal. Só pares que trocam os eixos: SE↔SW, NE↔NW |
| `footprint` | `[w, h]` em tiles nesta orientação. No espelho ele **troca** (`[h, w]` da origem), e o validador confere |
| `anchor` | Pixel da imagem que cai no canto superior do footprint (tile `(x, y)`, z = 0). No espelho: `[larguraDoQuadro − ax, ay]` |
| `seats[]` | `{at, facing, access}`: tile do assento (dentro do footprint), para onde o avatar sentado olha, e tile de acesso (fora, andável, adjacente) |
| `interactions[]` | `{id, kind, label, access}`. `kind` ∈ `sit`, `order`, `work`, `play`, `watch`, `rest`, `read`, `enter`. `access` é o tile onde o avatar para |
| `lights[]` | `{at, z, radius, color, intensity, flicker?, cycle?}`. `at` é contínuo e relativo ao footprint; `z` é a altura em px; `radius` ∈ `small`, `mid`, `big`; `cycle` alterna cores (telas) |

No espelho, tudo o que é relativo ao footprint troca de eixo: assentos, acessos e luzes (`[a, b]` → `[b, a]`, `facing` espelhado).

**Itens de parede** têm footprint de profundidade zero ao longo da parede: `[L, 0]` com `facing: SW` na parede N, e `[0, L]` com `facing: SE` na parede W. Não entram no mapa de colisão nem na ordenação. Ficam entre a parede e o piso.

## Sala — `vizin.room/0.1`

```jsonc
{
  "schema": "vizin.room/0.1",
  "id": "a-resenha",
  "name": "A Resenha",
  "version": 1,                         // versão do conteúdo; muda a cada revisão do layout
  "description": "…",
  "size": { "w": 14, "h": 11 },         // 4 a 64 tiles por eixo
  "floors": [ { "material": "taco", "rect": [0, 0, 14, 11] }, … ],   // a última região que cobre o tile vence
  "walls":  [ { "side": "N", "from": 0, "length": 5, "panel": "brick" }, … ],
  "furniture": [
    { "id": "balcao", "item": "counter.cafe", "at": [1, 4], "facing": "SE" },
    { "id": "telao", "item": "telao", "at": [0, 1], "facing": "SE", "wall": "W" }
  ],
  "spawns": [ { "id": "porta", "tile": [1, 8], "facing": "SE", "default": true } ],
  "zones":  [ { "id": "cafe", "name": "Café", "rects": [[0, 4, 4, 4]], "mood": "…" } ],
  "lights": [ { "id": "pendente-cafe", "at": [2.5, 5.5], "z": 70, "radius": "big", "color": "#F5B86B", "intensity": 0.5 } ],
  "connections": [ { "id": "rua", "label": "Rua", "tile": [1, 8], "to": null } ],
  "ambient": "#6A789E"                  // opcional
}
```

- `furniture[].at` é o canto do footprint (tile mínimo). Para itens de parede, é o tile inicial ao longo da parede, e `wall` diz qual.
- `zones` nomeiam áreas para a interface (nome da área ao entrar, mapa de áreas). Não alteram colisão.
- `connections` preparam portas para outras salas. `to: null` significa "ainda não existe". Não há transição implementada.

### Regras de validação

`validateCatalog` e `validateRoom` devolvem a lista de problemas. `buildRoom` lança se houver algum. Os testes exercitam cada regra com um caso inválido (`tests/room-format.test.ts`).

**Catálogo**
- ids únicos; espelho só de SE→SW / NE→NW, a partir de uma orientação com sprite;
- âncora presente; footprint espelhado trocado;
- itens de parede com footprint de profundidade zero, orientação compatível com a parede, não bloqueantes;
- assentos dentro do footprint, com acesso fora dele e adjacente;
- luzes com cor e raio válidos.

**Sala**
- esquema, id e versão; tamanho entre 4 e 64;
- todo tile com piso de material existente;
- cada tile das paredes N e W com exatamente um painel existente;
- móveis com item e orientação existentes, dentro da sala, sem sobreposição de bloqueantes, ids únicos;
- itens de parede na parede certa, fora de painéis emissivos ou baixos (janela, porta, terraço);
- exatamente um spawn padrão, todo spawn andável;
- **todo tile andável alcançável** a partir do spawn padrão (sem áreas isoladas);
- acessos de assentos e interações andáveis e alcançáveis;
- zonas dentro da sala e com algum tile alcançável;
- luzes dentro da sala (com folga); conexões em tiles andáveis e alcançáveis.

## O que `buildRoom` produz

`RoomScene`:
- `map: TileMap` — o mesmo mapa de colisão do motor da P0.1. Os móveis `object` entram como objetos com footprint; os `floor`, como objetos não bloqueantes fora da ordenação; os `wall`, fora do mapa.
- `floor[]` (material por tile), `wallPanels`, `furniture[]` (posição, rotação resolvida, espelho);
- `seats`, `interactions`, `lights` em coordenadas absolutas;
- `zoneAt(x, y)` e `spawn(id?)`.

O motor (`World`, colisão, A*, ordenação por footprint) **não mudou** para receber as salas: uma sala declarativa vira o mesmo `TileMap` que a sala de teste usava.

## Evolução do formato

- Mudanças compatíveis (campos opcionais novos) mantêm `0.1`. Mudanças que alterem o significado de um campo sobem a versão do esquema, e o validador recusa esquemas desconhecidos.
- Previstos e ainda fora: paredes frontais/portas internas, níveis de altura, objetos sobre mesas (empilhamento), estados de móvel (ligado/desligado), transição entre salas pelas `connections`.
