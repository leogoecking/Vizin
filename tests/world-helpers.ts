// Carregamento dos dados de mundo reais para os testes (Node).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { decodePNG } from '../src/avatar/png';
import { buildRoom } from '../src/world/room';
import type { FurnitureCatalog, RoomDef } from '../src/world/types';

export const ROOT = 'assets/world';
export const catalog = (): FurnitureCatalog => JSON.parse(readFileSync(join(ROOT, 'furniture.json'), 'utf8'));
export const roomDef = (id: string): RoomDef => JSON.parse(readFileSync(join(ROOT, 'rooms', `${id}.json`), 'utf8'));
export const ROOM_IDS = readdirSync(join(ROOT, 'rooms')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
export const scene = (id = 'a-resenha') => buildRoom(roomDef(id), catalog());
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
export const pngFiles = () => walk(ROOT).filter((f) => f.endsWith('.png')).map((f) => relative(ROOT, f));
export const decode = (rel: string) => decodePNG(new Uint8Array(readFileSync(join(ROOT, rel))), (b) => new Uint8Array(inflateSync(b)));
/** Clone profundo de um objeto JSON. */
export const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
