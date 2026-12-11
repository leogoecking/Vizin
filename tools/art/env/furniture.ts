// Mesas, café, trabalho/estudo e entretenimento.
import { PixelCanvas } from '../../../src/render/art/pixel';
import { C, Iso, R, dither, glow, hash, mixColor, text3, type Sprite } from './kit';

/** Granilite (marmorite): fundo creme com lascas coloridas. */
const granilite = (u: number, v: number): number => {
  const n = hash(u * 73 + v * 151);
  if (n > 0.93) return [R.terracotta[1], R.teal[1], R.graphite[2], R.mustard[2]][Math.floor(n * 1000) % 4];
  return dither(u, v, 0.15) ? R.cream[2] : R.cream[1];
};

// ---------------------------------------------------------------- mesas

/** Mesa de centro redonda de madeira, com caneca, livro e vasinho. */
export function coffeeTable(): Sprite {
  const iso = new Iso(1, 1, 22);
  iso.contactShadow(0.15, 0.15, 0.7, 0.7, 0, 60);
  iso.cylinder(0.5, 0.5, 0.08, 0, 8, R.woodDark, { top: null });
  iso.cylinder(0.5, 0.5, 0.36, 8, 3, R.woodWarm);
  const [cx, cy] = iso.P(0.5, 0.5, 11);
  iso.stamp(cx - 9, cy - 4, ['.ww.', 'wwwh', 'wwwh', '.ww.'], { w: R.cream[1], h: R.cream[3] }); // caneca
  iso.px(cx - 8, cy - 5, 0x4a2c1e);
  iso.stamp(cx + 1, cy - 2, ['cccccc', 'dddddd'], { c: C.cyan, d: R.teal[3] }); // livro
  iso.stamp(cx + 2, cy - 9, ['.ll.', 'llgl', '.tt.', '.tt.'], { l: R.leaf[1], g: R.leaf[3], t: R.terracotta[1] }); // suculenta
  return iso.done();
}

/** Mesa bistrô alta de granilite (balcão e lounge). */
export function bistroTable(): Sprite {
  const iso = new Iso(1, 1, 34);
  iso.contactShadow(0.25, 0.25, 0.5, 0.5, 0, 60);
  iso.cylinder(0.5, 0.5, 0.18, 0, 2, R.graphite);
  iso.cylinder(0.5, 0.5, 0.04, 2, 24, R.graphite, { top: null });
  iso.cylinder(0.5, 0.5, 0.3, 26, 3, R.cream, { top: R.cream[1] });
  const [cx, cy] = iso.P(0.5, 0.5, 29);
  iso.topFace(0.2, 0.2, 0.6, 0.6, 29, (u, v) => ((u - 9.6) ** 2 + (v - 9.6) ** 2 < 70 ? granilite(u, v) : null));
  iso.stamp(cx - 2, cy - 5, ['.cc', 'ccx', '.cc'], { c: R.cream[0], x: R.cream[3] }); // xícara
  iso.px(cx - 1, cy - 6, 0x4a2c1e);
  return iso.done();
}

