// Gera a arte de cenário (P0.4): pisos, painéis de parede e mobiliário como PNGs
// indexadas, mais assets/world/furniture.json (catálogo com âncoras) e o manifesto
// de origem/licença assets/world/ASSETS.json. As salas (assets/world/rooms) são
// escritas à mão e só referenciam ids deste catálogo.
// Uso: npm run art:env
import { test } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { encodeIndexedPNG } from '../png';
import type { PixelCanvas } from '../../src/render/art/pixel';
import type { FurnitureCatalog, FurnitureDef, RotationDef, WallPanelDef } from '../../src/world/types';
import { FURNITURE_SCHEMA } from '../../src/world/room';
import { mirrorCanvas, strip, WALL_H, WALL_T } from './env/kit';
import { FLOORS, floorSheet } from './env/floors';
import { PANELS, panelGeom, panelSheet } from './env/walls';
import { ITEMS } from './env/catalog';

const ROOT = 'assets/world';
const LICENSE = 'LicenseRef-Vizin-AllRightsReserved';
const hex = (n: number) => `#${n.toString(16).padStart(6, '0').toUpperCase()}`;

test('gera a arte de cenário', () => {
  for (const d of ['floors', 'walls', 'furniture']) rmSync(join(ROOT, d), { recursive: true, force: true });
  const manifest: Array<{ path: string; origin: string; author: string; license: string; source: string; method: string }> = [];
  const write = (rel: string, pc: PixelCanvas, source: string, method: string) => {
    const path = join(ROOT, `${rel}.png`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, encodeIndexedPNG(pc.width, pc.height, pc.data));
    manifest.push({ path: `${rel}.png`, origin: 'original', author: 'Projeto Vizin', license: LICENSE, source, method });
  };

  const floors = Object.entries(FLOORS).map(([id, f]) => {
    write(`floors/${id}`, floorSheet(id), 'tools/art/env/floors.ts', 'textura pixel a pixel no espaço da grade (32×32 texels por tile)');
    return { id, name: f.name, sprite: `floors/${id}`, variants: f.variants };
  });

  const walls: WallPanelDef[] = Object.entries(PANELS).map(([id, p]) => {
    for (const side of ['N', 'W'] as const) {
      const s = panelSheet(side, p.paint, p.variants);
      write(`walls/${id}.${side}`, s.base, 'tools/art/env/walls.ts', 'painel pixel a pixel no espaço da parede');
      if (s.emissive) write(`walls/${id}.${side}.emissive`, s.emissive, 'tools/art/env/walls.ts', 'emissivo do painel (vidro/cidade)');
    }
    return {
      id, name: p.name, sprite: { N: `walls/${id}.N`, W: `walls/${id}.W` }, variants: p.variants, height: p.paint.height,
      cap: hex(p.paint.cap), anchor: { N: panelGeom('N').anchor, W: panelGeom('W').anchor },
      ...(p.paint.emissive ? { emissive: true } : {}), ...(p.paint.height < WALL_H ? { low: true } : {}), ...(p.light ? { light: p.light } : {}),
    };
  });

  const furniture: FurnitureDef[] = ITEMS.map((it) => {
    const { method, rotations, ...meta } = it;
    const out: FurnitureDef = { ...meta, rotations: {} };
    const drawn = new Map<string, { sprite: string; anchor: [number, number]; front?: boolean }>();
    for (const [facing, r] of Object.entries(rotations)) {
      if (!r.paint) continue;
      const sp = r.paint();
      const rel = `furniture/${it.id}.${facing}`;
      const frames = sp.frames ?? [sp.base];
      write(rel, frames.length > 1 ? strip(frames) : sp.base, 'tools/art/env', method);
      if (sp.emissive?.length) {
        const want = it.emissiveFrames ?? 1;
        if (sp.emissive.length !== want) throw new Error(`${rel}: ${sp.emissive.length} quadros de emissivo, catálogo diz ${want}`);
        write(`${rel}.emissive`, strip(sp.emissive), 'tools/art/env', `${method} — emissivo`);
      } else if (it.emissiveFrames) throw new Error(`${rel}: catálogo pede emissivo e o pintor não gerou`);
      if (sp.front) {
        if (frames.length > 1) throw new Error(`${rel}: frente de móvel animado não é suportada`);
        write(`${rel}.front`, sp.front, 'tools/art/env', `${method} — frente para quem senta (subconjunto exato da base, P1.5b)`);
      }
      drawn.set(facing, { sprite: rel, anchor: sp.anchor, ...(sp.front ? { front: true } : {}) });
    }
    for (const [facing, r] of Object.entries(rotations)) {
      const rot: RotationDef = { footprint: r.footprint };
      if (r.paint) Object.assign(rot, drawn.get(facing));
      else if (r.sameAs) Object.assign(rot, drawn.get(r.sameAs));
      else if (r.mirrorOf) rot.mirrorOf = r.mirrorOf;
      if (r.seats) rot.seats = r.seats;
      if (r.interactions) rot.interactions = r.interactions;
      if (r.lights) rot.lights = r.lights;
      out.rotations[facing as keyof typeof out.rotations] = rot;
    }
    return out;
  });

  const catalog: FurnitureCatalog = {
    schema: FURNITURE_SCHEMA, root: ROOT, tile: { width: 64, height: 32 }, wall: { height: WALL_H, thickness: WALL_T },
    floors, walls, furniture,
  };
  writeFileSync(join(ROOT, 'furniture.json'), `${JSON.stringify(catalog, null, 2)}\n`);
  writeFileSync(join(ROOT, 'ASSETS.json'), `${JSON.stringify({
    schema: 'vizin.asset-manifest/0.1',
    licenses: { [LICENSE]: 'Arte original do projeto Vizin. Todos os direitos reservados até o proprietário definir uma licença.' },
    assets: manifest.sort((a, b) => a.path.localeCompare(b.path)),
  }, null, 2)}\n`);
  void mirrorCanvas;
});
