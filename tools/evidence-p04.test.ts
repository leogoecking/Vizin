// Pranchas de evidência da P0.4 (docs/evidence/p0.4). Uso: npm run evidence:p04
// Offline, com a mesma composição do jogo (src/world/compose.ts). A iluminação
// noturna e as animações são registradas no navegador (capturas e vídeo).
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodePNG } from './png';
import { loadCatalog, loadImage, loadScene, renderRoom, upscale } from './art/env/room-render';
import { text3 } from './art/env/kit';
import { resolveRotation } from '../src/world/room';
import { allActions } from '../src/world/interact';
import type { RGBAImage } from '../src/world/compose';
import type { Facing } from '../src/world/types';

const OUT = 'docs/evidence/p0.4';
const BG = 0x1b2232;

class Board {
  px: Uint8ClampedArray;
  constructor(readonly w: number, readonly h: number, bg = BG) {
    this.px = new Uint8ClampedArray(w * h * 4);
    this.rect(0, 0, w, h, bg);
  }
  rect(x: number, y: number, w: number, h: number, c: number, a = 1) {
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) {
      const d = (j * this.w + i) * 4;
      this.px[d] = this.px[d] * (1 - a) + (c >> 16) * a;
      this.px[d + 1] = this.px[d + 1] * (1 - a) + ((c >> 8) & 255) * a;
      this.px[d + 2] = this.px[d + 2] * (1 - a) + (c & 255) * a;
      this.px[d + 3] = 255;
    }
  }
  blit(img: RGBAImage, ox: number, oy: number, k = 1, sx = 0, sw = img.width, mirror = false) {
    for (let y = 0; y < img.height * k; y++) for (let x = 0; x < sw * k; x++) {
      const u = Math.floor(x / k);
      const s = (Math.floor(y / k) * img.width + sx + (mirror ? sw - 1 - u : u)) * 4;
      const a = img.rgba[s + 3];
      const dx = ox + x, dy = oy + y;
      if (!a || dx < 0 || dy < 0 || dx >= this.w || dy >= this.h) continue;
      const d = (dy * this.w + dx) * 4;
      for (let c = 0; c < 3; c++) this.px[d + c] = (img.rgba[s + c] * a + this.px[d + c] * (255 - a)) / 255;
    }
  }
  text(s: string, x: number, y: number, k = 2, c = 0xf4e9d7) {
    text3(s, (u, v) => this.rect(x + u * k, y + v * k, k, k, c));
  }
  save(name: string) { writeFileSync(`${OUT}/${name}`, encodePNG(this.w, this.h, this.px)); }
}

const ZONE_COLORS = [0x76ced4, 0xf5b86b, 0xe86a8a, 0xb6ef99, 0x9b8cf2, 0xf2d06b, 0x6fa8f2, 0xf28c5c];

/** Planta baixa esquemática: áreas, bloqueios, chegada, pontos de interação. */
function plan(id: string, cell = 22) {
  const s = loadScene(id);
  const { w: W, h: H } = s.def.size;
  const pad = 16, legend = 18 * s.def.zones.length + 30;
  const b = new Board(W * cell + pad * 2 + 200, Math.max(H * cell + pad * 2 + 30, legend));
  b.text(`${s.def.name.toUpperCase()} · ${id.toUpperCase()} · ${W}×${H}`, pad, 6, 2);
  const oy = pad + 14;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const zi = s.def.zones.findIndex((z) => z.id === s.zoneAt(x + 0.5, y + 0.5)?.id);
    b.rect(pad + x * cell, oy + y * cell, cell - 1, cell - 1, zi >= 0 ? ZONE_COLORS[zi % 8] : 0x3a4256, 0.55);
    if (!s.map.isWalkable(x, y)) b.rect(pad + x * cell + 3, oy + y * cell + 3, cell - 7, cell - 7, 0x111827, 0.85);
  }
  for (const a of allActions(s)) b.rect(pad + a.access[0] * cell + cell / 2 - 3, oy + a.access[1] * cell + cell / 2 - 3, 6, 6, a.kind === 'sit' ? 0xf4e9d7 : 0xffb347);
  const sp = s.spawn();
  b.rect(pad + sp.tile[0] * cell + 4, oy + sp.tile[1] * cell + 4, cell - 9, cell - 9, 0x30d158);
  // paredes N (topo) e W (esquerda)
  b.rect(pad - 4, oy - 4, W * cell + 4, 3, 0xc9b8a0);
  b.rect(pad - 4, oy - 4, 3, H * cell + 4, 0xc9b8a0);
  const lx = pad + W * cell + 16;
  s.def.zones.forEach((z, i) => { b.rect(lx, oy + i * 18, 12, 12, ZONE_COLORS[i % 8], 0.8); b.text(z.name, lx + 18, oy + i * 18 + 2, 2); });
  const ly = oy + s.def.zones.length * 18 + 8;
  b.rect(lx, ly, 12, 12, 0x30d158); b.text('CHEGADA', lx + 18, ly + 2, 2);
  b.rect(lx + 3, ly + 21, 6, 6, 0xffb347); b.text('INTERAÇÃO', lx + 18, ly + 20, 2);
  b.rect(lx + 3, ly + 39, 6, 6, 0xf4e9d7); b.text('ASSENTO', lx + 18, ly + 38, 2);
  b.rect(lx + 2, ly + 55, 8, 8, 0x111827); b.text('BLOQUEADO', lx + 18, ly + 56, 2);
  return b;
}

