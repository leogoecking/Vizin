// P1.5b — arte de sentar e oclusão pelos móveis: quadros preservados, colunas de sentar
// alinhadas, geometria visual dos 23 assentos e ordem de desenho (móvel → sentados → frente).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodePNG, type DecodedImage } from '../src/avatar/png';
import { catalog } from '../src/avatar/outfit';
import { requiredSheets } from '../src/avatar/outfit';
import { validateAssets, type AssetManifest } from '../src/avatar/assets';
import type { PaletteSpec } from '../src/avatar/palette';
import { scene } from '../server/src/room/factory';
import { tileCenter, gridToScreen } from '../src/core/iso';
import { World, FRONT_SUFFIX } from '../src/core/world';
import { seatPose } from '../src/world/interact';
import { defaultLook } from '../src/avatar/looks';
import { validateCatalog } from '../src/world/room';
import { spritePlacement } from '../src/world/compose';
import furnitureRaw from '../assets/world/furniture.json';
import type { FurnitureCatalog } from '../src/world/types';

const ROOT = 'assets/avatar';
const FW = 48, FH = 64;
const decode = (p: string) => decodePNG(new Uint8Array(readFileSync(p)), (b) => new Uint8Array(inflateSync(b)));
const sheets = new Map<string, DecodedImage>();
const sheet = (id: string) => {
  let img = sheets.get(id);
  if (!img) sheets.set(id, (img = decode(join(ROOT, `${id}.png`))));
  return img;
};
const col = (name: string) => catalog.frame.columns.indexOf(name);
/** Pixels RGBA de um quadro (linha, coluna). */
const frame = (img: DecodedImage, row: number, c: number) => {
  const out = new Uint8Array(FW * FH * 4);
  for (let y = 0; y < FH; y++) out.set(img.rgba.subarray(((row * FH + y) * img.width + c * FW) * 4, ((row * FH + y) * img.width + (c + 1) * FW) * 4), y * FW * 4);
  return out;
};
const px = (f: Uint8Array, x: number, y: number) => f.subarray((y * FW + x) * 4, (y * FW + x) * 4 + 4).join(',');

const baseline = JSON.parse(readFileSync('tests/fixtures/avatar-frames-p1.5a.json', 'utf8')) as { sheets: Record<string, string[][]> };
/** Peças com pernas/pés desenhados à mão para sentar (tools/art/urban/sit.ts). */
const LOWER = new Set(['body', 'bottom.jeans.bottom', 'bottom.joggers.bottom', 'shoes.sneakers.shoes']);
const LOWER_FROM = 42;
const LOW_FROM = 40;