/** Mesa comunitária de estudo (1×3): madeira clara, notebooks, luminária e livros. */
export function studyTable(): Sprite {
  const iso = new Iso(1, 3, 40);
  iso.contactShadow(0.05, 0.05, 0.9, 2.9);
  const wood = R.woodPale;
  for (const y of [0.1, 2.8]) iso.box(0.1, y, 0.8, 0.1, 0, 17, R.graphite, { edges: false });
  iso.box(0.04, 0.04, 0.92, 2.92, 17, 3, wood, { paint: (_u, v, f) => (f === 'top' && v % 16 === 0 ? wood[2] : null) });
  // notebooks abertos (tela voltada para +x/-x: uma de cada lado)
  const lap = (y: number, flip: boolean) => {
    iso.box(flip ? 0.55 : 0.12, y, 0.32, 0.38, 20, 1, R.steel);
    iso.box(flip ? 0.52 : 0.42, y + 0.02, 0.04, 0.34, 21, 11, R.graphite);
  };
  lap(0.25, false);
  lap(1.35, true);
  lap(2.1, false);
  // luminária articulada
  const [lx, ly] = iso.P(0.7, 0.9, 20);
  iso.stamp(lx - 3, ly - 16, ['..yyy', '.yYYy', '..k..', '..k..', '.k...', 'k....', 'k....', 'k....', 'kk...', 'kkk..'], { y: C.amber, Y: C.amberHot, k: R.graphite[3] });
  // pilha de livros
  const [bx, by] = iso.P(0.3, 1.0, 20);
  iso.stamp(bx - 4, by - 6, ['rrrrrr.', 'RRRRRR.', 'ccccc..', 'CCCCC..', '.mmmmmm', '.MMMMMM'], { r: C.coral, R: R.coral[3], c: C.cyan, C: R.teal[2], m: R.mustard[1], M: R.mustard[3] });
  const e = iso.blank();
  // telas dos notebooks (face visível só no que olha para +x)
  iso.onFaceX(0.46, 0.27, 0.6, 22, 31, (u, v) => (u > 0 && u < 10 && v > 0 && v < 8 ? (v % 3 === 0 && u < 3 + (v * 3) % 7 ? C.cyanHot : 0x3d7f8f) : null), e);
  iso.onFaceX(0.46, 2.12, 2.45, 22, 31, (u, v) => (u > 0 && u < 10 && v > 0 && v < 8 ? (v % 2 === 0 && u < 2 + (v * 5) % 8 ? C.lime : 0x35705a) : null), e);
  iso.stamp(lx - 2, ly - 16, ['.YYY', '.YwY'], { Y: C.amberHot, w: 0xffffff }, e);
  return iso.done({ emissive: [e] });
}

// ---------------------------------------------------------------- café

