// Assentos: sofá, poltrona, puff de chita, banqueta, banco do terraço e rede.
// Orientação = para onde a frente aponta. Desenhamos SE (frente para +x) e NE
// (frente para -y, costas para o observador); SW/NW saem por espelhamento.
import { C, Iso, R, dither, hash, mixColor, type Ramp, type Sprite } from './kit';

const fabric = (r: Ramp, k = 0.25) => (u: number, v: number, face: string): number | null => {
  const base = face === 'top' ? r[1] : face === 'left' ? r[2] : r[3];
  return dither(u, v + (face === 'top' ? 1 : 0), k) && (u + v) % 3 === 0 ? mixColor(base, r[4], 0.25) : null;
};

/** Padrão de chita (flores grandes sobre fundo azul), em texels. */
export function chita(u: number, v: number): number {
  const cu = ((u % 12) + 12) % 12, cv = ((v % 12) + 12) % 12;
  const flower = Math.floor(u / 12) + Math.floor(v / 12);
  const dx = cu - 6, dy = cv - 6;
  const d = dx * dx + dy * dy;
  const petal = flower % 2 ? C.red : 0xf2c14e;
  if (d <= 1) return 0xf2c14e;
  if (d <= 8) return (dx + dy) % 2 === 0 ? petal : mixColor(petal, 0xffffff, 0.25);
  if (d <= 12 && (cu + cv) % 2 === 0) return 0x3e8a4e; // folhas
  return (u + v) % 7 === 0 ? 0x2a5aa8 : 0x2f66b8;
}

// ---------------------------------------------------------------- sofá 2 lugares

export function sofa(facing: 'SE' | 'NE'): Sprite {
  const r = R.coral;
  const legs = R.woodDark;
  if (facing === 'SE') {
    const iso = new Iso(1, 2, 34);
    iso.contactShadow(0, 0, 1, 2);
    for (const [x, y] of [[0.08, 0.08], [0.82, 0.08], [0.08, 1.82], [0.82, 1.82]]) iso.box(x, y, 0.1, 0.1, 0, 4, legs, { edges: false });
    iso.box(0.06, 0.06, 0.88, 1.88, 4, 8, r, { paint: fabric(r) });
    iso.box(0.06, 0.08, 0.3, 1.84, 12, 17, r, { paint: fabric(r) }); // encosto
    iso.box(0.08, 0.12, 0.24, 0.85, 29, 3, R.coral, { paint: () => r[1] }); // almofadas do encosto (topo arredondado)
    iso.box(0.08, 1.03, 0.24, 0.85, 29, 3, R.coral, { paint: () => r[1] });
    iso.box(0.06, 0.06, 0.88, 0.22, 12, 10, r, { paint: fabric(r) }); // braço do fundo
    for (const y0 of [0.3, 1.0]) iso.box(0.36, y0, 0.56, 0.68, 12, 5, r, { paint: (u, v, f) => (f === 'top' && (u === 0 || v === 0) ? r[0] : fabric(r)(u, v, f)) });
    // almofada de chita encostada
    iso.box(0.36, 1.2, 0.12, 0.5, 17, 9, R.denim, { paint: (u, v) => chita(u * 2, v * 2 + u) });
    iso.front(() => iso.box(0.06, 1.72, 0.88, 0.22, 12, 10, r, { paint: fabric(r) })); // braço da frente: cobre quem senta
    return iso.done();
  }
  // NE: costas para o observador; encosto no lado +y
  const iso = new Iso(2, 1, 34);
  iso.contactShadow(0, 0, 2, 1);
  for (const [x, y] of [[0.08, 0.08], [1.82, 0.08], [0.08, 0.82], [1.82, 0.82]]) iso.box(x, y, 0.1, 0.1, 0, 4, legs, { edges: false });
  // P1.5b: de costas, as pernas pendem do lado de lá: base e os dois braços também as cobrem
  iso.front(() => iso.box(0.06, 0.06, 1.88, 0.88, 4, 8, r, { paint: fabric(r) }));
  for (const x0 of [0.3, 1.0]) iso.box(x0, 0.08, 0.68, 0.56, 12, 5, r, { paint: (u, v, f) => (f === 'top' && (u === 0 || v === 0) ? r[0] : fabric(r)(u, v, f)) });
  iso.front(() => iso.box(0.06, 0.06, 0.22, 0.88, 12, 10, r, { paint: fabric(r) }));
  // frente para quem senta de costas: o braço da direita e o encosto visto por trás
  iso.front(() => {
    iso.box(1.72, 0.06, 0.22, 0.88, 12, 10, r, { paint: fabric(r) });
    iso.box(0.08, 0.64, 1.84, 0.3, 12, 17, r, { paint: fabric(r) }); // encosto (visto por trás)
    iso.box(0.12, 0.66, 0.85, 0.24, 29, 3, r, { paint: () => r[1] });
    iso.box(1.03, 0.66, 0.85, 0.24, 29, 3, r, { paint: () => r[1] });
    // costura das costas
    iso.onFaceY(0.94, 0.1, 1.9, 14, 28, (u, v) => (u === 28 || (v === 6 && u % 4 === 0) ? r[3] : null));
  });
  return iso.done();
}