describe('P1.5b: sheets de avatar com 10 colunas', () => {
  it('as colunas são as 6 históricas seguidas de sit0, sit1, sitLow0, sitLow1; pivô do quadril (24, 45)', () => {
    expect(catalog.frame.columns).toEqual(['idle0', 'idle1', 'walk0', 'walk1', 'walk2', 'walk3', 'sit0', 'sit1', 'sitLow0', 'sitLow1']);
    expect(catalog.frame.seatPivot).toEqual([24, 45]);
    expect(catalog.frame.pivot).toEqual([24, 62]);
  });

  it('os 6 quadros históricos de cada linha de cada sheet continuam com os MESMOS pixels decodificados (hash da P1.5a)', () => {
    const ids = Object.keys(baseline.sheets);
    expect(ids.length).toBe(16);
    let n = 0;
    for (const id of ids) {
      const img = sheet(`urban/${id}`);
      expect(img.width, id).toBe(FW * 10);
      baseline.sheets[id].forEach((hashes, row) => hashes.forEach((h, c) => {
        const got = createHash('sha256').update(frame(img, row, c)).digest('hex').slice(0, 16);
        expect(got, `${id} linha ${row} coluna ${c}`).toBe(h);
        n++;
      }));
    }
    expect(n).toBe(ids.reduce((s, id) => s + baseline.sheets[id].length * 6, 0));
  });

  it('o tronco, a cabeça e os acessórios das colunas de sentar são os do idle0 (todas as camadas alinhadas; sit1/sitLow1 respiram 1 px)', () => {
    for (const id of Object.keys(baseline.sheets)) {
      const img = sheet(`urban/${id}`);
      for (let row = 0; row < img.height / FH; row++) {
        const idle = frame(img, row, col('idle0'));
        for (const [name, bob] of [['sit0', 0], ['sit1', 1], ['sitLow0', 0], ['sitLow1', 1]] as const) {
          const f = frame(img, row, col(name));
          // acima das pernas desenhadas (joelhos do sitLow e da vista de costas começam em y=40)
          const until = LOWER.has(id) ? (name.startsWith('sitLow') || row === 1 ? LOW_FROM : LOWER_FROM) : FH;
          for (let y = 0; y < until; y++) for (let x = 0; x < FW; x++) {
            const src = y - bob >= 0 && y - bob <= 41 ? y - bob : y > 41 ? y : -1;
            const want = src < 0 ? '0,0,0,0' : px(idle, x, src);
            if (px(f, x, y) !== want && !(y > 41 && bob && y - bob <= 41)) expect(`${id} ${row} ${name} (${x},${y}): ${px(f, x, y)}`).toBe(`… ${want}`);
          }
        }
      }
    }
  });

  it('pose sentada de verdade (não deformação do quadro em pé): o corpo cobre o pivô do quadril e as pernas do idle somem', () => {
    const body = sheet('urban/body');
    for (let row = 0; row < 2; row++) {
      const idle = frame(body, row, col('idle0'));
      for (const name of ['sit0', 'sitLow0']) {
        const f = frame(body, row, col(name));
        expect(px(f, 24, 45).endsWith(',255'), `${row} ${name}`).toBe(true);
        let diff = 0;
        for (let y = LOWER_FROM; y < FH; y++) for (let x = 0; x < FW; x++) if (px(f, x, y) !== px(idle, x, y)) diff++;
        expect(diff, `${row} ${name}`).toBeGreaterThan(60);
        // nada no pivô dos pés: as pernas não chegam ao chão do quadro em pé
        let foot = 0;
        for (let x = 0; x < FW; x++) if (px(f, x, 61).endsWith(',255')) foot++;
        expect(foot, `${row} ${name}`).toBe(0);
      }
    }
  });

  it('o validador recusa corpo sentado fora da linha do quadril e colunas de sentar sem seatPivot', () => {
    const palettes = JSON.parse(readFileSync(join(ROOT, 'palettes.json'), 'utf8')) as PaletteSpec;
    const manifest = JSON.parse(readFileSync(join(ROOT, 'ASSETS.json'), 'utf8')) as AssetManifest;
    const images = new Map<string, DecodedImage>();
    const files: string[] = [];
    for (const b of catalog.bodies) for (const r of requiredSheets(b.id, catalog)) { images.set(r.sheet, sheet(r.sheet)); files.push(`${r.sheet}.png`); }
    for (const r of catalog.bodies.flatMap((b) => [`urban/portrait/${b.id}`])) void r;
    const base = { catalog, palettes, manifest, files: [...new Set([...files, ...manifest.assets.map((a) => a.path)])], images };
    for (const a of manifest.assets) if (!images.has(a.path.replace(/\.png$/, ''))) images.set(a.path.replace(/\.png$/, ''), decode(join(ROOT, a.path)));
    expect(validateAssets(base)).toEqual([]);
    // apaga a faixa do quadril no sit0 SE do corpo
    const body = images.get('urban/body')!;
    const cut = { ...body, rgba: new Uint8ClampedArray(body.rgba) };
    for (let y = 43; y < FH; y++) for (let x = 0; x < FW; x++) cut.rgba[(y * body.width + col('sit0') * FW + x) * 4 + 3] = 0;
    const e = validateAssets({ ...base, images: new Map([...images, ['urban/body', cut]]) });
    expect(e).toContain('urban/body.png [linha 0, coluna sit0]: o corpo sentado deve ocupar a linha do quadril (24,45)');
    const noPivot = { ...catalog, frame: { ...catalog.frame, seatPivot: undefined } };
    expect(validateAssets({ ...base, catalog: noPivot })).toContain('catalog.json: colunas de sentar sem frame.seatPivot (pivô do quadril)');
  });
});

const SEATS = scene.seats;
const center = (t: [number, number]) => tileCenter(t[0], t[1]);
const TYPES = ['sofa', 'armchair', 'beanbag', 'stool', 'bench', 'hammock', 'workstation'];
const itemOf = (furniture: string) => scene.furniture.find((f) => f.id === furniture)!;

