// Tipos do sistema de avatar modular (lógica pura: sem PixiJS e sem DOM).
// O catálogo (catalog.json) é a fonte de verdade dos metadados dos itens.

export type BodyId = string; // proposta/tipo de corpo: 'a' | 'b' | 'c' no P0.2
export type Facing = 'front' | 'back';
export type Dir = 'SE' | 'SW' | 'NE' | 'NW';

/** Camadas, do conceito à renderização. A ordem real depende da vista (frente/costas). */
export type LayerId =
  | 'back' // volume preso às costas (mochila)
  | 'hairBack' // cabelo atrás do corpo
  | 'body' // pele
  | 'face' // expressão
  | 'bottom'
  | 'shoes'
  | 'top'
  | 'torso' // alças, bolsas transversais
  | 'faceAcc' // óculos
  | 'hairFront'
  | 'head'; // bonés, chapéus

export type Slot = 'hair' | 'top' | 'bottom' | 'shoes' | 'head' | 'face' | 'back' | 'torso';

/** Canal de cor de uma peça. 'none' = arte pré-colorida, sem tint. */
export type Channel = 'skin' | 'hair' | 'primary' | 'secondary' | 'none';

export interface Piece {
  layer: LayerId;
  channel: Channel;
  /** Nome da peça; compõe o id da sheet. Padrão: o nome da camada. */
  name?: string;
  /** Restringe a peça a alguns corpos (padrão: todos os corpos do item). Ex.: brilho de cabelo só na proposta D. */
  bodies?: string[];
}

export interface ItemDef {
  id: string; // "<slot>.<nome>", minúsculas e hífens
  slot: Slot;
  name: string;
  bodies: BodyId[];
  /** true: arte própria para as 4 direções (sem espelhamento). */
  asymmetric: boolean;
  pieces: Piece[];
  /** Variantes de peças usadas em certos contextos (ex.: cabelo sob boné). */
  variants?: Record<string, Piece[]>;
  colors?: Partial<Record<'primary' | 'secondary', { default: string; palette: string }>>;
  tags?: string[];
  /** Exige que o cabelo equipado tenha esta variante (ex.: boné -> "underHat"). */
  requiresHairVariant?: string;
  /** Itens ("hair.short") ou tags ("tag:strap") incompatíveis. */
  conflicts?: string[];
}

export interface BodyDef {
  id: BodyId;
  name: string;
  expressions: string[];
}

export interface Catalog {
  schema: string;
  frame: { width: number; height: number; pivot: [number, number]; columns: string[] };
  layerOrder: Record<Facing, LayerId[]>;
  palettes: Record<string, string[]>;
  bodies: BodyDef[];
  items: ItemDef[];
}

export interface EquippedItem {
  id: string;
  colors?: Partial<Record<'primary' | 'secondary', string>>;
}

export interface Look {
  body: BodyId;
  skin: string; // "#rrggbb"
  hairColor: string;
  expression: string;
  items: Partial<Record<Slot, EquippedItem>>;
}

/** Uma sprite a desenhar, já resolvida para uma direção. */
export interface ResolvedLayer {
  layer: LayerId;
  /** Id da sheet: "<corpo>/<item>.<peça>" ou "<corpo>/body", "<corpo>/expr.<expr>". */
  sheet: string;
  /** Linha da sheet: simétrica 0=frente 1=costas; assimétrica 0..3 = SE, SW, NE, NW. */
  row: number;
  /** Espelhar a sprite na horizontal (SW/NW de peças simétricas). */
  mirror: boolean;
  /** Cor a aplicar por multiplicação, ou null (pré-colorida). */
  tint: string | null;
}