// ---------------------------------------------------------------- poltrona anos 70 (mostarda)

export function armchair(facing: 'SE' | 'NE'): Sprite {
  const r = R.mustard;
  const iso = new Iso(1, 1, 36);
  iso.contactShadow(0, 0, 1, 1);
  const legs = R.woodDark;
  for (const [x, y] of [[0.14, 0.14], [0.76, 0.14], [0.14, 0.76], [0.76, 0.76]]) iso.box(x, y, 0.09, 0.09, 0, 6, legs, { edges: false });
  if (facing === 'SE') {
    iso.box(0.1, 0.1, 0.8, 0.8, 6, 7, r, { paint: fabric(r, 0.2) });
    iso.box(0.1, 0.12, 0.26, 0.76, 13, 20, r, { paint: fabric(r, 0.2) }); // encosto alto
    iso.box(0.12, 0.16, 0.2, 0.68, 33, 2, r, { paint: () => r[0] });
    iso.box(0.1, 0.1, 0.8, 0.16, 13, 8, r);
    iso.box(0.38, 0.27, 0.5, 0.48, 13, 4, r, { paint: (u, v, f) => (f === 'top' && (u === 0 || v === 0) ? r[0] : null) });
    iso.front(() => iso.box(0.1, 0.74, 0.8, 0.16, 13, 8, r)); // braço da frente
    // botões do capitonê no encosto (face +x)
    iso.onFaceX(0.36, 0.2, 0.8, 18, 32, (u, v) => ((u % 6 === 3 && v % 6 === 2) ? r[4] : null));
  } else {
    // P1.5b: de costas, as pernas pendem do lado de lá: base e os dois braços também as cobrem
    iso.front(() => {
      iso.box(0.1, 0.1, 0.8, 0.8, 6, 7, r, { paint: fabric(r, 0.2) });
      iso.box(0.1, 0.1, 0.16, 0.8, 13, 8, r);
    });
    iso.box(0.27, 0.12, 0.48, 0.5, 13, 4, r, { paint: (u, v, f) => (f === 'top' && (u === 0 || v === 0) ? r[0] : null) });
    iso.front(() => {
      iso.box(0.74, 0.1, 0.16, 0.8, 13, 8, r); // braço da direita
      iso.box(0.12, 0.64, 0.76, 0.26, 13, 20, r, { paint: fabric(r, 0.2) }); // encosto alto, visto por trás
      iso.box(0.16, 0.66, 0.68, 0.2, 33, 2, r, { paint: () => r[0] });
    });
  }
  return iso.done();
}

// ---------------------------------------------------------------- puff de chita (redondo)

export function beanbag(): Sprite {
  const iso = new Iso(1, 1, 24);
  iso.contactShadow(0.05, 0.05, 0.9, 0.9);
  const [cx, cy] = iso.P(0.5, 0.5, 0);
  // corpo: elipses empilhadas, padrão de chita amostrado pela posição
  for (let k = 0; k < 14; k++) {
    const rx = 20 - Math.abs(k - 5) * 0.9 - (k > 9 ? (k - 9) * 1.6 : 0);
    const ry = rx / 2;
    for (let y = Math.floor(cy - k - ry); y <= cy - k + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - (cy - k)) / ry;
      if (dx * dx + dy * dy > 1) continue;
      let col = chita(x, y * 2);
      if (k < 13) col = mixColor(col, 0x101830, 0.42 - k * 0.03); // camadas de baixo mais escuras: volume
      if (dx > 0.35) col = mixColor(col, 0x1a2240, 0.35 + dx * 0.2); // sombra à direita
      else if (dx < -0.5 && k > 4) col = mixColor(col, 0xffffff, 0.12);
      // P1.5b: a borda da frente (metade de baixo das camadas até a altura do afundado) cobre o quadril
      if (k <= 10 && dy > 0.2) iso.front(() => iso.px(x, y, col));
      else iso.px(x, y, col);
    }
  }
  // afundado do assento
  iso.ellipse(cx + 1, cy - 12, 8, 3, mixColor(0x2f66b8, 0x0d1730, 0.35));
  iso.ellipse(cx, cy - 13, 6, 2, mixColor(0x2f66b8, 0x0d1730, 0.2));
  return iso.done();
}

// ---------------------------------------------------------------- banqueta alta (balcão/estudo)