describe('P1.5b: geometria visual declarativa dos 23 assentos', () => {
  it('frente por assento: banqueta de frente para a câmera e puff (sem encosto) ficam fora da frente', () => {
    for (const s of SEATS) {
      const def = itemOf(s.furniture).def;
      const open = def.id === 'beanbag' || (def.id === 'stool' && (s.facing === 'SE' || s.facing === 'SW'));
      expect(s.occluded, s.id).toBe(!open);
    }
    for (const openSeat of [
      SEATS.find((s) => itemOf(s.furniture).def.id === 'stool' && !s.occluded)!,
      SEATS.find((s) => itemOf(s.furniture).def.id === 'beanbag' && !s.occluded)!,
    ]) {
      const world = new World(scene.map);
      world.spawnAvatar('a', { x: scene.spawn().tile[0], y: scene.spawn().tile[1] }, defaultLook());
      world.setSeat('a', seatPose(scene, openSeat.id)!);
      const o = world.depthOrder();
      expect(o.slice(o.indexOf(openSeat.furniture), o.indexOf(openSeat.furniture) + 2)).toEqual([openSeat.furniture, 'a']);
      expect(o).not.toContain(openSeat.furniture + FRONT_SUFFIX);
    }
  });

  it('os 23 assentos dos 7 tipos têm altura, quadril dentro do tile e pose; puff e rede usam sitLow', () => {
    expect(SEATS.length).toBe(23);
    expect(new Set(SEATS.map((s) => itemOf(s.furniture).def.id))).toEqual(new Set(TYPES));
    for (const s of SEATS) {
      const def = itemOf(s.furniture).def;
      expect(s.height, s.id).toBeGreaterThanOrEqual(4);
      expect(s.height, s.id).toBeLessThanOrEqual(def.height);
      expect(s.hip[0] > s.tile[0] && s.hip[0] < s.tile[0] + 1 && s.hip[1] > s.tile[1] && s.hip[1] < s.tile[1] + 1, s.id).toBe(true);
      expect(s.pose, s.id).toBe(def.id === 'beanbag' || def.id === 'hammock' ? 'sitLow' : 'sit');
    }
  });

  it('a geometria AUTORITATIVA não muda: tile, acesso e direção dos assentos são os da P1.5a', () => {
    const snap = SEATS.map((s) => `${s.id} ${s.tile} ${s.access} ${s.facing}`).sort().join('\n');
    expect(createHash('sha256').update(snap).digest('hex').slice(0, 16)).toMatchInlineSnapshot(`"bbae33f84be3b605"`);
  });

  it('espelhar troca os eixos do quadril junto com o tile (assento SW/NW continua sob o corpo)', () => {
    for (const s of SEATS) {
      const f = itemOf(s.furniture);
      if (!f.rot.mirror) continue;
      const src = f.def.rotations[f.def.rotations[f.facing]!.mirrorOf!]!;
      const i = Number(s.id.split('#')[1]);
      const hip = src.seats![i].hip ?? [0.5, 0.5];
      expect([s.hip[0] - s.tile[0], s.hip[1] - s.tile[1]].map((v) => +v.toFixed(6)), s.id).toEqual([hip[1], hip[0]]);
    }
  });

  it('validateCatalog recusa assento sem altura, com quadril fora do tile ou com pose desconhecida', () => {
    const cat = structuredClone(furnitureRaw) as unknown as FurnitureCatalog;
    expect(validateCatalog(cat)).toEqual([]);
    const sofa = cat.furniture.find((f) => f.id === 'sofa')!.rotations.SE!.seats!;
    delete sofa[0].height;
    sofa[1].hip = [1.2, 0.5];
    const st = cat.furniture.find((f) => f.id === 'stool')!.rotations.SE!.seats!;
    (st[0] as { pose?: string }).pose = 'deitado';
    const e = validateCatalog(cat).join('\n');
    expect(e).toMatch(/sofa SE: assento 0,0 sem altura visual/);
    expect(e).toMatch(/sofa SE: quadril do assento 0,1 fora do tile/);
    expect(e).toMatch(/stool SE: pose deitado desconhecida/);
  });

  it('o quadril desenhado cai sobre o assento: entre o chão do tile e o topo do móvel, na tela', () => {
    for (const s of SEATS) {
      const f = itemOf(s.furniture);
      const p = spritePlacement(f, () => ({ width: 1, height: 1, rgba: new Uint8ClampedArray(4) }));
      void p;
      const hip = gridToScreen(s.hip[0], s.hip[1]);
      const floor = gridToScreen(center(s.tile).x, center(s.tile).y);
      expect(Math.abs(hip.x - floor.x), s.id).toBeLessThanOrEqual(32);
      expect(hip.y - s.height, s.id).toBeLessThan(floor.y + 16);
    }
  });
});

