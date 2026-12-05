// Decoração: plantas, luminária, tapete, capacho e itens de parede (neon, cardápio,
// lambe-lambes, prateleira). Itens de parede são desenhados no plano da parede:
// N (y = 0, olhando para SW) ou W (x = 0, olhando para SE).
import { C, Iso, R, dither, glow, hash, mixColor, text3, text5, type Sprite } from './kit';
import { chita } from './seating';

// ---------------------------------------------------------------- plantas

function pot(iso: Iso, ht: number, r = 0.24) {
  iso.cylinder(0.5, 0.5, r, 0, ht, R.terracotta, { top: 0x3b2a22 });
  iso.cylinder(0.5, 0.5, r + 0.02, ht - 2, 2, R.terracotta, { top: null });
}

/** Costela-de-adão: folhas grandes recortadas, desenhadas à mão. */
export function monstera(): Sprite {
  const iso = new Iso(1, 1, 56);
  iso.contactShadow(0.2, 0.2, 0.6, 0.6, 0, 60);
  pot(iso, 12);
  const [cx, cy] = iso.P(0.5, 0.5, 12);
  const L = { l: R.leaf[0], m: R.leaf[1], d: R.leaf[2], k: R.leaf[3], s: 0x6b8a3a };
  // caules
  for (const [dx, h] of [[-6, 22], [0, 30], [5, 18], [2, 38], [-3, 14]]) iso.line([cx, cy - 1], [cx + dx, cy - h], L.s);
  const leaf = [
    '...mmmm....',
    '..mllmmm...',
    '.mlm.mmdm..',
    'mlmmm.mmdd.',
    'mlm.mmm.mdd',
    'mmmmm.mmmdk',
    '.mmm.mmdmk.',
    '..mdmm.dkk.',
    '...ddkkkk..',
  ];
  const flip = (rows: string[]) => rows.map((r) => [...r].reverse().join(''));
  iso.stamp(cx - 14, cy - 28, leaf, L);
  iso.stamp(cx + 2, cy - 22, flip(leaf), L);
  iso.stamp(cx - 6, cy - 44, leaf, L);
  iso.stamp(cx - 2, cy - 36, flip(leaf), L);
  iso.stamp(cx - 12, cy - 17, flip(leaf.slice(2)), L);
  return iso.done();
}

/** Espada-de-são-jorge em vaso alto de cimento. */
export function snakePlant(): Sprite {
  const iso = new Iso(1, 1, 52);
  iso.contactShadow(0.25, 0.25, 0.5, 0.5, 0, 60);
  iso.cylinder(0.5, 0.5, 0.2, 0, 18, R.concrete, { top: 0x3b2a22 });
  const [cx, cy] = iso.P(0.5, 0.5, 18);
  const blades = [[-5, 26, -2], [-2, 34, -1], [1, 38, 0], [4, 30, 1], [6, 22, 2], [-7, 18, -2], [2, 24, 1]];
  for (const [dx, h, lean] of blades) {
    for (let i = 0; i < h; i++) {
      const t = i / h;
      const w = t < 0.8 ? 2 : t < 0.95 ? 1 : 0;
      const x = cx + dx + Math.round(lean * t * 2);
      for (let k = -w; k <= w; k++) {
        const edge = Math.abs(k) === w && w > 0;
        const band = (i + Math.abs(dx)) % 5 < 2;
        iso.px(x + k * 0.6, cy - 1 - i, edge ? 0xd9d36a : band ? R.leaf[3] : R.leaf[2]);
      }
    }
  }
  return iso.done();
}

/** Floreira comprida (1×2) com capim e flores: separa o terraço sem fechar. */
export function planter(): Sprite {
  const iso = new Iso(1, 2, 34);
  iso.contactShadow(0.1, 0, 0.8, 2);
  iso.box(0.15, 0.04, 0.7, 1.92, 0, 14, R.woodDark, { paint: (u, _v, f) => (f !== 'top' && u % 6 === 0 ? R.woodDark[4] : null) });
  iso.topFace(0.2, 0.08, 0.6, 1.84, 14, () => 0x3b2a22);
  for (let i = 0; i < 70; i++) {
    const gy = 0.12 + hash(i * 3) * 1.76, gx = 0.25 + hash(i * 7) * 0.5;
    const [x, y] = iso.P(gx, gy, 14);
    const h = 6 + Math.floor(hash(i * 11) * 12);
    for (let k = 0; k < h; k++) iso.px(x + Math.round(Math.sin(k * 0.4 + i) * 1.2), y - k, k > h - 3 ? R.leaf[0] : k > h / 2 ? R.leaf[1] : R.leaf[2]);
    if (i % 6 === 0) iso.stamp(x - 1, y - h - 2, ['.f.', 'fYf', '.f.'], { f: i % 12 ? C.coral : 0xf2c14e, Y: C.amberHot });
  }
  return iso.done();
}