/** Balcão de café (1×3, frente para +x): ripado de madeira, tampo de granilite, máquina, bolo, pão de queijo. */
export function counter(): Sprite {
  const iso = new Iso(1, 3, 52);
  iso.contactShadow(0, 0, 1, 3);
  const wood = R.woodWarm;
  // corpo com ripado vertical na frente (+x) e na lateral (+y)
  iso.box(0.06, 0.04, 0.88, 2.92, 0, 22, wood, {
    paint: (u, v, f) => {
      if (f === 'top') return null;
      if (v >= 20) return wood[4]; // rodapé recuado
      if (u % 4 === 0) return f === 'right' ? wood[4] : wood[3];
      if (u % 4 === 1) return f === 'right' ? wood[2] : wood[1];
      return null;
    },
  });
  // faixa de ladrilho no rodapé da frente
  iso.onFaceX(0.94, 0.04, 2.96, 0, 3, (u) => ((u >> 2) % 2 ? 0x2e6b6f : 0xe9dcc6));
  iso.box(0, 0, 1, 3, 22, 3, R.cream, { paint: (u, v, f) => (f === 'top' ? granilite(u, v) : null) });
  const Z = 25;
  // máquina de espresso (inox) no fundo
  iso.box(0.12, 0.2, 0.42, 0.7, Z, 18, R.steel);
  iso.box(0.14, 0.24, 0.38, 0.62, Z + 18, 2, R.steel, { paint: () => R.steel[0] }); // bandeja de xícaras
  for (const y of [0.32, 0.62]) iso.box(0.5, y, 0.12, 0.12, Z + 8, 4, R.graphite); // grupos
  iso.stamp(...iso.P(0.6, 0.42, Z + 16), ['cc', 'cc'], { c: R.cream[0] }); // xícaras em cima
  // moedor
  iso.box(0.2, 1.05, 0.26, 0.26, Z, 9, R.graphite);
  iso.box(0.22, 1.07, 0.22, 0.22, Z + 9, 8, R.denim, { paint: (_u, _v, f) => (f === 'top' ? 0x4a2c1e : mixColor(0x6b4a3a, 0xffffff, 0.15)) });
  // cúpula de bolo de fubá
  iso.cylinder(0.55, 1.65, 0.2, Z, 2, R.cream);
  const [bx, by] = iso.P(0.55, 1.65, Z + 2);
  iso.stamp(bx - 6, by - 9, [
    '...gggg...',
    '..g....g..',
    '.g.yyyy.g.',
    '.gyYYYYyg.',
    'g.yYYYYy.g',
    'g.ynnnny.g',
    'gggggggggg',
  ], { g: 0xbfe3ea, y: R.mustard[2], Y: R.mustard[0], n: R.mustard[3] });
  // cesto de pão de queijo
  iso.box(0.4, 2.15, 0.4, 0.4, Z, 4, R.woodPale);
  const [px, py] = iso.P(0.6, 2.35, Z + 4);
  iso.stamp(px - 5, py - 4, ['..oo.oo...', '.oOOoOOo..', 'oOOoOOoOo.', '.ooOOooo..'], { o: 0xe2b062, O: 0xf3d08a });
  // copo para viagem + canudo
  iso.box(0.7, 2.7, 0.12, 0.12, Z, 7, R.cream);
  iso.px(...iso.P(0.76, 2.76, Z + 9), C.coral);

  // emissivo: luzes da máquina + vapor (4 quadros)
  const [mx, my] = iso.P(0.54, 0.42, Z + 12);
  const [cx2, cy2] = iso.P(0.6, 0.47, Z + 18);
  const frames = [0, 1, 2, 3].map((f) => {
    const e = iso.blank();
    e.set(Math.floor(mx), Math.floor(my), f % 2 ? C.lime : 0x7fd06a);
    e.set(Math.floor(mx), Math.floor(my) + 3, C.red);
    // vapor: três fios que sobem e se desfazem
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 9; i++) {
        const t = (i + f * 2 + k * 3) % 9;
        const x = cx2 + k * 3 - 3 + Math.round(Math.sin((t + k) * 0.9) * 1.5);
        const y = cy2 - 2 - t * 2;
        const a = Math.max(0, 150 - t * 16);
        if (a > 20) e.set(Math.floor(x), Math.floor(y), 0xeef3f6, a);
      }
    }
    return e;
  });
  return iso.done({ emissive: frames });
}

// ---------------------------------------------------------------- trabalho

/**
 * Estação de trabalho (SW: mesa encostada na parede N, cadeira na frente, +y).
 * Footprint 1×2: mesa em y ∈ [0,1), cadeira em y ∈ [1,2).
 */
