// Fonte do catálogo de mobiliário (P0.4): metadados + pintor de cada orientação desenhada.
// O build (tools/art/build-env.test.ts) roda os pintores, grava as PNGs e gera
// assets/world/furniture.json com as âncoras. O jogo lê só o JSON e as PNGs.
import type { Facing, FurnitureDef, InteractionDef, LightDef, SeatDef } from '../../../src/world/types';
import type { Sprite } from './kit';
import * as S from './seating';
import * as F from './furniture';
import * as D from './decor';

export interface RotSrc {
  /** Pintor (orientação desenhada). */
  paint?: () => Sprite;
  /** Espelha outra orientação desenhada. */
  mirrorOf?: Facing;
  /** Reaproveita o sprite de outra orientação sem espelhar (objetos simétricos). */
  sameAs?: Facing;
  footprint: [number, number];
  seats?: SeatDef[];
  interactions?: InteractionDef[];
  lights?: LightDef[];
}

export interface ItemSrc extends Omit<FurnitureDef, 'rotations'> {
  method: string;
  rotations: Partial<Record<Facing, RotSrc>>;
}

/**
 * Assento (P1.5a) com a geometria VISUAL da P1.5b: `height` = altura em px de mundo da linha de
 * contato do quadril (pivô (24, 45) do quadro do avatar) acima do chão; `hip` = ponto da grade,
 * relativo ao canto do tile do assento, sobre o qual o quadril fica (perto do encosto); `pose` =
 * colunas `sit` ou `sitLow`. Não muda a geometria autoritativa (tile, acesso, colisão).
 */
const seat = (at: [number, number], facing: Facing, access: [number, number], height: number, hip: [number, number] = [0.5, 0.5], pose: 'sit' | 'sitLow' = 'sit', occluded = true): SeatDef =>
  ({ at, facing, access, height, hip, pose, ...(occluded ? {} : { occluded: false }) });
const PINTOR = 'volumes isométricos com rampas de material + detalhes pixel a pixel (tools/art/env)';

