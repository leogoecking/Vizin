import { describe, expect, it } from 'vitest';
import {
  legacyCatalog as catalog, equip, incompatibility, item, requiredSheets, resolveLayers, unequip, validateCatalog, validateLook,
} from '../src/avatar/outfit';
import type { Catalog, Look } from '../src/avatar/types';

const base: Look = {
  body: 'a', skin: '#A86B4A', hairColor: '#1E1612', expression: 'neutral',
  items: { hair: { id: 'hair.short' }, top: { id: 'top.hoodie' }, bottom: { id: 'bottom.jeans' }, shoes: { id: 'shoes.sneakers' } },
};

describe('catálogo', () => {
  it('é estruturalmente válido', () => {
    expect(validateCatalog(catalog)).toEqual([]);
  });

  it('detecta erros comuns', () => {
    const bad = structuredClone(catalog) as Catalog;
    bad.items.push({ ...bad.items[0], id: 'hair.short' }); // duplicado
    bad.items.push({ id: 'Top_X', slot: 'top', name: 'x', bodies: ['z'], asymmetric: false, pieces: [{ layer: 'top', channel: 'primary' }] });
    bad.layerOrder.front = bad.layerOrder.front.slice(1);
    const errs = validateCatalog(bad).join('\n');
    expect(errs).toMatch(/duplicado/);
    expect(errs).toMatch(/fora do padrão/);
    expect(errs).toMatch(/corpo desconhecido z/);
    expect(errs).toMatch(/canal primary sem cor padrão/);
    expect(errs).toMatch(/layerOrder.front/);
  });

  it('lista as sheets exigidas, com 4 linhas para itens assimétricos', () => {
    const s = requiredSheets('b');
    expect(s.find((x) => x.sheet === 'b/torso.crossbody.torso')?.rows).toBe(4);
    expect(s.find((x) => x.sheet === 'b/hair.short.under-hat')?.rows).toBe(2);
    expect(s.filter((x) => x.sheet.startsWith('b/expr.'))).toHaveLength(3);
  });
});

describe('compatibilidade', () => {
  it('equipar troca o item do mesmo slot e aplica cores padrão', () => {
    const { look, error } = equip(base, 'top.jacket');
    expect(error).toBeNull();
    expect(look.items.top).toEqual({ id: 'top.jacket', colors: { primary: '#203B46', secondary: '#F4E9D7' } });
    expect(base.items.top?.id).toBe('top.hoodie'); // imutável
  });

  it('boné exige cabelo com variante underHat', () => {
    expect(equip(base, 'head.cap').error).toBeNull();
    const side = equip(base, 'hair.sidepart').look;
    expect(equip(side, 'head.cap').error).toMatch(/variante "underHat"/);
    const capped = equip(base, 'head.cap').look;
    expect(equip(capped, 'hair.sidepart').error).toMatch(/não tem variante/);
    expect(equip(capped, 'hair.curly').error).toBeNull();
  });

  it('conflito por tag: mochila × bolsa transversal', () => {
    const withBag = equip(base, 'torso.crossbody').look;
    expect(equip(withBag, 'back.backpack').error).toMatch(/conflita/);
    expect(equip(unequip(withBag, 'torso'), 'back.backpack').error).toBeNull();
  });

  it('validateLook aponta itens no slot errado e expressões inexistentes', () => {
    const bad: Look = { ...base, expression: 'zangado', items: { ...base.items, top: { id: 'bottom.skirt' } } };
    const errs = validateLook(bad).join('\n');
    expect(errs).toMatch(/expressão/);
    expect(errs).toMatch(/slot errado/);
    expect(validateLook(base)).toEqual([]);
  });

  it('item sem arte para o corpo é recusado', () => {
    const c = structuredClone(catalog) as Catalog;
    c.items.find((i) => i.id === 'face.glasses')!.bodies = ['a'];
    expect(incompatibility({ ...base, body: 'c' }, item('face.glasses', c), c)).toMatch(/não tem arte/);
  });
});