export function workstation(): Sprite {
  const iso = new Iso(1, 2, 48);
  iso.contactShadow(0.05, 0.02, 0.9, 1.9);
  const wood = R.woodPale;
  // mesa
  iso.box(0.08, 0.06, 0.08, 0.8, 0, 18, R.graphite, { edges: false });
  iso.box(0.84, 0.06, 0.08, 0.8, 0, 18, R.graphite, { edges: false });
  iso.box(0.04, 0.04, 0.92, 0.86, 18, 3, wood);
  // monitor (tela voltada para +y)
  iso.box(0.45, 0.2, 0.1, 0.1, 21, 5, R.graphite);
  iso.box(0.14, 0.22, 0.72, 0.06, 25, 18, R.graphite);
  // teclado, caneca e planta
  iso.box(0.25, 0.48, 0.42, 0.14, 21, 1, R.steel);
  iso.stamp(...iso.P(0.82, 0.55, 26), ['ww', 'wh'], { w: C.coral, h: R.coral[3] });
  const [px, py] = iso.P(0.12, 0.35, 21);
  iso.stamp(px - 3, py - 10, ['.l.l..', 'lLlLl.', '.lLLl.', '..l...', '.ttt..', '.ttt..', '.TTT..'], { l: R.leaf[1], L: R.leaf[2], t: R.terracotta[1], T: R.terracotta[3] });
  // cadeira de escritório (de costas para o observador)
  const [cx, cy] = iso.P(0.5, 1.5, 0);
  for (const [dx, dy] of [[-8, 0], [8, 0], [0, 4], [-4, -3], [4, -3]]) iso.px(cx + dx, cy + dy, R.graphite[4]);
  iso.line([cx, cy], [cx, cy - 12], R.graphite[3]);
  iso.box(0.25, 1.2, 0.5, 0.5, 13, 4, R.graphite, { paint: (_u, _v, f) => (f === 'top' ? R.teal[1] : null) });
  // P1.5b: o encosto da cadeira fica entre a câmera e quem senta de costas para ela
  iso.front(() => iso.box(0.27, 1.62, 0.46, 0.1, 17, 16, R.teal, { paint: (u, v, f) => (f === 'left' && v > 2 && v < 13 && u > 2 && u < 12 ? R.teal[1] : null) }));
  // tela (emissivo, 2 quadros: cursor piscando)
  const frames = [0, 1].map((f) => {
    const e = iso.blank();
    iso.onFaceY(0.28, 0.17, 0.83, 27, 42, (u, v) => {
      if (u < 1 || u > 19 || v < 1 || v > 13) return null;
      const line = 13 - v;
      if (line % 2 === 0 && line < 12) {
        const len = 3 + Math.floor(hash(line * 7) * 12);
        if (u > 1 && u < len) return line % 4 === 0 ? C.cyanHot : line % 6 === 0 ? C.amber : 0xa6dfe3;
        if (f === 0 && line === 10 && u === len + 1) return C.white;
      }
      return v === 13 ? 0x2a4a5a : 0x1d3542;
    }, e);
    return e;
  });
  return iso.done({ emissive: frames });
}

/** Estante (1×2, frente +x): livros, discos de vinil e uma planta pendente. */
export function bookshelf(): Sprite {
  const iso = new Iso(1, 2, 64);
  iso.contactShadow(0, 0, 0.6, 2);
  const wood = R.woodDark;
  iso.box(0.04, 0.04, 0.5, 1.92, 0, 62, wood, {
    paint: (u, v, f) => {
      if (f !== 'right') return null;
      const shelf = Math.floor(v / 15);
      const inS = v % 15;
      if (u < 2 || u > 59) return wood[2];
      if (inS >= 13) return wood[1];
      const slot = Math.floor((u - 2) / 3);
      const r = hash(slot * 13 + shelf * 101);
      if (shelf === 1 && u > 30) { // discos de vinil em pé
        const k = (u - 30) % 4;
        return inS < 2 ? wood[4] : k === 0 ? 0x111111 : k === 1 ? [C.coral, C.amber, C.cyan, R.plum[1]][slot % 4] : 0x1b1b1f;
      }
      const h = 6 + Math.floor(r * 6);
      if (r < 0.1 || 12 - inS > h) return wood[4];
      const col = [C.coral, C.cyan, R.cream[1], R.mustard[1], R.plum[1], R.leaf[1], R.denim[1]][Math.floor(r * 97) % 7];
      return (u - 2) % 3 === 2 ? mixColor(col, 0x000000, 0.35) : col;
    },
  });
  // planta pendente no topo (jiboia)
  const [tx, ty] = iso.P(0.3, 1.5, 62);
  iso.stamp(tx - 4, ty - 6, ['.tttt.', 'tTTTTt', '.tttt.'], { t: R.terracotta[1], T: R.terracotta[2] });
  for (let i = 0; i < 26; i++) {
    const x = tx - 3 + Math.round(Math.sin(i * 0.5) * 2) + (i > 12 ? 1 : 0);
    iso.px(x, ty - 3 + i, i % 3 === 0 ? R.leaf[0] : R.leaf[2]);
    if (i % 4 === 1) iso.px(x + 1, ty - 3 + i, R.leaf[1]);
  }
  return iso.done();
}

