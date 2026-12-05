// Regras de customização: validação do catálogo, compatibilidade e
// resolução de camadas por direção. Lógica pura e testável.
import type {
  Catalog, Dir, EquippedItem, Facing, ItemDef, LayerId, Look, Piece, ResolvedLayer, Slot,
} from './types';
import legacyRaw from './catalog.json';
import productionRaw from '../../assets/avatar/catalog.json';

/** Catálogo de produção (P0.3): proposta D em PNG reais com paleta indexada. É o que o editor oferece. */
export const catalog = productionRaw as unknown as Catalog;
/** Propostas históricas A–D (P0.2/P0.2.1), procedurais com tint. Referência; fora do editor. */
export const legacyCatalog = legacyRaw as unknown as Catalog;

export const CATALOGS: Catalog[] = [catalog, legacyCatalog];

/** Catálogo que contém o corpo (os ids de corpo são únicos entre catálogos). */
export function catalogFor(body: string): Catalog {
  return CATALOGS.find((c) => c.bodies.some((b) => b.id === body)) ?? catalog;
}

const ID_RE = /^[a-z]+\.[a-z0-9-]+$/;
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const LAYERS: LayerId[] = ['back', 'hairBack', 'body', 'face', 'bottom', 'shoes', 'top', 'torso', 'faceAcc', 'hairFront', 'head'];
const SLOTS: Slot[] = ['hair', 'top', 'bottom', 'shoes', 'head', 'face', 'back', 'torso'];

/** Erros estruturais do catálogo (vazio = válido). */
export function validateCatalog(c: Catalog): string[] {
  const errs: string[] = [];
  const bodies = new Set(c.bodies.map((b) => b.id));
  for (const f of ['front', 'back'] as Facing[]) {
    const order = c.layerOrder[f];
    const missing = LAYERS.filter((l) => !order.includes(l));
    if (missing.length || order.length !== LAYERS.length) errs.push(`layerOrder.${f}: deve conter cada camada uma vez (faltam ${missing.join(',')})`);
  }
  for (const [name, colors] of Object.entries(c.palettes)) {
    for (const col of colors) if (!HEX_RE.test(col)) errs.push(`palette ${name}: cor inválida ${col}`);
  }
  const ids = new Set<string>();
  for (const it of c.items) {
    const where = `item ${it.id}`;
    if (!ID_RE.test(it.id)) errs.push(`${where}: id fora do padrão <slot>.<nome>`);
    if (ids.has(it.id)) errs.push(`${where}: id duplicado`);
    ids.add(it.id);
    if (!SLOTS.includes(it.slot)) errs.push(`${where}: slot desconhecido ${it.slot}`);
    if (!it.id.startsWith(`${it.slot}.`)) errs.push(`${where}: id deve começar pelo slot`);
    for (const b of it.bodies) if (!bodies.has(b)) errs.push(`${where}: corpo desconhecido ${b}`);
    const all = [...it.pieces, ...Object.values(it.variants ?? {}).flat()];
    for (const p of all) {
      if (!LAYERS.includes(p.layer)) errs.push(`${where}: camada desconhecida ${p.layer}`);
      for (const b of p.bodies ?? []) if (!it.bodies.includes(b)) errs.push(`${where}: peça ${pieceName(p)} restrita a corpo fora do item (${b})`);
      if ((p.channel === 'primary' || p.channel === 'secondary') && !it.colors?.[p.channel]) {
        errs.push(`${where}: canal ${p.channel} sem cor padrão`);
      }
    }
    for (const [ch, def] of Object.entries(it.colors ?? {})) {
      if (!HEX_RE.test(def.default)) errs.push(`${where}: cor padrão inválida (${ch})`);
      if (!c.palettes[def.palette]) errs.push(`${where}: paleta inexistente ${def.palette}`);
    }
    const names = all.map(pieceName);
    if (new Set(names).size !== names.length) errs.push(`${where}: nomes de peça repetidos`);
  }
  return errs;
}

export function pieceName(p: Piece): string {
  return p.name ?? p.layer;
}

/** Id da sheet de uma peça para um corpo. Também é o caminho relativo do PNG futuro. */
export function sheetId(body: string, item: ItemDef, p: Piece): string {
  return `${body}/${item.id}.${pieceName(p)}`;
}

export function item(id: string, c: Catalog = catalog): ItemDef {
  const it = c.items.find((i) => i.id === id);
  if (!it) throw new Error(`Item inexistente: ${id}`);
  return it;
}

function conflictsWith(a: ItemDef, b: ItemDef): boolean {
  const hit = (x: ItemDef, y: ItemDef) =>
    (x.conflicts ?? []).some((rule) => (rule.startsWith('tag:') ? (y.tags ?? []).includes(rule.slice(4)) : rule === y.id));
  return hit(a, b) || hit(b, a);
}