// ---------------------------------------------------------------- luz

/** Luminária de chão em arco (cúpula âmbar acesa). */
export function floorLamp(): Sprite {
  const iso = new Iso(1, 1, 66);
  iso.contactShadow(0.25, 0.25, 0.5, 0.5, 0, 55);
  iso.cylinder(0.5, 0.5, 0.18, 0, 3, R.concrete);
  const [bx, by] = iso.P(0.5, 0.5, 3);
  // haste curva
  for (let i = 0; i <= 50; i++) {
    const t = i / 50;
    const x = bx + Math.sin(t * Math.PI * 0.6) * 10;
    const y = by - t * 52;
    iso.px(x, y, R.steel[2]);
  }
  const [hx, hy] = [bx + 9, by - 52];
  const shade = ['...kkkkk...', '..kyyyyyk..', '.kyyyyyyyk.', 'kyyyyyyyyyk', 'kYYYYYYYYYk', 'kYYYYYYYYYk'];
  iso.stamp(hx - 5, hy - 1, shade, { k: R.graphite[3], y: R.mustard[1], Y: R.mustard[2] });
  const e = iso.blank();
  iso.stamp(hx - 4, hy + 5, ['YwwwwwwwY', '.YYYYYYY.'], { Y: C.amber, w: C.amberHot }, e);
  glow(e, C.amber, 70);
  return iso.done({ emissive: [e] });
}

// ---------------------------------------------------------------- chão

/** Tapete de chita 3×2 (sem profundidade, não bloqueia). */
export function rugChita(): Sprite {
  const iso = new Iso(3, 2, 0);
  iso.topFace(0, 0, 3, 2, 0, (u, v) => {
    if (u < 2 || v < 2 || u > 93 || v > 61) return u % 2 ? R.cream[1] : R.cream[2]; // franja
    if (u < 5 || v < 5 || u > 90 || v > 58) return C.red;
    return chita(u, v);
  });
  return iso.done({}, false);
}

/** Capacho "COLAÍ" 1×1 na porta. */
export function doormat(): Sprite {
  const iso = new Iso(1, 1, 0);
  const lit = new Set<string>();
  text3('COLAÍ', (x, y) => lit.add(`${x},${y}`));
  iso.topFace(0.1, 0.1, 0.8, 0.8, 0, (u, v) => {
    if (u === 0 || v === 0 || u === 24 || v === 24) return 0x3a2a22;
    // texto ao longo de v (lido de baixo-esquerda para cima-direita na tela)
    const tx = v - 3, ty = 14 - u;
    if (lit.has(`${tx},${ty}`)) return R.mustard[1];
    return dither(u, v, 0.4) ? 0x6b4e33 : 0x5a3f2a;
  });
  return iso.done({}, false);
}

// ---------------------------------------------------------------- parede

/** Letreiro neon "A RESENHA" (parede N, olhando para SW): 3 tiles, pisca de vez em quando. */
export function neonSign(): Sprite {
  const L = 3;
  const iso = new Iso(L, 0, 100);
  // placa de fundo escura com parafusos (base)
  iso.onFaceY(0, 0.25, L - 0.25, 62, 92, (u, v) => (u === 0 || v === 0 || u === 79 || v === 29 ? R.graphite[2] : (u === 2 || u === 77) && (v === 2 || v === 27) ? R.steel[1] : 0x141922));
  const word = new Set<string>();
  const w = text5('A RESENHA', (x, y) => word.add(`${x},${y}`));
  const ox = Math.floor((80 - w) / 2);
  const frames = [0, 1, 2, 3].map((f) => {
    const e = iso.blank();
    iso.onFaceY(0, 0.25, L - 0.25, 62, 92, (u, v) => {
      const y = 28 - v - 9; // texto de cima para baixo
      if (word.has(`${u - ox},${y}`)) {
        if (f === 3 && u - ox > 34 && u - ox < 46) return 0x6a2a3a; // a letra falhando (neon velho)
        return y === 0 || u % 7 === 0 ? C.neonPinkHot : C.neonPink;
      }
      // sublinhado ciano em "onda" com o símbolo da Vizin (casinha) na ponta
      if (v === 5 && u > ox && u < ox + w) return (u + f) % 9 === 0 ? C.cyanHot : C.cyan;
      return null;
    }, e);
    glow(e, f === 3 ? 0x8a3550 : C.neonPink, 55);
    return e;
  });
  return iso.done({ emissive: frames }, false);
}