// ---------------------------------------------------------------- entretenimento

/** Fliperama (SW: tela para +y). Arte da tela original: corrida neon. */
export function arcade(): Sprite {
  const iso = new Iso(1, 1, 64);
  iso.contactShadow(0.1, 0.1, 0.8, 0.8);
  const body = R.plum;
  iso.box(0.15, 0.12, 0.7, 0.7, 0, 30, body, { paint: (u, v, f) => (f === 'left' && v > 4 && v < 22 && u > 3 && u < 19 ? (u + v) % 6 === 0 ? C.neonPink : body[1] : null) });
  iso.box(0.15, 0.62, 0.7, 0.2, 30, 3, R.graphite); // painel de controle
  iso.box(0.15, 0.12, 0.7, 0.42, 30, 28, body); // gabinete superior
  iso.box(0.12, 0.1, 0.76, 0.5, 58, 5, R.graphite); // marquise
  const [jx, jy] = iso.P(0.35, 0.72, 33);
  iso.stamp(jx - 1, jy - 4, ['r', 'r', 'k'], { r: C.red, k: 0x111111 });
  const [bx, by] = iso.P(0.62, 0.72, 33);
  iso.stamp(bx - 2, by - 1, ['c.y', '.l.'], { c: C.cyan, y: C.amber, l: C.lime });
  const frames = [0, 1, 2, 3].map((f) => {
    const e = iso.blank();
    // tela (face +y do gabinete superior, um pouco recuada)
    iso.onFaceY(0.545, 0.2, 0.8, 34, 55, (u, v) => {
      if (u < 1 || u > 17 || v < 1 || v > 19) return null;
      const horizon = 12;
      if (v > horizon) return (u * 7 + v * 3) % 23 === f ? C.amberHot : 0x1a1040; // céu com estrelas
      // pista em perspectiva
      const t = (horizon - v) / horizon;
      const half = 2 + t * 7;
      const dx = Math.abs(u - 9);
      if (dx < half) {
        if (dx < 0.8 && ((v + f) % 3 === 0)) return C.amberHot;
        return Math.abs(dx - half + 1) < 1 ? C.neonPink : 0x2a1a5a;
      }
      return ((v + f * 2) % 4 === 0) ? C.cyan : 0x10324a;
    }, e);
    // marquise acesa com símbolo de raio
    iso.onFaceY(0.6, 0.15, 0.85, 58, 63, (u, v) => (u > 0 && u < 21 && v > 0 && v < 4 ? ((u === 10 || u === 11) && f % 2 ? C.white : u % 5 === f % 5 ? C.cyanHot : C.cyan) : null), e);
    return e;
  });
  return iso.done({ emissive: frames });
}

