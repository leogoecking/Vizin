// Sala de teste da P0.1: convivência, descanso, estudo/trabalho e entretenimento.
import { TileMap, type WorldObject } from './map';

export const ROOM_W = 12;
export const ROOM_H = 10;

export function createTestRoom(): TileMap {
  const objects: WorldObject[] = [
    { id: 'rug', kind: 'rug', x: 3, y: 4, w: 4, h: 3, blocking: false, floor: true },
    { id: 'sofa', kind: 'sofa', x: 3, y: 7, w: 3, h: 1, blocking: true }, // multi-tile no eixo x
    { id: 'table', kind: 'coffee-table', x: 4, y: 5, w: 2, h: 1, blocking: true },
    { id: 'tv', kind: 'tv-stand', x: 3, y: 0, w: 3, h: 1, blocking: true },
    { id: 'shelf', kind: 'bookshelf', x: 0, y: 2, w: 1, h: 3, blocking: true }, // multi-tile no eixo y
    { id: 'desk', kind: 'desk', x: 8, y: 0, w: 2, h: 1, blocking: true },
    { id: 'counter', kind: 'counter', x: 10, y: 4, w: 1, h: 4, blocking: true }, // longo, no meio da sala
    { id: 'lamp', kind: 'floor-lamp', x: 2, y: 7, w: 1, h: 1, blocking: true },
    { id: 'plant1', kind: 'plant', x: 0, y: 0, w: 1, h: 1, blocking: true },
    { id: 'plant2', kind: 'plant', x: 11, y: 0, w: 1, h: 1, blocking: true },
    { id: 'plant3', kind: 'plant', x: 7, y: 9, w: 1, h: 1, blocking: true },
    { id: 'beanbag', kind: 'beanbag', x: 7, y: 4, w: 1, h: 1, blocking: true },
  ];
  return new TileMap(ROOM_W, ROOM_H, objects);
}