describe('resolução de camadas', () => {
  const full = [ 'head.cap', 'face.glasses', 'back.backpack' ].reduce((l, id) => equip(l, id).look, base);

  it('frente: mochila atrás do corpo, alças e boné na frente', () => {
    const layers = resolveLayers(full, 'SE').map((l) => l.sheet);
    expect(layers.indexOf('a/back.backpack.pack')).toBeLessThan(layers.indexOf('a/body'));
    expect(layers.indexOf('a/back.backpack.straps')).toBeGreaterThan(layers.indexOf('a/top.hoodie.top'));
    expect(layers.at(-1)).toMatch(/head.cap/);
    expect(layers).toContain('a/expr.neutral');
    expect(layers).toContain('a/hair.short.under-hat'); // variante sob o boné
  });

  it('costas: mochila na frente de tudo, sem rosto', () => {
    const layers = resolveLayers(full, 'NE').map((l) => l.sheet);
    expect(layers.at(-2)).toBe('a/back.backpack.pack');
    expect(layers).not.toContain('a/expr.neutral');
    expect(layers.indexOf('a/back.backpack.pack')).toBeGreaterThan(layers.indexOf('a/hair.short.under-hat'));
  });

  it('simétrico espelha em SW/NW; assimétrico usa linha própria e não espelha', () => {
    const l = equip(equip(base, 'hair.sidepart').look, 'torso.crossbody').look;
    for (const [dir, row] of [['SE', 0], ['SW', 1], ['NE', 2], ['NW', 3]] as const) {
      const r = resolveLayers(l, dir);
      const bag = r.find((x) => x.sheet === 'a/torso.crossbody.torso')!;
      expect(bag.row).toBe(row);
      expect(bag.mirror).toBe(false);
      const top = r.find((x) => x.layer === 'top')!;
      expect(top.mirror).toBe(dir === 'SW' || dir === 'NW');
      expect(top.row).toBe(dir === 'SE' || dir === 'SW' ? 0 : 1);
    }
  });

  it('aplica tints por canal; peças pré-coloridas ficam sem tint', () => {
    const r = resolveLayers(equip(base, 'top.jacket').look, 'SE');
    const by = (s: string) => r.find((x) => x.sheet === s)!.tint;
    expect(by('a/body')).toBe('#A86B4A');
    expect(by('a/hair.short.hairFront')).toBe('#1E1612');
    expect(by('a/top.jacket.inner')).toBe('#F4E9D7');
    expect(by('a/top.jacket.shell')).toBe('#203B46');
    expect(by('a/bottom.jeans.bottom')).toBeNull();
    const order = r.map((x) => x.sheet);
    expect(order.indexOf('a/top.jacket.inner')).toBeLessThan(order.indexOf('a/top.jacket.shell'));
  });
});

describe('peças restritas a corpos (P0.2.1)', () => {
  it('o brilho de cabelo só existe para a proposta D, sem mudar as camadas de A/B/C', () => {
    const sheetsOf = (body: string) => requiredSheets(body).map((r) => r.sheet);
    expect(sheetsOf('d')).toContain('d/hair.short.shine');
    expect(sheetsOf('d')).toContain('d/hair.curly.under-hat-shine');
    for (const b of ['a', 'b', 'c']) expect(sheetsOf(b).some((s) => s.includes('shine')), b).toBe(false);
    const layers = (body: string) => resolveLayers({ ...base, body }, 'SE').map((l) => l.sheet);
    expect(layers('a').some((s) => s.includes('shine'))).toBe(false);
    const d = resolveLayers({ ...base, body: 'd' }, 'SE');
    const hair = d.findIndex((l) => l.sheet === 'd/hair.short.hairFront');
    const shine = d.findIndex((l) => l.sheet === 'd/hair.short.shine');
    expect(shine).toBe(hair + 1); // logo acima do cabelo
    expect(d[shine].tint).toBeNull(); // sem tint: clareia qualquer cor de cabelo
  });

  it('com chapéu, usa o brilho da variante sob o chapéu', () => {
    const r = equip({ ...base, body: 'd' }, 'head.cap');
    expect(r.error).toBeNull();
    const sheets = resolveLayers(r.look, 'SE').map((l) => l.sheet);
    expect(sheets).toContain('d/hair.short.under-hat-shine');
    expect(sheets).not.toContain('d/hair.short.shine');
  });

  it('valida a restrição da peça contra os corpos do item', () => {
    const bad = structuredClone(catalog) as Catalog;
    bad.items[0].pieces.push({ layer: 'hairFront', channel: 'none', name: 'x', bodies: ['z'] });
    expect(validateCatalog(bad).join('\n')).toMatch(/restrita a corpo fora do item/);
  });
});