export function stool(): Sprite {
  const iso = new Iso(1, 1, 30);
  iso.contactShadow(0.25, 0.25, 0.5, 0.5, 0, 55);
  const [cx, cy] = iso.P(0.5, 0.5, 0);
  // P1.5b: pés, apoio e lateral do assento são a frente para quem senta DE COSTAS (as canelas
  // pendem do lado de lá); quem senta de frente para a câmera não usa a frente (`occluded: false`)
  iso.front(() => {
    // pés em X de metal
    for (const [dx, dy] of [[-8, -1], [8, -1], [-3, 3], [3, 3]]) iso.line([cx + dx, cy + dy], [cx + dx * 0.3, cy - 20], R.graphite[3]);
    iso.line([cx - 6, cy - 8], [cx + 6, cy - 8], R.steel[3]); // apoio dos pés
  });
  iso.cylinder(0.5, 0.5, 0.26, 21, 4, R.woodWarm, { frontSides: true });
  return iso.done();
}

// ---------------------------------------------------------------- banco de madeira do terraço (2 lugares)

export function bench(facing: 'SE' | 'NE'): Sprite {
  const w = R.woodPale;
  const iso = facing === 'SE' ? new Iso(1, 2, 26) : new Iso(2, 1, 26);
  const L = 2;
  const [W, H] = facing === 'SE' ? [1, L] : [L, 1];
  iso.contactShadow(0.1, 0.1, W - 0.2, H - 0.2);
  // pés de concreto
  if (facing === 'SE') {
    iso.box(0.25, 0.15, 0.5, 0.2, 0, 10, R.concrete);
    iso.box(0.25, 1.65, 0.5, 0.2, 0, 10, R.concrete);
    for (let i = 0; i < 4; i++) iso.box(0.18 + i * 0.17, 0.08, 0.14, 1.84, 10, 3, w, { paint: (u, v, f) => (f === 'top' && u % 7 === 0 && v % 9 === 4 ? w[3] : null) });
    iso.box(0.08, 0.08, 0.1, 1.84, 10, 14, w); // encosto
  } else {
    iso.box(0.15, 0.25, 0.2, 0.5, 0, 10, R.concrete);
    iso.box(1.65, 0.25, 0.2, 0.5, 0, 10, R.concrete);
    for (let i = 0; i < 4; i++) iso.box(0.08, 0.18 + i * 0.17, 1.84, 0.14, 10, 3, w);
    iso.front(() => iso.box(0.08, 0.82, 1.84, 0.1, 10, 14, w)); // encosto, visto por trás
  }
  return iso.done();
}

// ---------------------------------------------------------------- rede listrada com suporte (terraço)

export function hammock(): Sprite {
  // SE: rede ao longo de y (2 tiles), frente para +x
  const iso = new Iso(1, 2, 44);
  iso.contactShadow(0.15, 0.05, 0.7, 1.9, 0, 50);
  const wood = R.woodWarm;
  // suporte em arco: duas pernas e travessa baixa
  iso.box(0.4, 0.04, 0.2, 0.14, 0, 40, wood);
  iso.box(0.4, 1.82, 0.2, 0.14, 0, 40, wood);
  iso.box(0.45, 0.1, 0.1, 1.8, 0, 3, wood, { edges: false });
  // pano: catenária entre os ganchos, listras coloridas (rede nordestina)
  const stripes = [C.red, 0xf2c14e, 0x2f66b8, 0x3e8a4e, 0xf4e9d7, C.coral];
  const [x0, y0] = iso.P(0.5, 0.12, 36);
  const [x1, y1] = iso.P(0.5, 1.88, 36);
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const sx = x0 + (x1 - x0) * t;
    const sy = y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * 22;
    const width = Math.round(2 + Math.sin(t * Math.PI) * 9);
    const stripe = stripes[Math.floor(t * 12) % stripes.length];
    for (let k = -width; k <= width; k++) {
      const col = k > width - 3 ? mixColor(stripe, 0x0d1118, 0.35) : k < -width + 2 ? mixColor(stripe, 0xffffff, 0.2) : stripe;
      // P1.5b: a beirada de cá do pano (lado +x, para onde quem senta olha) cobre o quadril
      if (k >= width - 3 && width > 4) iso.front(() => iso.px(sx + k * 0.9, sy + k * 0.45, col));
      else iso.px(sx + k * 0.9, sy + k * 0.45, col);
    }
    // franja
    if (i % 3 === 0 && t > 0.15 && t < 0.85) iso.front(() => iso.px(sx + width * 0.9 + 1, sy + width * 0.45 + 2, 0xf4e9d7));
  }
  // cordas até os ganchos
  iso.line([x0, y0], [x0 + 2, y0 + 8], R.cream[2]);
  iso.line([x1, y1], [x1 - 2, y1 + 8], R.cream[2]);
  void hash;
  return iso.done();
}
