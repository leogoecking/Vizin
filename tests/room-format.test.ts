// Formato declarativo de salas (vizin.room/0.1) e catálogo de mobiliário (vizin.furniture/0.1).
import { describe, expect, it } from 'vitest';
import { buildRoom, MIRROR, resolveRotation, validateCatalog, validateRoom } from '../src/world/room';
import type { RoomDef } from '../src/world/types';
import { catalog, clone, ROOM_IDS, roomDef } from './world-helpers';

const C = catalog();
const base = roomDef('a-resenha');
const errsOf = (mut: (r: RoomDef) => void) => {
  const r = clone(base);
  mut(r);
  return validateRoom(r, C);
};

describe('catálogo de mobiliário', () => {
  it('é válido e cobre as categorias do MVP', () => {
    expect(validateCatalog(C)).toEqual([]);
    const cats = new Set(C.furniture.map((f) => f.category));
    for (const c of ['seating', 'table', 'cafe', 'work', 'entertainment', 'plant', 'lighting', 'floor', 'wall']) expect(cats, c).toContain(c);
    expect(C.furniture.length).toBeGreaterThanOrEqual(20);
  });

  it('espelhamento troca os eixos de footprint, assentos e acessos', () => {
    const sofa = C.furniture.find((f) => f.id === 'sofa')!;
    const se = resolveRotation(sofa, 'SE')!, sw = resolveRotation(sofa, 'SW')!;
    expect(sw.mirror).toBe(true);
    expect(sw.sprite).toBe(se.sprite);
    expect(sw.footprint).toEqual([se.footprint[1], se.footprint[0]]);
    expect(sw.seats!.map((s) => s.at)).toEqual(se.seats!.map((s) => [s.at[1], s.at[0]]));
    expect(sw.seats!.map((s) => s.facing)).toEqual(se.seats!.map((s) => MIRROR[s.facing]));
  });

  it('detecta erros de catálogo', () => {
    const bad = clone(C);
    bad.furniture.push(clone(bad.furniture[0]));
    bad.furniture[1].rotations.SW = { mirrorOf: 'NE', footprint: [1, 1] };
    const tv = bad.furniture.find((f) => f.id === 'telao')!;
    tv.blocking = true;
    const e = validateCatalog(bad).join('\n');
    expect(e).toMatch(/id duplicado/);
    expect(e).toMatch(/espelho deve vir de SE/);
    expect(e).toMatch(/item de parede não bloqueia/);
  });
});