describe('P1.5b: oclusão — ordem móvel → sentados → frente', () => {
  const spawn = (world: World, id: string, t: [number, number]) => world.spawnAvatar(id, { x: t[0], y: t[1] }, defaultLook());

  it('a frente só entra na ordem com alguém sentado; sem ninguém, a ordem é a da P1.5a', () => {
    const world = new World(scene.map);
    spawn(world, 'a', scene.spawn().tile);
    expect(world.depthOrder().some((id) => id.endsWith(FRONT_SUFFIX))).toBe(false);
    world.setSeat('a', seatPose(scene, SEATS[0].id)!);
    expect(world.depthOrder().filter((id) => id.endsWith(FRONT_SUFFIX))).toEqual([`${SEATS[0].furniture}${FRONT_SUFFIX}`]);
    world.setSeat('a', undefined);
    expect(world.depthOrder().some((id) => id.endsWith(FRONT_SUFFIX))).toBe(false);
  });

  it('vários ocupantes no mesmo móvel: todos entre o móvel e a frente, do fundo para a frente pelo quadril', () => {
    const byF = new Map<string, typeof SEATS>();
    for (const s of SEATS) byF.set(s.furniture, [...(byF.get(s.furniture) ?? []), s]);
    let multi = 0;
    for (const [fid, seats] of byF) {
      if (seats.length < 2) continue;
      multi++;
      const world = new World(scene.map);
      // ordem de entrada invertida: a ordem de desenho não pode depender dela
      [...seats].reverse().forEach((s, i) => { spawn(world, `p${i}`, scene.spawn().tile); world.setSeat(`p${i}`, seatPose(scene, s.id)!); });
      const order = world.depthOrder();
      const f = order.indexOf(fid);
      const group = order.slice(f + 1, f + 1 + seats.length);
      expect(order[f + 1 + seats.length], fid).toBe(fid + FRONT_SUFFIX);
      const depth = (id: string) => { const h = world.get(id).seat!.hip!; return h.x + h.y; };
      expect(group.map(depth), fid).toEqual([...group.map(depth)].sort((a, b) => a - b));
      expect(new Set(group).size, fid).toBe(seats.length);
    }
    expect(multi).toBe(3); // os dois sofás e o banco
  });

  it('a sala cheia (23 sentados) e mais quem anda na frente e atrás de cada móvel ocupado: ninguém atravessa o grupo', () => {
    const world = new World(scene.map);
    SEATS.forEach((s, i) => { spawn(world, `s${i}`, scene.spawn().tile); world.setSeat(`s${i}`, seatPose(scene, s.id)!); });
    // vizinhos laterais andáveis de cada móvel com assento: atrás (x-1 ou y-1) e na frente (x+w ou y+h)
    const walkers: Array<{ id: string; furniture: string; front: boolean }> = [];
    const seen = new Set<string>();
    for (const s of SEATS) {
      const f = itemOf(s.furniture);
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const [w, h] = f.rot.footprint;
      const cand: Array<[[number, number], boolean]> = [];
      for (let k = 0; k < h; k++) cand.push([[f.x - 1, f.y + k], false], [[f.x + w, f.y + k], true]);
      for (let k = 0; k < w; k++) cand.push([[f.x + k, f.y - 1], false], [[f.x + k, f.y + h], true]);
      for (const [t, front] of cand) {
        if (!scene.map.isWalkable(t[0], t[1])) continue;
        const id = `w${walkers.length}`;
        spawn(world, id, t);
        walkers.push({ id, furniture: f.id, front });
      }
    }
    expect(walkers.some((w) => w.front) && walkers.some((w) => !w.front)).toBe(true);
    const order = world.depthOrder();
    for (const w of walkers) {
      const me = order.indexOf(w.id);
      const f = order.indexOf(w.furniture);
      const group = SEATS.filter((s) => s.furniture === w.furniture).map((s) => order.indexOf(`s${SEATS.indexOf(s)}`));
      const last = Math.max(f, order.indexOf(w.furniture + FRONT_SUFFIX), ...group);
      if (w.front) expect(me > last, `${w.id} na frente de ${w.furniture}`).toBe(true);
      else expect(me < f, `${w.id} atrás de ${w.furniture}`).toBe(true);
    }
    // os 23 sentados aparecem uma vez, depois do seu móvel; os cobertos, antes da frente dele
    for (const [i, s] of SEATS.entries()) {
      const me = order.indexOf(`s${i}`);
      const fr = order.indexOf(s.furniture + FRONT_SUFFIX);
      expect(me > order.indexOf(s.furniture), s.id).toBe(true);
      expect(s.occluded ? me < fr : fr === -1 || me > fr, s.id).toBe(true);
    }
    expect(order.length).toBe(new Set(order).size);
  });

  it('pose sem móvel conhecido (geometria antiga) cai na aproximação da P1.5a, sem frente', () => {
    const world = new World(scene.map);
    spawn(world, 'a', scene.spawn().tile);
    const p = seatPose(scene, SEATS[0].id)!;
    world.setSeat('a', { id: p.id, at: p.at, access: p.access, dir: p.dir });
    expect(world.depthOrder()).toContain('a');
    expect(world.depthOrder().some((id) => id.endsWith(FRONT_SUFFIX))).toBe(false);
  });

  it('o estado visual é sit enquanto sentado (local e remoto) e volta a idle/walk ao levantar', () => {
    const world = new World(scene.map);
    spawn(world, 'a', scene.spawn().tile);
    world.setSeat('a', seatPose(scene, SEATS[0].id)!);
    world.update(0.1);
    expect(world.get('a').state).toBe('sit');
    world.setSeat('a', undefined);
    world.update(0.1);
    expect(world.get('a').state).toBe('idle');
  });
});