/** Lousa de cardápio (parede W, olhando para SE): 2 tiles, giz. */
export function menuBoard(): Sprite {
  const L = 2;
  const iso = new Iso(0, L, 96);
  const lines = ['CARDÁPIO', 'CAFÉ COADO', 'PÃO DE QUEIJO', 'BOLO DE FUBÁ', 'SUCO DE CAJU'];
  const lit = new Map<string, number>();
  lines.forEach((s, i) => text3(s, (x, y) => lit.set(`${x + (i ? 2 : 10)},${y + 3 + i * 8}`, i ? R.cream[1] : R.mustard[0])));
  iso.onFaceX(0, 0.12, L - 0.12, 44, 92, (u0, v) => {
    const u = 57 - u0; // face +x: u corre para a esquerda na tela
    if (u < 2 || v < 2 || u > 55 || v > 45) return R.woodWarm[u < 1 || v < 1 ? 3 : 2];
    const c = lit.get(`${u - 2},${45 - v}`);
    if (c !== undefined) return c;
    if ((45 - v) === 9 && u > 10 && u < 46) return 0x5a7a6a; // sublinhado
    return dither(u, v, 0.08) ? 0x34473f : 0x2b3b35;
  });
  // xícara desenhada a giz no canto
  return iso.done();
}

/** Lambe-lambes colados no tijolinho (parede N): 1 tile. Cartazes originais. */
export function posters(): Sprite {
  const iso = new Iso(1, 0, 90);
  const P = [
    { u0: 2, u1: 14, v0: 52, v1: 72, bg: C.coral, fg: 0x1d1a22, t: 'MPB' },
    { u0: 15, u1: 29, v0: 58, v1: 80, bg: 0xf2c14e, fg: 0x203b46, t: 'RAP' },
    { u0: 5, u1: 19, v0: 30, v1: 50, bg: R.teal[1], fg: R.cream[0], t: 'SOM' },
    { u0: 20, u1: 30, v0: 34, v1: 55, bg: R.cream[1], fg: C.red, t: 'VZN' },
  ];
  iso.onFaceY(0, 0, 1, 28, 82, (u, v) => {
    for (const p of [...P].reverse()) {
      if (u < p.u0 || u > p.u1 || v + 28 < p.v0 || v + 28 > p.v1) continue;
      const lu = u - p.u0, lv = p.v1 - (v + 28);
      let on = false;
      // título vertical curto: só primeira letra grande + barras de texto
      text3(p.t, (x, y) => { if (lu - 1 === x && lv - 2 === y) on = true; });
      if (on) return p.fg;
      if (lv > 9 && lv % 3 === 0 && lu > 1 && lu < (p.u1 - p.u0) - 1 - (lv % 2)) return mixColor(p.fg, p.bg, 0.4);
      if ((lu + lv) % 13 === 0) return mixColor(p.bg, 0xffffff, 0.25); // papel amassado
      return p.bg;
    }
    return null;
  });
  return iso.done();
}

/** Prateleira com samambaia e vinil (parede W, olhando para SE): 1 tile. */
export function wallShelf(): Sprite {
  const iso = new Iso(0, 1, 92);
  iso.onFaceX(0, 0.05, 0.95, 62, 65, (_u, v) => (v === 2 ? R.woodWarm[1] : R.woodWarm[3]));
  // disco de vinil emoldurado
  iso.onFaceX(0, 0.2, 0.75, 70, 88, (u, v) => {
    const d = (u - 8.5) ** 2 + (v - 8.5) ** 2;
    if (u < 1 || v < 1 || u > 16 || v > 16) return R.cream[2];
    if (d < 4) return C.coral;
    if (d < 64) return (Math.round(Math.sqrt(d)) % 2) ? 0x15151a : 0x22222a;
    return R.cream[0];
  });
  // samambaia pendente sobre a prateleira
  const [sx, sy] = iso.P(0, 0.5, 65);
  iso.stamp(sx - 4, sy - 5, ['.tttt.', 'tTTTTt'], { t: R.terracotta[1], T: R.terracotta[3] });
  for (let i = 0; i < 9; i++) {
    const dir = i - 4;
    for (let k = 0; k < 10 + Math.abs(dir); k++) iso.px(sx - 1 + dir * 0.9 + Math.sin(k * 0.5) * 0.6, sy - 5 + k * (0.6 + Math.abs(dir) * 0.1), k % 2 ? R.leaf[1] : R.leaf[2]);
  }
  return iso.done();
}
