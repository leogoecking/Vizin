// Formato declarativo dos ambientes (P0.4). Puro: sem DOM, PixiJS nem render.
// Uma sala (RoomDef) referencia itens de um catálogo de mobiliário (FurnitureCatalog)
// e materiais de piso/parede; buildRoom() resolve tudo para coordenadas da grade.

/** Orientação = para onde a frente do objeto aponta (mesmos nomes das direções do avatar). */
export type Facing = 'SE' | 'SW' | 'NE' | 'NW';
/** Parede de fundo: N = plano y = 0 (fundo à direita na tela); W = plano x = 0 (fundo à esquerda). */
export type WallSide = 'N' | 'W';
export type Tile = [number, number];
/** Retângulo em tiles: [x, y, w, h]. */
export type Rect = [number, number, number, number];

// ---------------------------------------------------------------- catálogo

export interface SeatDef {
  /** Tile do assento, relativo ao canto do footprint (dentro dele). */
  at: Tile;
  /** Para onde o avatar sentado olha. */
  facing: Facing;
  /** Tile de acesso (fora do footprint, andável): onde o avatar para antes de sentar. */
  access: Tile;
  /**
   * P1.5b (só desenho): altura, em px de mundo acima do chão, da linha de contato do quadril com
   * o assento. No quadro do avatar essa linha é `frame.seatPivot` (24, 45) do catálogo de avatar.
   */
  height?: number;
  /** P1.5b (só desenho): ponto da grade, relativo ao canto do tile do assento, sob o quadril. Padrão [0.5, 0.5]. */
  hip?: [number, number];
  /** P1.5b: colunas da pose (`sit`: cadeira; `sitLow`: puff e rede). Padrão `sit`. */
  pose?: SeatPoseKind;
  /**
   * P1.5b: a frente do móvel (`<sprite>.front`) cobre quem senta aqui. Padrão true; `false` onde
   * as pernas ficam do lado da câmera e a frente as cortaria (banqueta vista de frente).
   */
  occluded?: boolean;
}

export type SeatPoseKind = 'sit' | 'sitLow';

export type InteractionKind = 'sit' | 'order' | 'work' | 'play' | 'watch' | 'rest' | 'read' | 'enter';

export interface InteractionDef {
  id: string;
  kind: InteractionKind;
  /** Rótulo curto para o jogador ("Jogar", "Pedir um café"). */
  label: string;
  /** Tile de acesso relativo ao footprint (fora dele, andável). */
  access: Tile;
}

export interface LightDef {
  /** Posição relativa ao canto do footprint, em tiles (contínuo). */
  at: [number, number];
  /** Altura em pixels de mundo acima do chão. */
  z: number;
  radius: 'small' | 'mid' | 'big';
  color: string;
  intensity: number;
  /** Oscilação relativa (0 = estável). */
  flicker?: number;
  /** Troca de cor em ciclo (telas): lista de cores, `period` em segundos por cor. */
  cycle?: { colors: string[]; period: number };
}

export interface RotationDef {
  /** Sprite (sem extensão), relativo a assets/world. Ausente se `mirrorOf`. */
  sprite?: string;
  /** Usa o sprite de outra orientação espelhado na horizontal (troca os eixos x/y). */
  mirrorOf?: Facing;
  /** Footprint [w, h] nesta orientação. */
  footprint: [number, number];
  /** Pixel da imagem que corresponde ao canto superior do footprint (grade (x, y), z = 0). */
  anchor?: [number, number];
  seats?: SeatDef[];
  interactions?: InteractionDef[];
  lights?: LightDef[];
  /** P1.5b: existe `<sprite>.front` (a frente do móvel que cobre quem senta). */
  front?: boolean;
}