test('evidência P0.4', () => {
  mkdirSync(OUT, { recursive: true });
  // salas (arte crua, sem o mapa de luz) e plantas
  for (const [id, label] of [['a-resenha-salao', 'proposta-a-salao'], ['a-resenha', 'proposta-b-varanda']] as const) {
    const r = upscale(renderRoom(loadScene(id)), 2);
    const b = new Board(r.width, r.height);
    b.blit(r, 0, 0);
    b.save(`${label}.png`);
    plan(id).save(`${label}-planta.png`);
  }
  // catálogo: cada móvel em cada orientação (espelhos incluídos), 2×
  const c = loadCatalog();
  const cells: Array<{ img: RGBAImage; em?: RGBAImage; sw: number; mirror: boolean; label: string }> = [];
  for (const f of c.furniture) {
    for (const facing of ['SE', 'SW', 'NE', 'NW'] as Facing[]) {
      const r = resolveRotation(f, facing);
      if (!r) continue;
      const img = loadImage(r.sprite)!;
      cells.push({ img, em: f.emissiveFrames ? loadImage(`${r.sprite}.emissive`) : undefined, sw: img.width / (f.frames ?? 1), mirror: r.mirror, label: `${f.id} ${facing}` });
    }
  }
  const K = 2, CW = 150 * K, CH = 150 * K + 20, COLS = 8;
  const rows = Math.ceil(cells.length / COLS);
  const b = new Board(COLS * CW, rows * CH + 30);
  b.text(`CATÁLOGO INICIAL DE MOBILIÁRIO · ${c.furniture.length} ITENS · ${cells.length} ORIENTAÇÕES`, 10, 8, 2);
  cells.forEach((it, i) => {
    const x0 = (i % COLS) * CW, y0 = 30 + Math.floor(i / COLS) * CH;
    b.rect(x0 + 2, y0 + 2, CW - 4, CH - 4, 0x2a3346);
    const k = Math.min(K, Math.floor((CW - 12) / it.sw), Math.floor((CH - 34) / it.img.height)) || 1;
    const bx = x0 + Math.floor((CW - it.sw * k) / 2), by = y0 + CH - 22 - it.img.height * k;
    b.blit(it.img, bx, by, k, 0, it.sw, it.mirror);
    if (it.em) b.blit(it.em, bx, by, k, 0, it.sw, it.mirror); // primeiro quadro do emissivo (tela/neon acesos)
    b.text(it.label, x0 + 6, y0 + CH - 16, 2);
  });
  b.save('catalogo-mobiliario.png');
  // pisos e painéis
  const mats = [...c.floors.map((m) => loadImage(m.sprite)!), ...c.walls.map((p) => loadImage(p.sprite.N)!)];
  const mb = new Board(mats.reduce((s, m) => s + m.width * 3 + 12, 12), Math.max(...mats.map((m) => m.height)) * 3 + 24);
  let x = 12;
  for (const m of mats) { mb.blit(m, x, mb.h - 12 - m.height * 3, 3); x += m.width * 3 + 12; }
  mb.save('materiais.png');
});
