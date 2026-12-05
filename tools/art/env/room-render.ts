// Render offline de uma sala (ferramenta de evidência): mesma composição do jogo
// (src/world/compose.ts) + móveis na ordem de profundidade do motor + emissivos.
// Sem mapa de luz: mostra a arte "crua" (a iluminação noturna é validada no navegador).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { decodePNG } from '../../../src/avatar/png';
import { buildRoom, type RoomScene } from '../../../src/world/room';
import { composeStatic, Layer, spritePlacement, type RGBAImage } from '../../../src/world/compose';
import { World } from '../../../src/core/world';
import type { FurnitureCatalog, RoomDef } from '../../../src/world/types';

const ROOT = 'assets/world';
const cache = new Map<string, RGBAImage | undefined>();
export function loadImage(sprite: string): RGBAImage | undefined {
  if (!cache.has(sprite)) {
    try {
      cache.set(sprite, decodePNG(new Uint8Array(readFileSync(join(ROOT, `${sprite}.png`))), (b) => new Uint8Array(inflateSync(b))));
    } catch { cache.set(sprite, undefined); }
  }
  return cache.get(sprite);
}
export const loadCatalog = () => JSON.parse(readFileSync(join(ROOT, 'furniture.json'), 'utf8')) as FurnitureCatalog;
export const loadRoomDef = (id: string) => JSON.parse(readFileSync(join(ROOT, 'rooms', `${id}.json`), 'utf8')) as RoomDef;
export const loadScene = (id: string): RoomScene => buildRoom(loadRoomDef(id), loadCatalog());

/** Imagem da sala em 1× (pixels de mundo), opcionalmente com sprites extras (avatares) por id. */
export function renderRoom(scene: RoomScene, opts: { emissiveFrame?: number; extras?: Map<string, (l: Layer) => void>; world?: World } = {}): Layer {
  const st = composeStatic(scene, loadImage);
  const out = new Layer(st.bounds.width, st.bounds.height, st.bounds.x, st.bounds.y);
  const bg = 0x111827;
  for (let i = 0; i < out.rgba.length; i += 4) { out.rgba[i] = bg >> 16; out.rgba[i + 1] = (bg >> 8) & 255; out.rgba[i + 2] = bg & 255; out.rgba[i + 3] = 255; }
  out.draw(st.wallsEmissive, st.bounds.x, st.bounds.y);
  out.draw(st.walls, st.bounds.x, st.bounds.y);
  const ef = opts.emissiveFrame ?? 0;
  const emit = (f: (typeof scene.furniture)[number]) => {
    const s = spritePlacement(f, loadImage);
    if (!s?.emissive) return;
    const fw = s.emissive.width / s.emissiveFrames;
    out.draw(s.emissive, s.x, s.y, (ef % s.emissiveFrames) * fw, fw, s.mirror);
  };
  for (const f of scene.furniture.filter((o) => o.wall)) {
    const s = spritePlacement(f, loadImage);
    if (s) out.draw(s.image, s.x, s.y, 0, s.frameWidth, s.mirror);
    emit(f);
  }
  out.draw(st.floor, st.bounds.x, st.bounds.y);
  const world = opts.world ?? new World(scene.map);
  for (const id of world.depthOrder()) {
    const extra = opts.extras?.get(id);
    if (extra) { extra(out); continue; }
    const f = scene.furniture.find((o) => o.id === id);
    if (!f) continue;
    const s = spritePlacement(f, loadImage);
    if (s) out.draw(s.image, s.x, s.y, 0, s.frameWidth, s.mirror);
    emit(f);
  }
  if (st.missing.length) throw new Error(`sprites ausentes: ${st.missing.join(', ')}`);
  return out;
}

/** Amplia uma camada por um fator inteiro (pranchas). */
export function upscale(l: { width: number; height: number; rgba: Uint8ClampedArray }, k: number) {
  const out = new Uint8ClampedArray(l.width * k * l.height * k * 4);
  for (let y = 0; y < l.height * k; y++) for (let x = 0; x < l.width * k; x++) {
    const s = (Math.floor(y / k) * l.width + Math.floor(x / k)) * 4;
    out.set(l.rgba.subarray(s, s + 4), (y * l.width * k + x) * 4);
  }
  return { width: l.width * k, height: l.height * k, rgba: out };
}
