// Cena de comparação da P0.2 (?scene=compare): os mesmos 4 looks, nas 4 direções,
// repetidos em uma linha por proposta. Tiles escolhidos livres na sala de teste.
import type { Direction } from './core/direction';
import type { Vec2 } from './core/iso';
import { legacyCatalog as catalog, equip } from './avatar/outfit';
import type { Look } from './avatar/types';

const S = catalog.palettes.skin;

function build(base: Omit<Look, 'items' | 'body'>, items: Array<[string, string?, string?]>): Look {
  let look: Look = { ...base, body: 'a', items: {} };
  for (const [id, primary, secondary] of items) {
    const r = equip(look, id);
    if (r.error) throw new Error(r.error);
    look = r.look;
    const eq = look.items[catalog.items.find((i) => i.id === id)!.slot]!;
    if (primary) eq.colors!.primary = primary;
    if (secondary) eq.colors!.secondary = secondary;
  }
  return look;
}

export const COMPARE_LOOKS: Array<{ look: Look; dir: Direction }> = [
  {
    dir: 'SE',
    look: build({ skin: S[0], hairColor: '#D9A55B', expression: 'happy' },
      [['hair.sidepart'], ['top.jacket', '#203B46', '#F4E9D7'], ['bottom.skirt', '#252B35'], ['shoes.sneakers', '#F4E9D7'], ['torso.crossbody', '#76CED4']]),
  },
  {
    dir: 'SW',
    look: build({ skin: S[7], hairColor: '#1E1612', expression: 'surprised' },
      [['hair.curly'], ['top.hoodie', '#E88B80'], ['bottom.jeans'], ['shoes.sneakers', '#F2F2F2'], ['head.cap', '#76CED4', '#252B35']]),
  },
  {
    dir: 'NE',
    look: build({ skin: S[4], hairColor: '#6B3E26', expression: 'neutral' },
      [['hair.short'], ['top.hoodie', '#B6EF99'], ['bottom.jeans'], ['shoes.sneakers', '#252B35'], ['back.backpack', '#F5B86B', '#252B35'], ['face.glasses']]),
  },
  {
    dir: 'NW',
    look: build({ skin: S[2], hairColor: '#E88B80', expression: 'neutral' },
      [['hair.curly'], ['top.jacket', '#F5B86B', '#252B35'], ['bottom.skirt', '#203B46'], ['shoes.sneakers', '#76CED4']]),
  },
];

/** Linhas x+y constantes: mesma altura na tela, 64 px entre avatares. */
export const COMPARE_ROWS: Array<{ body: string; tiles: Vec2[] }> = [
  { body: 'a', tiles: [{ x: 1, y: 4 }, { x: 2, y: 3 }, { x: 3, y: 2 }, { x: 4, y: 1 }] },
  { body: 'b', tiles: [{ x: 3, y: 5 }, { x: 4, y: 4 }, { x: 5, y: 3 }, { x: 6, y: 2 }] },
  { body: 'c', tiles: [{ x: 6, y: 6 }, { x: 7, y: 5 }, { x: 8, y: 4 }, { x: 9, y: 3 }] },
  { body: 'd', tiles: [{ x: 6, y: 9 }, { x: 7, y: 8 }, { x: 8, y: 7 }, { x: 9, y: 6 }] },
];
