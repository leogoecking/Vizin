// Carregamento no navegador dos assets de cenário (P0.4): catálogo de mobiliário,
// salas e PNGs. Mesmo caminho das PNGs do avatar: URLs com hash (import.meta.glob) +
// decodificador próprio (cores exatas, sem gestão de cor do navegador).
import { decodePNGAsync, type DecodedImage } from '../avatar/png';
import type { FurnitureCatalog, RoomDef } from '../world/types';
import catalogJson from '../../assets/world/furniture.json';

const URLS = import.meta.glob('../../assets/world/**/*.png', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const ROOMS = import.meta.glob('../../assets/world/rooms/*.json', { import: 'default', eager: true }) as Record<string, RoomDef>;

export const furnitureCatalog = catalogJson as unknown as FurnitureCatalog;
export const rooms: Map<string, RoomDef> = new Map(Object.values(ROOMS).map((r) => [r.id, r]));

export interface WorldAssets {
  catalog: FurnitureCatalog;
  images: Map<string, DecodedImage>;
  bytes: number;
  ms: number;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Sprites usados por uma sala (pisos, painéis e emissivos, móveis e emissivos). */
export function spritesOf(room: RoomDef, c: FurnitureCatalog = furnitureCatalog): string[] {
  const out = new Set<string>();
  for (const f of room.floors) { const m = c.floors.find((x) => x.id === f.material); if (m) out.add(m.sprite); }
  for (const w of room.walls) {
    const p = c.walls.find((x) => x.id === w.panel);
    if (!p) continue;
    out.add(p.sprite[w.side]);
    if (p.emissive) out.add(`${p.sprite[w.side]}.emissive`);
  }
  for (const pl of room.furniture) {
    const def = c.furniture.find((x) => x.id === pl.item);
    const r = def?.rotations[pl.facing];
    if (!def || !r) continue;
    const drawn = r.mirrorOf ? def.rotations[r.mirrorOf] : r;
    const src = drawn?.sprite;
    if (!src) continue;
    out.add(src);
    if (def.emissiveFrames) out.add(`${src}.emissive`);
    if (drawn.front) out.add(`${src}.front`); // P1.5b
  }
  return [...out];
}

export async function loadWorldAssets(room: RoomDef, c: FurnitureCatalog = furnitureCatalog): Promise<WorldAssets> {
  const t0 = performance.now();
  let bytes = 0;
  const entries = await Promise.all(spritesOf(room, c).map(async (id) => {
    const url = URLS[`../../assets/world/${id}.png`];
    if (!url) throw new Error(`asset de cenário ausente no build: ${id}.png`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`falha ao carregar ${id}.png (${res.status})`);
    const buf = new Uint8Array(await res.arrayBuffer());
    bytes += buf.length;
    return [id, await decodePNGAsync(buf, inflate)] as const;
  }));
  return { catalog: c, images: new Map(entries), bytes, ms: performance.now() - t0 };
}