/** Pebolim/totó (1×2, frente +x). */
export function foosball(): Sprite {
  const iso = new Iso(1, 2, 34);
  iso.contactShadow(0.1, 0.05, 0.8, 1.9);
  const wood = R.woodWarm;
  for (const [x, y] of [[0.12, 0.12], [0.78, 0.12], [0.12, 1.78], [0.78, 1.78]]) iso.box(x, y, 0.1, 0.1, 0, 16, R.graphite, { edges: false });
  iso.box(0.08, 0.06, 0.84, 1.88, 16, 8, wood);
  // campo
  iso.topFace(0.14, 0.12, 0.72, 1.76, 23, (u, v) => {
    if (u === 0 || v === 0 || u === 22 || v === 55 || v === 28 || ((u - 11) ** 2 + (v - 28) ** 2 > 16 && (u - 11) ** 2 + (v - 28) ** 2 < 22)) return R.cream[1];
    return (v >> 2) % 2 ? 0x3e8a4e : 0x46985a;
  });
  // varetas e bonequinhos
  for (let k = 0; k < 6; k++) {
    const y = 0.25 + k * 0.3;
    const a = iso.P(-0.12, y, 26), b = iso.P(1.12, y, 26);
    iso.line(a, b, R.steel[1]);
    const team = k % 2 ? C.red : 0x2f66b8;
    for (let m = 0; m < 2; m++) {
      const [mx, my] = iso.P(0.3 + m * 0.4, y, 26);
      iso.stamp(mx - 1, my - 3, ['.h.', 'ttt', '.t.', '.l.'], { h: R.cream[1], t: team, l: 0x222222 });
    }
    // manoplas
    const [hx, hy] = k % 2 ? iso.P(1.16, y, 26) : iso.P(-0.16, y, 26);
    iso.stamp(hx - 1, hy - 1, ['kk', 'kk'], { k: 0x111111 });
  }
  const [bx, by] = iso.P(0.5, 0.95, 24);
  iso.px(bx, by, C.white);
  return iso.done();
}

/** Telão de parede (W, olhando para SE): 3 tiles, futebol na tela (4 quadros). */
export function telao(): Sprite {
  const L = 3;
  const iso = new Iso(0, L, 92);
  const Z0 = 34, Z1 = 86;
  // moldura preta e suporte
  iso.onFaceX(0, 0.15, L - 0.15, Z0 - 3, Z1 + 3, () => R.graphite[4]);
  iso.onFaceX(0, 0.15, L - 0.15, Z0 - 3, Z0 - 1, () => R.graphite[3]);
  // caixa de som embaixo
  iso.onFaceX(0, 1.1, 1.9, 20, 28, (u, v) => (u % 3 === 0 && v % 3 === 1 ? R.graphite[2] : R.graphite[4]));
  const frames = [0, 1, 2, 3].map((f) => {
    const e = iso.blank();
    const W = Math.round((L - 0.4) * 32);
    // na face +x, u cresce para a esquerda na tela: inverte para o texto ler certo
    iso.onFaceX(0, 0.2, L - 0.2, Z0, Z1, (u0, v) => {
      const u = W - 1 - u0;
      const H = Z1 - Z0;
      // placar
      if (v > H - 9) {
        if (v === H - 9) return 0x0d1118;
        let lit = false;
        text3(`VZN 2 X 1 RSN`, (x, y) => { if (u - 6 === x && H - 2 - v === y) lit = true; });
        return lit ? C.white : 0x0f1a2b;
      }
      // gramado com faixas e marcas
      const stripe = ((u + f) >> 3) % 2 ? 0x2f8a46 : 0x37a052;
      if (v === 2 || v === H - 11 || u === Math.floor(W / 2) || u === 2 || u === W - 3) return 0xd8f5d0;
      const dx = u - W / 2, dy = (v - (H - 9) / 2) * 1.6;
      if (Math.abs(dx * dx + dy * dy - 70) < 9) return 0xd8f5d0;
      // jogadores (pontos) se movendo
      for (let p = 0; p < 8; p++) {
        const px = Math.round(10 + hash(p * 7) * (W - 20) + Math.sin(f * 1.6 + p) * 3);
        const py = Math.round(5 + hash(p * 13) * (H - 18) + Math.cos(f * 1.3 + p) * 2);
        if (Math.abs(u - px) <= 0 && v >= py && v <= py + 2) return p % 2 ? 0xffd34d : 0xffffff;
      }
      const ballX = Math.round(W / 2 + Math.sin(f * 1.57) * 18), ballY = Math.round(H / 2 - 5 + Math.cos(f * 1.57) * 6);
      if (u === ballX && v === ballY) return C.white;
      return stripe;
    }, e);
    glow(e, 0x7fe0a0, 40);
    return e;
  });
  return iso.done({ emissive: frames });
}

void PixelCanvas;