/** Motivo de incompatibilidade de `candidate` com o restante do look, ou null. */
export function incompatibility(look: Look, candidate: ItemDef, c: Catalog = catalogFor(look.body)): string | null {
  if (!candidate.bodies.includes(look.body)) return `${candidate.name} não tem arte para o corpo ${look.body}`;
  for (const [slot, eq] of Object.entries(look.items) as [Slot, EquippedItem][]) {
    if (slot === candidate.slot || !eq) continue;
    const other = item(eq.id, c);
    if (conflictsWith(candidate, other)) return `${candidate.name} conflita com ${other.name}`;
    // boné exige variante do cabelo; e vice-versa
    if (candidate.requiresHairVariant && other.slot === 'hair' && !other.variants?.[candidate.requiresHairVariant]) {
      return `${candidate.name} exige cabelo com variante "${candidate.requiresHairVariant}" (${other.name} não tem)`;
    }
    if (candidate.slot === 'hair' && other.requiresHairVariant && !candidate.variants?.[other.requiresHairVariant]) {
      return `${candidate.name} não tem variante "${other.requiresHairVariant}" exigida por ${other.name}`;
    }
  }
  return null;
}

/** Equipa um item (substitui o do mesmo slot). Não altera o look se for incompatível. */
export function equip(look: Look, id: string, c: Catalog = catalogFor(look.body)): { look: Look; error: string | null } {
  const it = item(id, c);
  const err = incompatibility(look, it, c);
  if (err) return { look, error: err };
  const colors: EquippedItem['colors'] = {};
  for (const [ch, def] of Object.entries(it.colors ?? {})) colors[ch as 'primary'] = def.default;
  return { look: { ...look, items: { ...look.items, [it.slot]: { id, colors } } }, error: null };
}

export function unequip(look: Look, slot: Slot): Look {
  const items = { ...look.items };
  delete items[slot];
  return { ...look, items };
}

/** Lista de problemas de um look (vazio = válido). */
export function validateLook(look: Look, c: Catalog = catalogFor(look.body)): string[] {
  const errs: string[] = [];
  const body = c.bodies.find((b) => b.id === look.body);
  if (!body) return [`corpo desconhecido ${look.body}`];
  if (!body.expressions.includes(look.expression)) errs.push(`expressão desconhecida ${look.expression}`);
  if (!HEX_RE.test(look.skin) || !HEX_RE.test(look.hairColor)) errs.push('cor de pele/cabelo inválida');
  for (const [slot, eq] of Object.entries(look.items) as [Slot, EquippedItem][]) {
    if (!eq) continue;
    const it = c.items.find((i) => i.id === eq.id);
    if (!it) { errs.push(`item inexistente ${eq.id}`); continue; }
    if (it.slot !== slot) errs.push(`${eq.id} no slot errado (${slot})`);
    const why = incompatibility({ ...look, items: { ...look.items, [slot]: undefined } }, it, c);
    if (why) errs.push(why);
  }
  return errs;
}

const DIR_INDEX: Record<Dir, number> = { SE: 0, SW: 1, NE: 2, NW: 3 };

export function facingOf(dir: Dir): Facing {
  return dir === 'SE' || dir === 'SW' ? 'front' : 'back';
}

/**
 * Converte o look em sprites ordenadas do fundo para a frente, para uma direção.
 * Peças simétricas usam 2 linhas (frente/costas) e espelham em SW/NW;
 * peças assimétricas usam 4 linhas e nunca espelham.
 */
export function resolveLayers(look: Look, dir: Dir, c: Catalog = catalogFor(look.body)): ResolvedLayer[] {
  const facing = facingOf(dir);
  const mirrored = dir === 'SW' || dir === 'NW';
  const symRow = facing === 'front' ? 0 : 1;
  const out: Array<ResolvedLayer & { order: number; seq: number }> = [];
  const order = c.layerOrder[facing];
  let seq = 0;
  const indexed = c.art?.colorMode === 'indexed';
  const push = (layer: LayerId, sheet: string, asym: boolean, tint: string | null, recolor?: ResolvedLayer['recolor']) => {
    out.push({
      layer, sheet,
      tint: indexed ? null : tint,
      ...(indexed && recolor && Object.keys(recolor).length ? { recolor } : {}),
      row: asym ? DIR_INDEX[dir] : symRow,
      mirror: asym ? false : mirrored,
      order: order.indexOf(layer),
      seq: seq++,
    });
  };

  push('body', `${look.body}/body`, false, look.skin, { skin: look.skin });
  if (facing === 'front') push('face', `${look.body}/expr.${look.expression}`, false, null);

  const head = look.items.head ? item(look.items.head.id, c) : null;
  for (const slot of Object.keys(look.items) as Slot[]) {
    const eq = look.items[slot];
    if (!eq) continue;
    const it = item(eq.id, c);
    let pieces = it.pieces;
    if (slot === 'hair' && head?.requiresHairVariant && it.variants?.[head.requiresHairVariant]) {
      pieces = it.variants[head.requiresHairVariant];
    }
    for (const p of pieces) {
      if (p.bodies && !p.bodies.includes(look.body)) continue;
      const tint =
        p.channel === 'skin' ? look.skin
          : p.channel === 'hair' ? look.hairColor
            : p.channel === 'none' ? null
              : eq.colors?.[p.channel] ?? it.colors?.[p.channel]?.default ?? null;
      push(p.layer, sheetId(look.body, it, p), it.asymmetric, tint, recolorOf(look, it, eq, p));
    }
  }
  // Ordem por camada; dentro da mesma camada, a ordem das peças no catálogo.
  out.sort((a, b) => a.order - b.order || a.seq - b.seq);
  return out.map(({ order: _o, seq: _s, ...r }) => r);
}