describe('salas', () => {
  it.each(ROOM_IDS)('%s é válida e resolve', (id) => {
    const r = roomDef(id);
    expect(validateRoom(r, C)).toEqual([]);
    const s = buildRoom(r, C);
    expect(s.map.width).toBe(r.size.w);
    expect(s.floor.every(Boolean)).toBe(true);
    expect(s.wallPanels).toHaveLength(r.size.w + r.size.h);
  });

  it('A Resenha tem as áreas pedidas, assentos, interações, luzes e conexão futura', () => {
    const s = buildRoom(base, C);
    expect(base.zones.map((z) => z.id)).toEqual(expect.arrayContaining(['entrada', 'lounge', 'cafe', 'trabalho', 'jogos', 'terraco']));
    expect(s.seats.length).toBeGreaterThanOrEqual(15);
    expect(new Set(s.interactions.map((i) => i.kind))).toEqual(new Set(['order', 'work', 'play', 'watch', 'rest', 'read']));
    expect(s.lights.length).toBeGreaterThanOrEqual(15);
    expect(base.connections[0]).toMatchObject({ to: null });
    // escala de MVP: nem grande nem vazia
    const area = base.size.w * base.size.h;
    const walkable = Array.from({ length: area }, (_, i) => s.map.isWalkable(i % base.size.w, Math.floor(i / base.size.w))).filter(Boolean).length;
    expect(area).toBeLessThanOrEqual(200);
    expect(walkable / area).toBeGreaterThan(0.55); // circulação folgada
    expect(walkable / area).toBeLessThan(0.8); // não é um salão vazio
  });

  it('zoneAt e spawn', () => {
    const s = buildRoom(base, C);
    expect(s.zoneAt(1.5, 8.5)?.id).toBe('entrada');
    expect(s.zoneAt(11.2, 1.7)?.id).toBe('terraco');
    expect(s.spawn()).toEqual({ tile: [1, 8], facing: 'SE' });
    expect(s.spawn('terraco').tile).toEqual([10, 3]);
  });

  it('itens de parede ficam fora do mapa de colisão e da ordenação', () => {
    const s = buildRoom(base, C);
    expect(s.map.objects.some((o) => o.id === 'telao' || o.id === 'neon')).toBe(false);
    expect(s.furniture.find((f) => f.id === 'telao')).toMatchObject({ wall: 'W', x: 0, y: 1, w: 0, h: 3 });
  });

  describe('detecta salas inválidas', () => {
    const cases: Array<[string, (r: RoomDef) => void, RegExp]> = [
      ['esquema', (r) => { r.schema = 'vizin.room/9'; }, /esquema/],
      ['item inexistente', (r) => { r.furniture[5].item = 'sofa.dourado'; }, /não existe no catálogo/],
      ['orientação inexistente', (r) => { r.furniture.find((f) => f.item === 'counter.cafe')!.facing = 'NE'; }, /não tem orientação NE/],
      ['móveis sobrepostos', (r) => { r.furniture.push({ id: 'extra', item: 'armchair', at: [1, 4], facing: 'SE' }); }, /sobrepõe balcao/],
      ['fora da sala', (r) => { r.furniture.push({ id: 'longe', item: 'armchair', at: [14, 3], facing: 'SE' }); }, /fora da sala/],
      ['id duplicado', (r) => { r.furniture.push({ ...r.furniture[6] }); }, /id duplicado/],
      ['tile sem piso', (r) => { r.floors = r.floors.slice(1); }, /sem material/],
      ['parede com buraco', (r) => { r.walls = r.walls.filter((w) => w.panel !== 'door'); }, /tiles sem painel: 8/],
      ['parede dupla', (r) => { r.walls.push({ side: 'N', from: 0, length: 1, panel: 'brick' }); }, /dois painéis/],
      ['sem spawn padrão', (r) => { r.spawns.forEach((s) => { s.default = false; }); }, /default/],
      ['spawn bloqueado', (r) => { r.spawns[0].tile = [1, 5]; }, /bloqueado/],
      ['área isolada', (r) => {
        r.furniture.push({ id: 'p1', item: 'plant.snake', at: [12, 9], facing: 'SE' }, { id: 'p2', item: 'plant.snake', at: [13, 9], facing: 'SE' }, { id: 'p3', item: 'plant.snake', at: [11, 10], facing: 'SE' });
      }, /inalcançáveis.*13,10/],
      ['acesso de assento bloqueado', (r) => { r.furniture.push({ id: 'bloqueio', item: 'plant.snake', at: [6, 8], facing: 'SE' }); }, /acesso do assento 6,8/],
      ['interação inalcançável', (r) => { r.furniture.push({ id: 'bloq', item: 'plant.snake', at: [2, 5], facing: 'SE' }); }, /Pedir um café/],
      ['item de parede sobre janela', (r) => { r.furniture.push({ id: 'neon2', item: 'neon.resenha', at: [5, 0], facing: 'SW', wall: 'N' }); }, /sobre o painel window/],
      ['item de parede na parede errada', (r) => { r.furniture.push({ id: 'tv2', item: 'telao', at: [0, 0], facing: 'SE', wall: 'N' }); }, /não cabe na parede N/],
      ['luz inválida', (r) => { r.lights[0].color = 'amarelo'; }, /cor de luz/],
      ['conexão bloqueada', (r) => { r.connections[0].tile = [1, 5]; }, /conexão rua/],
      ['zona fora da sala', (r) => { r.zones[0].rects = [[12, 9, 5, 5]]; }, /fora da sala/],
    ];
    it.each(cases)('%s', (_n, mut, re) => {
      expect(errsOf(mut).join('\n')).toMatch(re);
    });
  });

  it('buildRoom lança com a lista de problemas', () => {
    const r = clone(base);
    r.furniture[0].item = 'x';
    expect(() => buildRoom(r, C)).toThrow(/Sala a-resenha inválida/);
  });
});