export const ITEMS: ItemSrc[] = [
  // ---------------- assentos
  {
    id: 'sofa', name: 'Sofá coral de 2 lugares', category: 'seating', layer: 'object', blocking: true, height: 34, method: PINTOR,
    rotations: {
      SE: { paint: () => S.sofa('SE'), footprint: [1, 2], seats: [seat([0, 0], 'SE', [1, 0], 17, [0.55, 0.5]), seat([0, 1], 'SE', [1, 1], 17, [0.55, 0.5])] },
      NE: { paint: () => S.sofa('NE'), footprint: [2, 1], seats: [seat([0, 0], 'NE', [0, -1], 17, [0.5, 0.42]), seat([1, 0], 'NE', [1, -1], 17, [0.5, 0.42])] },
      SW: { mirrorOf: 'SE', footprint: [2, 1] },
      NW: { mirrorOf: 'NE', footprint: [1, 2] },
    },
  },
  {
    id: 'armchair', name: 'Poltrona mostarda', category: 'seating', layer: 'object', blocking: true, height: 36, method: PINTOR,
    rotations: {
      SE: { paint: () => S.armchair('SE'), footprint: [1, 1], seats: [seat([0, 0], 'SE', [1, 0], 17, [0.58, 0.5])] },
      NE: { paint: () => S.armchair('NE'), footprint: [1, 1], seats: [seat([0, 0], 'NE', [0, -1], 17, [0.5, 0.42])] },
      SW: { mirrorOf: 'SE', footprint: [1, 1] },
      NW: { mirrorOf: 'NE', footprint: [1, 1] },
    },
  },
  {
    id: 'beanbag', name: 'Puff de chita', category: 'seating', layer: 'object', blocking: true, height: 24, method: PINTOR,
    rotations: {
      SE: { paint: S.beanbag, footprint: [1, 1], seats: [seat([0, 0], 'SE', [1, 0], 10, [0.64, 0.5], 'sitLow', false)] },
      SW: { mirrorOf: 'SE', footprint: [1, 1] },
      NE: { sameAs: 'SE', footprint: [1, 1], seats: [seat([0, 0], 'NE', [0, -1], 10, [0.5, 0.4], 'sitLow', false)] },
      NW: { mirrorOf: 'NE', footprint: [1, 1] },
    },
  },
  {
    id: 'stool', name: 'Banqueta alta', category: 'seating', layer: 'object', blocking: true, height: 30, method: PINTOR,
    rotations: {
      SE: { paint: S.stool, footprint: [1, 1], seats: [seat([0, 0], 'SE', [-1, 0], 25, [0.5, 0.5], 'sit', false)] }, // de frente: canelas na frente da banqueta
      SW: { mirrorOf: 'SE', footprint: [1, 1] },
      NE: { sameAs: 'SE', footprint: [1, 1], seats: [seat([0, 0], 'NE', [0, 1], 25)] },
      NW: { mirrorOf: 'NE', footprint: [1, 1] },
    },
  },
  {
    id: 'bench', name: 'Banco de madeira', category: 'seating', layer: 'object', blocking: true, height: 26, method: PINTOR,
    rotations: {
      SE: { paint: () => S.bench('SE'), footprint: [1, 2], seats: [seat([0, 0], 'SE', [1, 0], 13, [0.45, 0.5]), seat([0, 1], 'SE', [1, 1], 13, [0.45, 0.5])] },
      NE: { paint: () => S.bench('NE'), footprint: [2, 1], seats: [seat([0, 0], 'NE', [0, -1], 13, [0.5, 0.55]), seat([1, 0], 'NE', [1, -1], 13, [0.5, 0.55])] },
      SW: { mirrorOf: 'SE', footprint: [2, 1] },
      NW: { mirrorOf: 'NE', footprint: [1, 2] },
    },
  },
  {
    id: 'hammock', name: 'Rede listrada', category: 'seating', layer: 'object', blocking: true, height: 44, method: PINTOR,
    rotations: {
      SE: { paint: S.hammock, footprint: [1, 2], seats: [seat([0, 1], 'SE', [1, 1], 14, [0.5, 0.1], 'sitLow')], interactions: [{ id: 'rest', kind: 'rest', label: 'Deitar na rede (em breve)', access: [1, 0] }] },
      SW: { mirrorOf: 'SE', footprint: [2, 1] },
    },
  },
  // ---------------- mesas
  {
    id: 'table.coffee', name: 'Mesa de centro', category: 'table', layer: 'object', blocking: true, height: 22, method: PINTOR,
    rotations: { SE: { paint: F.coffeeTable, footprint: [1, 1] }, SW: { mirrorOf: 'SE', footprint: [1, 1] } },
  },
  {
    id: 'table.bistro', name: 'Mesa bistrô de granilite', category: 'table', layer: 'object', blocking: true, height: 34, method: PINTOR,
    rotations: { SE: { paint: F.bistroTable, footprint: [1, 1] }, SW: { mirrorOf: 'SE', footprint: [1, 1] } },
  },
  {
    id: 'table.study', name: 'Mesa comunitária de estudo', category: 'work', layer: 'object', blocking: true, height: 40, method: PINTOR,
    emissiveFrames: 1,
    rotations: {
      SE: { paint: F.studyTable, footprint: [1, 3], lights: [{ at: [0.7, 0.9], z: 34, radius: 'small', color: '#F5B86B', intensity: 0.5 }] },
      SW: { mirrorOf: 'SE', footprint: [3, 1] },
    },
  },
  // ---------------- café
  {
    id: 'counter.cafe', name: 'Balcão de café', category: 'cafe', layer: 'object', blocking: true, height: 52, method: PINTOR,
    emissiveFrames: 4, emissivePeriod: 0.22,
    rotations: {
      SE: {
        paint: F.counter, footprint: [1, 3],
        interactions: [{ id: 'order', kind: 'order', label: 'Pedir um café (em breve)', access: [1, 1] }],
        lights: [{ at: [0.6, 1.5], z: 40, radius: 'mid', color: '#F5B86B', intensity: 0.55, flicker: 0.02 }],
      },
      SW: { mirrorOf: 'SE', footprint: [3, 1] },
    },
  },
  // ---------------- trabalho e estudo
  {
    id: 'workstation', name: 'Estação de trabalho', category: 'work', layer: 'object', blocking: true, height: 48, method: PINTOR,
    emissiveFrames: 2, emissivePeriod: 0.55,
    rotations: {
      SW: {
        paint: F.workstation, footprint: [1, 2], seats: [seat([0, 1], 'NE', [0, 2], 17, [0.5, 0.45])],
        interactions: [{ id: 'work', kind: 'work', label: 'Trabalhar (em breve)', access: [0, 2] }],
        lights: [{ at: [0.5, 0.6], z: 34, radius: 'small', color: '#76CED4', intensity: 0.55 }],
      },
      SE: { mirrorOf: 'SW', footprint: [2, 1] },
    },
  },
  {
    id: 'bookshelf', name: 'Estante de livros e discos', category: 'decor', layer: 'object', blocking: true, height: 64, method: PINTOR,
    rotations: {
      SE: { paint: F.bookshelf, footprint: [1, 2], interactions: [{ id: 'read', kind: 'read', label: 'Ver livros e discos', access: [1, 1] }] },
      SW: { mirrorOf: 'SE', footprint: [2, 1] },
    },
  },
  // ---------------- entretenimento
  {
    id: 'arcade', name: 'Fliperama', category: 'entertainment', layer: 'object', blocking: true, height: 64, method: PINTOR,
    emissiveFrames: 4, emissivePeriod: 0.16,
    rotations: {
      SW: {
        paint: F.arcade, footprint: [1, 1],
        interactions: [{ id: 'play', kind: 'play', label: 'Jogar (em breve)', access: [0, 1] }],
        lights: [{ at: [0.5, 1.0], z: 40, radius: 'mid', color: '#76CED4', intensity: 0.45, cycle: { colors: ['#76CED4', '#FF7A9C'], period: 0.64 } }],
      },
      SE: { mirrorOf: 'SW', footprint: [1, 1] },
    },
  },
  {
    id: 'foosball', name: 'Totó (pebolim)', category: 'entertainment', layer: 'object', blocking: true, height: 34, method: PINTOR,
    rotations: {
      SE: { paint: F.foosball, footprint: [1, 2], interactions: [{ id: 'play', kind: 'play', label: 'Jogar totó (em breve)', access: [1, 1] }] },
      SW: { mirrorOf: 'SE', footprint: [2, 1] },
    },
  },
  {
    id: 'telao', name: 'Telão', category: 'wall', layer: 'wall', blocking: false, height: 92, method: PINTOR,
    emissiveFrames: 4, emissivePeriod: 0.5,
    rotations: {
      SE: {
        paint: F.telao, footprint: [0, 3],
        interactions: [{ id: 'watch', kind: 'watch', label: 'Assistir ao jogo (em breve)', access: [2, 1] }],
        lights: [{ at: [0.7, 1.5], z: 58, radius: 'big', color: '#7FE0A0', intensity: 0.32, cycle: { colors: ['#7FE0A0', '#9FC4FF', '#7FE0A0', '#FFF0C8'], period: 0.5 } }],
      },
    },
  },
  // ---------------- plantas e luz
  {
    id: 'plant.monstera', name: 'Costela-de-adão', category: 'plant', layer: 'object', blocking: true, height: 56, method: PINTOR,
    rotations: { SE: { paint: D.monstera, footprint: [1, 1] }, SW: { mirrorOf: 'SE', footprint: [1, 1] } },
  },
  {
    id: 'plant.snake', name: 'Espada-de-são-jorge', category: 'plant', layer: 'object', blocking: true, height: 52, method: PINTOR,
    rotations: { SE: { paint: D.snakePlant, footprint: [1, 1] }, SW: { mirrorOf: 'SE', footprint: [1, 1] } },
  },
  {
    id: 'planter', name: 'Floreira comprida', category: 'plant', layer: 'object', blocking: true, height: 34, method: PINTOR,
    rotations: { SE: { paint: D.planter, footprint: [1, 2] }, SW: { mirrorOf: 'SE', footprint: [2, 1] } },
  },
  {
    id: 'lamp.floor', name: 'Luminária de arco', category: 'lighting', layer: 'object', blocking: true, height: 66, method: PINTOR,
    emissiveFrames: 1,
    rotations: {
      SE: {
        paint: D.floorLamp, footprint: [1, 1],
        lights: [
          { at: [0.75, 0.75], z: 20, radius: 'big', color: '#F5B86B', intensity: 0.8, flicker: 0.03 },
          { at: [0.7, 0.7], z: 54, radius: 'small', color: '#FFF0C8', intensity: 0.8 },
        ],
      },
      SW: { mirrorOf: 'SE', footprint: [1, 1] },
    },
  },
  // ---------------- chão
  {
    id: 'rug.chita', name: 'Tapete de chita', category: 'floor', layer: 'floor', blocking: false, height: 0, method: PINTOR,
    rotations: { SE: { paint: D.rugChita, footprint: [3, 2] }, SW: { mirrorOf: 'SE', footprint: [2, 3] } },
  },
  {
    id: 'doormat', name: 'Capacho "Colaí"', category: 'floor', layer: 'floor', blocking: false, height: 0, method: PINTOR,
    rotations: { SE: { paint: D.doormat, footprint: [1, 1] } },
  },
  // ---------------- parede
  {
    id: 'neon.resenha', name: 'Letreiro neon "A Resenha"', category: 'wall', layer: 'wall', blocking: false, height: 100, method: PINTOR,
    emissiveFrames: 4, emissivePeriod: 0.9,
    rotations: { SW: { paint: D.neonSign, footprint: [3, 0], lights: [{ at: [1.5, 0.6], z: 70, radius: 'big', color: '#FF7A9C', intensity: 0.3, flicker: 0.04 }] } },
  },
  {
    id: 'menu.board', name: 'Lousa do cardápio', category: 'wall', layer: 'wall', blocking: false, height: 96, method: PINTOR,
    rotations: { SE: { paint: D.menuBoard, footprint: [0, 2] } },
  },
  {
    id: 'posters', name: 'Lambe-lambes', category: 'wall', layer: 'wall', blocking: false, height: 90, method: PINTOR,
    rotations: { SW: { paint: D.posters, footprint: [1, 0] } },
  },
  {
    id: 'shelf.wall', name: 'Prateleira com samambaia', category: 'wall', layer: 'wall', blocking: false, height: 92, method: PINTOR,
    rotations: { SE: { paint: D.wallShelf, footprint: [0, 1] } },
  },
];