/** Todas as sheets que o catálogo exige para um corpo (para geração/exportação). */
export function requiredSheets(body: string, c: Catalog = catalogFor(body)): Array<{ sheet: string; item: ItemDef | null; piece: Piece | null; rows: number }> {
  const b = c.bodies.find((x) => x.id === body);
  if (!b) return [];
  const out: Array<{ sheet: string; item: ItemDef | null; piece: Piece | null; rows: number }> = [
    { sheet: `${body}/body`, item: null, piece: null, rows: 2 },
    ...b.expressions.map((e) => ({ sheet: `${body}/expr.${e}`, item: null, piece: null, rows: 2 })),
  ];
  for (const it of c.items) {
    if (!it.bodies.includes(body)) continue;
    for (const p of [...it.pieces, ...Object.values(it.variants ?? {}).flat()]) {
      if (p.bodies && !p.bodies.includes(body)) continue;
      out.push({ sheet: sheetId(body, it, p), item: it, piece: p, rows: it.asymmetric ? 4 : 2 });
    }
  }
  return out;
}

/** Paleta indexada: cor-base escolhida para cada canal usado pela peça. */
function recolorOf(look: Look, it: ItemDef, eq: EquippedItem, p: Piece): ResolvedLayer['recolor'] {
  const out: NonNullable<ResolvedLayer['recolor']> = {};
  for (const ch of p.channels ?? [p.channel]) {
    if (ch === 'none') continue;
    const v = ch === 'skin' ? look.skin : ch === 'hair' ? look.hairColor : eq.colors?.[ch] ?? it.colors?.[ch]?.default;
    if (v) out[ch] = v;
  }
  return out;
}

/** Peças do retrato 96×96, do fundo para a frente (sempre de frente, sem espelho). */
export function resolvePortraitLayers(look: Look, c: Catalog = catalogFor(look.body)): ResolvedLayer[] {
  if (!c.portrait) return [];
  const order = c.portrait.layerOrder;
  const indexed = c.art?.colorMode === 'indexed';
  const out: Array<ResolvedLayer & { order: number; seq: number }> = [];
  let seq = 0;
  const push = (layer: LayerId, sheet: string, tint: string | null, recolor?: ResolvedLayer['recolor']) => {
    if (!order.includes(layer)) return;
    out.push({ layer, sheet, row: 0, mirror: false, tint: indexed ? null : tint, ...(indexed && recolor && Object.keys(recolor).length ? { recolor } : {}), order: order.indexOf(layer), seq: seq++ });
  };
  push('body', `${look.body}/portrait/body`, look.skin, { skin: look.skin });
  push('face', `${look.body}/portrait/expr.${look.expression}`, null);
  const head = look.items.head ? item(look.items.head.id, c) : null;
  for (const slot of Object.keys(look.items) as Slot[]) {
    const eq = look.items[slot];
    if (!eq) continue;
    const it = item(eq.id, c);
    let pieces = it.portrait ?? [];
    if (slot === 'hair' && head?.requiresHairVariant && it.portraitVariants?.[head.requiresHairVariant]) {
      pieces = it.portraitVariants[head.requiresHairVariant];
    }
    for (const p of pieces) push(p.layer, `${look.body}/portrait/${it.id}.${pieceName(p)}`, null, recolorOf(look, it, eq, p));
  }
  out.sort((a, b) => a.order - b.order || a.seq - b.seq);
  return out.map(({ order: _o, seq: _s, ...r }) => r);
}

/** Retratos exigidos por um corpo (catálogos com retrato). */
export function requiredPortraits(body: string, c: Catalog = catalogFor(body)): Array<{ sheet: string; item: ItemDef | null; piece: Piece | null }> {
  const b = c.bodies.find((x) => x.id === body);
  if (!b || !c.portrait) return [];
  const out: Array<{ sheet: string; item: ItemDef | null; piece: Piece | null }> = [
    { sheet: `${body}/portrait/body`, item: null, piece: null },
    ...b.expressions.map((e) => ({ sheet: `${body}/portrait/expr.${e}`, item: null, piece: null })),
  ];
  for (const it of c.items) {
    if (!it.bodies.includes(body)) continue;
    for (const p of [...(it.portrait ?? []), ...Object.values(it.portraitVariants ?? {}).flat()]) {
      out.push({ sheet: `${body}/portrait/${it.id}.${pieceName(p)}`, item: it, piece: p });
    }
  }
  return out;
}