export interface FurnitureDef {
  id: string;
  name: string;
  category: 'seating' | 'table' | 'cafe' | 'work' | 'entertainment' | 'decor' | 'plant' | 'lighting' | 'floor' | 'wall' | 'structure';
  /** floor: tapete, capacho (sem profundidade); object: ordenado por footprint; wall: preso à parede de fundo. */
  layer: 'floor' | 'object' | 'wall';
  blocking: boolean;
  /** Altura aproximada em px de mundo (documentação e bounding box). */
  height: number;
  /** Quadros do emissivo (telas, neon): sprite `<sprite>.emissive` com N quadros lado a lado. */
  emissiveFrames?: number;
  /** Segundos por quadro do emissivo. */
  emissivePeriod?: number;
  /** Quadros da arte base animada (vapor): `<sprite>` com N quadros lado a lado. */
  frames?: number;
  framePeriod?: number;
  rotations: Partial<Record<Facing, RotationDef>>;
}

export interface MaterialDef {
  id: string;
  name: string;
  /** Sprite com `variants` tiles 64×32 lado a lado. */
  sprite: string;
  variants: number;
}

export interface WallPanelDef {
  id: string;
  name: string;
  /** Sprites por lado (N: painel da parede direita; W: esquerda), `variants` painéis de 1 tile lado a lado. */
  sprite: Record<WallSide, string>;
  variants: number;
  /** Altura da parede neste painel (px de mundo); a capa (espessura) fica no topo. */
  height: number;
  /** Cor da capa (topo da espessura), usada também nas pontas e no canto. */
  cap: string;
  /** Pixel do pé da parede no início do tile, dentro de cada painel (por lado). */
  anchor: Record<WallSide, [number, number]>;
  /** Painel com emissivo (vidro com a cidade, neon). */
  emissive?: boolean;
  /** Painel baixo (guarda-corpo do terraço): a vista da cidade aparece acima. */
  low?: boolean;
  /** Pontos de luz que o painel projeta para dentro (janelas). */
  light?: { color: string; intensity: number };
}

export interface FurnitureCatalog {
  schema: string;
  /** Raiz dos sprites (relativa ao repositório). */
  root: string;
  tile: { width: number; height: number };
  wall: { height: number; thickness: number };
  floors: MaterialDef[];
  walls: WallPanelDef[];
  furniture: FurnitureDef[];
}

// ---------------------------------------------------------------- sala

export interface FloorRegion {
  material: string;
  rect: Rect;
}

export interface WallRun {
  side: WallSide;
  /** Primeiro tile da parede (x para N, y para W) e quantidade de tiles. */
  from: number;
  length: number;
  panel: string;
}

export interface Placement {
  id: string;
  item: string;
  /** Canto do footprint (tile mínimo). Para itens de parede: tile inicial ao longo da parede. */
  at: Tile;
  facing: Facing;
  /** Só itens de parede: em qual parede. */
  wall?: WallSide;
}

export interface SpawnDef {
  id: string;
  tile: Tile;
  facing: Facing;
  default?: boolean;
}

export interface ZoneDef {
  id: string;
  name: string;
  /** Uma ou mais áreas retangulares. */
  rects: Rect[];
  /** Tom do clima da área (documentação e UI). */
  mood?: string;
}

export interface ConnectionDef {
  id: string;
  label: string;
  /** Tile da passagem (andável) dentro da sala. */
  tile: Tile;
  /** Sala de destino (null = ainda não existe). */
  to: string | null;
  spawn?: string;
}

export interface RoomLight extends LightDef {
  id: string;
}

export interface RoomDef {
  schema: string;
  id: string;
  name: string;
  /** Versão do conteúdo da sala (muda a cada revisão do layout). */
  version: number;
  description?: string;
  size: { w: number; h: number };
  /** Regiões de piso: a última que cobre um tile vence. Todo tile precisa de piso. */
  floors: FloorRegion[];
  walls: WallRun[];
  furniture: Placement[];
  spawns: SpawnDef[];
  zones: ZoneDef[];
  lights: RoomLight[];
  connections: ConnectionDef[];
  /** Cor ambiente opcional (padrão: AMBIENT do Art Bible). */
  ambient?: string;
}
