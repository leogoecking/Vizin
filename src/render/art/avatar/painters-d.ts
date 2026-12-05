// Pintores refinados da proposta D — Urban Fashion (P0.2.1).
// Mesmas âncoras, camadas e canais das propostas anteriores; muda o desenho:
// leitura em 3/4 (braço e perna distantes recuados, rosto e detalhes deslocados
// para o lado do olhar), volume com 3 tons + sombra de contato, calçados com
// bico na direção do passo e brilho/rim light de cabelo em peça sem tint.
// A, B e C continuam usando painters.ts sem alteração.
import { PixelCanvas } from '../pixel';
import type { Anchors } from './bodies';
import { charRightIsScreenLeft, hairToneOf, HAIR_RAMP_D, inEllipse, region, type Ctx, type Painter } from './painters';

const EYE = 0x1d1a22;
const BROW = 0x2a1d18;
const MOUTH = 0x3a1f22;
const TONGUE = 0xb5525a;
const BLUSH = 0xe88b80;
const WHITE = 0xffffff;

// ---------- geometria 3/4 ----------

/** Sentido horizontal do olhar na tela: +1 para SE/NE, -1 para SW/NW. */
const towardOf = (a: Anchors) => (a.mirror ? -1 : 1);

/**
 * Índice (0 = esquerda da tela) do lado que se afasta do observador em 3/4.
 * Frente: o ombro do lado do olhar recua. Costas: o ombro oposto ao olhar recua.
 */
export const farIndex = (a: Anchors) => (a.front ? (a.mirror ? 0 : 1) : (a.mirror ? 1 : 0));

/** Centro dos detalhes do peito (zíper, cordões, bolso), deslocado para o lado do olhar na frente. */
const detailCX = (a: Anchors) => 24 + (a.front ? towardOf(a) : 0);

interface Limb { x: number; y: number; w: number; h: number; far: boolean }

/** Braços em 3/4: o distante recua 1 px para trás do tronco. */
function armsD(a: Anchors): { arms: Limb[]; hands: Limb[] } {
  const fi = farIndex(a);
  const tuck = (i: number) => (i === fi ? (i === 0 ? 1 : -1) : 0);
  return {
    arms: a.arms.map((r, i) => ({ ...r, x: r.x + tuck(i), far: i === fi })),
    hands: a.hands.map((r, i) => ({ ...r, x: r.x + tuck(i), far: i === fi })),
  };
}

/** Tronco com 3 tons: luz à esquerda, sombra à direita e borda profunda. */
function torsoD(pc: PixelCanvas, c: Ctx, top: number, bottom: number, extra: number, skip?: (x: number, y: number) => boolean): void {
  const { a, spec } = c;
  const [M, S, D] = spec.tones;
  for (let y = top; y < bottom; y++) {
    const hw = Math.round(a.torsoHW(y, extra));
    const x0 = 24 - hw;
    const x1 = 24 + hw;
    const shadeFrom = x1 - Math.max(2, Math.round(hw * 0.4));
    for (let x = x0; x < x1; x++) {
      if (skip?.(x, y)) continue;
      pc.set(x, y, x === x1 - 1 ? D : x >= shadeFrom ? S : M);
    }
  }
}

/** Mangas compridas com volume: a distante em sombra; punho canelado e dobra no cotovelo. */
function sleevesD(pc: PixelCanvas, c: Ctx, which: 'far' | 'near', cuff: boolean): void {
  const { spec } = c;
  const [M, S, D] = spec.tones;
  const ease = spec.ease;
  for (const r of armsD(c.a).arms) {
    if ((which === 'far') !== r.far) continue;
    const outward = r.x < 24 ? -ease : 0;
    const x0 = r.x + outward;
    const w = r.w + ease;
    const top = r.y - 1;
    const h = r.h + 1;
    for (let y = top; y < top + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        // ombro arredondado: canto externo superior vazio
        if (y === top && (r.x < 24 ? x === x0 : x === x0 + w - 1)) continue;
        const shadeCol = x === x0 + w - 1;
        let t = r.far ? (shadeCol ? D : S) : shadeCol ? S : M;
        if (y === top + Math.floor(h * 0.55) && x === (r.x < 24 ? x0 + w - 1 : x0)) t = D; // dobra do cotovelo
        pc.set(x, y, t);
      }
    }
    if (cuff) for (let x = x0; x < x0 + w; x++) pc.set(x, top + h - 1, (x - x0) % 2 ? D : S);
  }
}

// ---------- corpo e rosto ----------

export const paintBodyD: Painter = (pc, c) => {
  const { a, spec } = c;
  const [M, S, D] = spec.tones;
  const fi = farIndex(a);
  // pernas: a distante em sombra; a próxima com a borda direita sombreada e joelho
  a.legs.forEach((l, i) => {
    const far = i === fi;
    for (let y = l.y; y < l.y + l.h; y++) {
      for (let x = l.x; x < l.x + l.w; x++) pc.set(x, y, far ? S : x === l.x + l.w - 1 ? S : M);
    }
    if (!far) pc.set(l.x + 1, l.y + Math.round(l.h * 0.45), S); // joelho
  });
  const { arms, hands } = armsD(a);
  for (const r of arms) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) pc.set(x, y, r.far ? S : x === r.x + r.w - 1 ? S : M);
    }
  }
  for (const h of hands) {
    pc.rect(h.x, h.y, h.w, h.h, h.far ? S : M);
    pc.rect(h.x, h.y + h.h - 1, h.w, 1, S);
  }
  torsoD(pc, c, a.shoulderY, a.hipY + 1, 0);
  // pescoço com sombra do queixo
  const { cx, cy, rx, ry } = a.head;
  const nw = spec.neck.w;
  const neckTop = Math.round(cy + ry - 2);
  pc.rect(24 - nw / 2, neckTop, nw, a.shoulderY - neckTop + 1, S);
  pc.rect(24 - nw / 2, Math.round(cy + ry), nw, 1, D);
  const t = towardOf(a);
  region(pc, (x, y) => inEllipse(x, y, cx, cy, rx, ry), (x, y) => {
    const u = (x + 0.5 - cx) / rx;
    const v = (y + 0.5 - cy) / ry;
    if (a.front) {
      // 3/4: a face fica do lado do olhar; o lado oposto (lateral da cabeça) recebe sombra suave
      const side = u * t;
      if (side < -0.55 && v > -0.2) return S;
      if (v > 0.72 && side > -0.2) return S; // queixo/mandíbula
      return M;
    }
    return u > 0.45 || v > 0.6 ? S : M;
  });
  // orelha na lateral oposta ao rosto (frente) ou no lado do olhar (costas)
  const earSide = a.front ? -t : t;
  const earX = Math.round(cx + earSide * (rx - 1.5)) - (earSide < 0 ? 1 : 0);
  pc.rect(earX, Math.round(cy - 1), 2, 3, S);
  pc.set(earX + (earSide < 0 ? 1 : 0), Math.round(cy), D);
  if (a.front) {
    // nariz: um pixel de sombra no lado do olhar, abaixo dos olhos
    pc.set(Math.round(a.face.cx) + (t > 0 ? 1 : -2), a.face.eyeY + 2, S);
  }
};

/** Olhos em 3/4: o próximo do observador inteiro, o do lado do olhar mais perto da borda do rosto. */
function eyeXs(a: Anchors): [number, number] {
  const fx = Math.round(a.face.cx);
  return towardOf(a) > 0 ? [fx - 4, fx + 1] : [fx + 2, fx - 3];
}

export function paintExpressionD(expr: string): Painter {
  return (pc, c) => {
    const { a } = c;
    if (!a.front) return;
    const t = towardOf(a);
    const fx = Math.round(a.face.cx);
    const ey = a.face.eyeY;
    const surprised = expr === 'surprised';
    const happy = expr === 'happy';
    const [near, far] = eyeXs(a);
    for (const [i, ex] of [near, far].entries()) {
      const isNear = i === 0;
      if (happy) {
        // olhos sorrindo (arco)
        pc.set(ex, ey - 1, EYE); pc.set(ex + 1, ey - 1, EYE);
        pc.set(ex - 1, ey, EYE); pc.set(ex + 2, ey, EYE);
      } else {
        const top = ey - 1; // a aba do boné ocupa a linha acima: o olho surpreso cresce para baixo
        const h = surprised ? 4 : 3;
        pc.rect(ex, top, 2, h, EYE);
        pc.set(t > 0 ? ex + 1 : ex, top, WHITE); // brilho
        if (!surprised) pc.set(t > 0 ? ex : ex + 1, top + h - 1, 0x3a3346); // íris mais clara embaixo
        if (isNear) pc.set(t > 0 ? ex - 1 : ex + 2, top, EYE); // cílio externo
      }
      // sobrancelhas: a próxima com 3 px, a distante com 2 (encurtada pela perspectiva)
      const by = ey - 3 - (surprised ? 1 : 0);
      if (isNear) {
        const bx = t > 0 ? ex - 1 : ex;
        pc.rect(bx, by, 3, 1, BROW);
        if (!surprised && !happy) pc.set(t > 0 ? bx : bx + 2, by + 1, BROW);
      } else pc.rect(ex, by, 2, 1, BROW);
    }
    // bochechas
    pc.rect(t > 0 ? near - 2 : near + 2, ey + 2, 2, 1, BLUSH, 130);
    pc.set(t > 0 ? far + 2 : far - 1, ey + 2, BLUSH, 110);
    // boca deslocada para o lado do olhar
    const mx = fx + (t > 0 ? 0 : -1);
    const my = ey + 4;
    if (happy) {
      pc.rect(mx - 2, my, 4, 1, MOUTH);
      pc.rect(mx - 1, my + 1, 2, 1, TONGUE);
      pc.set(mx - 3, my - 1, MOUTH); pc.set(mx + 2, my - 1, MOUTH);
    } else if (surprised) {
      pc.rect(mx - 1, my, 2, 2, MOUTH);
    } else {
      pc.rect(mx - 1, my, 2, 1, MOUTH);
      pc.set(t > 0 ? mx + 1 : mx - 2, my - 1, MOUTH); // canto levemente erguido: neutro simpático
    }
  };
}

// ---------- cabelo ----------

/** Curto com volume no topo e franja varrida para o lado do olhar. */
export function hairShortRegionD(c: Ctx) {
  const { a } = c;
  const { cx, cy, rx, ry } = a.head;
  const t = towardOf(a);
  const fringe = a.face.eyeY - 4;
  return (x: number, y: number) => {
    // volume: o crânio se estende para trás (lado oposto ao olhar) e para cima
    if (!inEllipse(x, y, cx - (a.front ? t : 0) * 0.6, cy - 1.2, rx + 0.9, ry + 0.9)) return false;
    if (!a.front) return y <= cy + ry * 0.55;
    const back = (x + 0.5 - a.face.cx) * t < -rx * 0.75;
    if (back) return y <= cy + ry * 0.35; // lateral e costeleta
    // franja em mechas: pontas a cada 3 px, mais longas do lado oposto ao olhar
    const along = (x + 0.5 - a.face.cx) * t; // < 0 lado oposto ao olhar
    const tip = ((x * t + 30) % 3 === 0 ? 0 : 1) + (along > 1 ? 1 : 0);
    return y <= fringe - tip;
  };
}

/**
 * Repartido lateral (assimétrico) em comprimento de queixo: risca no lado esquerdo do personagem,
 * franja diagonal e mecha mais longa do lado direito dele. Pontas arredondadas, sem blocos.
 */
export const paintHairSidepartFrontD: Painter = (pc, c) => {
  const { a } = c;
  const { cx, cy, rx, ry } = a.head;
  const t = towardOf(a);
  const rightOnLeft = charRightIsScreenLeft(c);
  const fringeBase = a.face.eyeY - 4;
  const partX = rightOnLeft ? cx + rx * 0.35 : cx - rx * 0.35;
  const longSideLeft = a.front ? rightOnLeft : !rightOnLeft ? false : true;
  const bottomAt = (x: number) => {
    const left = x < cx;
    const long = left === longSideLeft;
    return a.shoulderY - (long ? 1 : 4);
  };
  region(pc, (x, y) => {
    const crown = inEllipse(x, y, cx - (a.front ? t : 0) * 0.5, cy - 1, rx + 1, ry + 1);
    const dx = x + 0.5 - cx;
    const bottom = bottomAt(x);
    // mechas laterais: 2-3 px fora do rosto, com a ponta arredondada (canto externo some na última linha)
    const curtainW = a.front ? 2.5 : rx + 1.2;
    const inCurtain = Math.abs(dx) <= rx + 1.2 && Math.abs(dx) >= rx + 1.2 - curtainW;
    const curtain = y >= cy - 2 && y <= bottom && inCurtain && !(y === bottom && Math.abs(dx) > rx + 0.2);
    const back = !a.front && y >= cy - 2 && y <= bottom && Math.abs(dx) <= rx + 1.2 && !(y >= bottom - 1 && Math.abs(dx) > rx - 0.5 && y === bottom);
    if (!crown && !curtain && !back) return false;
    if (!a.front) return true;
    const tSide = rightOnLeft ? (cx + rx - x) / (2 * rx) : (x - (cx - rx)) / (2 * rx);
    const fringe = fringeBase + Math.round(tSide * 3) - 1;
    return !(y > fringe && inEllipse(x, y, a.face.cx, a.face.eyeY + 2, rx * 0.8, ry * 0.85));
  }, (x, y) => (Math.abs(x + 0.5 - partX) < 0.6 && y < cy - ry * 0.3 ? HAIR_RAMP_D[3] : hairToneOf(c, x, y)));
};

/** Parte de trás do repartido: só aparece na frente, como sombra atrás do pescoço. */
export const paintHairSidepartBackD: Painter = (pc, c) => {
  const { a } = c;
  if (!a.front) return;
  const { cx, cy, rx } = a.head;
  region(pc, (x, y) => y >= cy && y <= a.shoulderY - 2 && Math.abs(x + 0.5 - cx) <= rx, () => HAIR_RAMP_D[3]);
};

/** Cacheado sob o chapéu: volume contido nas laterais e na nuca (sem "aba" de cabelo nas costas). */
export const paintHairCurlyUnderHatD: Painter = (pc, c) => {
  const { a } = c;
  const { cx, cy, rx, ry } = a.head;
  const t = towardOf(a);
  const ox = a.front ? -t : 0;
  region(pc, (x, y) => {
    if (y <= a.capY || y > cy + ry * (a.front ? 0.45 : 0.85)) return false;
    if (!inEllipse(x, y, cx + ox, cy + 0.5, rx * 1.18, ry * 1.0)) return false;
    return !(a.front && inEllipse(x, y, a.face.cx, a.face.eyeY + 2, rx * 0.8, ry * 0.8));
  }, (x, y) => hairToneOf(c, x, y, true));
};

/** Aba do boné em 3/4: uma linha projetada para o lado do olhar, sem cobrir os olhos. */
export const paintCapVisorD: Painter = (pc, c) => {
  const { a, spec } = c;
  if (!a.front) return;
  const t = towardOf(a);
  const vx = a.face.cx + t * a.head.rx * 0.5;
  const half = Math.round(a.head.rx * 0.7);
  for (let x = Math.round(vx - half); x < Math.round(vx + half); x++) {
    const tipSide = t > 0 ? x >= vx + half - 2 : x < vx - half + 2;
    pc.set(x, a.capY, tipSide ? spec.tones[1] : spec.tones[0]);
  }
};

// ---------- brilho e rim light do cabelo (peça sem tint) ----------

const SHINE = 0xfff4dd; // luz quente vinda das luminárias
const RIM = 0x9fb6e0; // rim light frio (janela/cidade): separa cabelo escuro do fundo noturno

/** Brilho calculado a partir da máscara da peça de cabelo, em cima do tint. */
export function shineFrom(base: Painter, capped = false): Painter {
  return (pc, c) => {
    const mask = new PixelCanvas(pc.width, pc.height);
    base(mask, c);
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x < pc.width && y < pc.height && mask.get(x, y)[3] > 0;
    const { cx, cy, rx, ry } = c.a.head;
    const inHead = (x: number, y: number) => inEllipse(x, y, cx, cy, rx - 0.5, ry - 0.5);
    for (let y = 0; y < pc.height; y++) {
      for (let x = 0; x < pc.width; x++) {
        if (!on(x, y)) continue;
        const u = (x + 0.5 - cx) / rx;
        const topEdge = !on(x, y - 1);
        const rightEdge = !on(x + 1, y) && !inHead(x + 1, y);
        const leftEdge = !on(x - 1, y) && !inHead(x - 1, y);
        // sob o chapéu a borda superior fica na sombra da aba: só os rims laterais
        if (topEdge && !capped && u < 0.25) pc.set(x, y, SHINE, 120);
        else if ((topEdge && !capped && u >= 0.25) || rightEdge) pc.set(x, y, RIM, 125);
        else if (leftEdge && y > cy - ry * 0.4) pc.set(x, y, RIM, 80);
      }
    }
  };
}

// ---------- roupas ----------

export const paintHoodieD: Painter = (pc, c) => {
  const { a, spec } = c;
  const [M, S, D] = spec.tones;
  const e = spec.ease + 1;
  const dcx = detailCX(a);
  const bottom = a.hipY + 2 + spec.ease;
  sleevesD(pc, c, 'far', true);
  torsoD(pc, c, a.shoulderY - 1, bottom, e);
  sleevesD(pc, c, 'near', true);
  const hw = Math.round(a.torsoHW(a.shoulderY, e));
  if (a.front) {
    // capuz enrolado atrás do pescoço, com a abertura em sombra
    pc.rect(24 - hw + 2, a.shoulderY - 2, hw * 2 - 4, 2, S);
    pc.rect(dcx - 2, a.shoulderY - 1, 4, 1, D);
    pc.set(24 - hw + 2, a.shoulderY - 2, D);
    pc.set(24 + hw - 3, a.shoulderY - 2, D);
    // cordões com ponteira
    for (const x of [dcx - 2, dcx + 1]) {
      pc.rect(x, a.shoulderY, 1, 3, D);
      pc.set(x, a.shoulderY + 3, M);
    }
    // bolso canguru: borda superior e aberturas laterais
    const pw = Math.round(a.torsoHW(a.hipY - 4, 0) * 0.85);
    const py = a.hipY - 5;
    pc.rect(dcx - pw, py, pw * 2, 1, D);
    pc.rect(dcx - pw, py + 1, pw * 2, 3, M);
    pc.rect(dcx + pw - 2, py + 1, 2, 3, S);
    pc.set(dcx - pw, py + 1, D); pc.set(dcx - pw, py + 2, D);
    pc.set(dcx + pw - 1, py + 1, D); pc.set(dcx + pw - 1, py + 2, D);
    // vinco de tecido sobre o bolso
    pc.set(dcx - 1, py - 2, S); pc.set(dcx, py - 3, S);
  } else {
    // capuz caído nas costas
    region(pc, (x, y) => inEllipse(x, y, 24, a.shoulderY + 1.5, hw - 2.5, 4.5) && y >= a.shoulderY - 2, (x, y) =>
      y >= a.shoulderY + 4 ? D : x >= 24 + hw - 5 ? D : S);
    pc.rect(23, a.shoulderY - 1, 2, 2, D);
  }
  // barra canelada
  for (let x = 24 - hw; x < 24 + hw; x++) pc.set(x, bottom - 1, (x % 2) ? D : S);
};

export const paintJacketInnerD: Painter = (pc, c) => {
  const { a, spec } = c;
  if (!a.front) return;
  const [, , D] = spec.tones;
  torsoD(pc, c, a.shoulderY - 1, a.hipY + 1, spec.ease);
  const dcx = detailCX(a);
  pc.rect(dcx - 2, a.shoulderY - 1, 4, 1, D); // gola careca
  pc.set(dcx - 1, a.shoulderY, D);
};

export const paintJacketShellD: Painter = (pc, c) => {
  const { a, spec } = c;
  const [M, S, D] = spec.tones;
  const e = spec.ease + 1;
  const dcx = detailCX(a);
  const bottom = a.hipY + 2 + spec.ease;
  const open = (y: number) => 2 + (y - a.shoulderY > (a.hipY - a.shoulderY) / 2 ? 1 : 0);
  const isOpen = (x: number, y: number) => a.front && Math.abs(x + 0.5 - dcx) < open(y);
  sleevesD(pc, c, 'far', false);
  torsoD(pc, c, a.shoulderY - 1, bottom, e, isOpen);
  sleevesD(pc, c, 'near', false);
  const hw = Math.round(a.torsoHW(a.shoulderY, e));
  if (a.front) {
    // lapelas: borda escura junto à abertura nas primeiras linhas, gola levantada nos ombros
    for (let y = a.shoulderY - 1; y < bottom; y++) {
      const g = open(y);
      const lx = Math.floor(dcx - g) - 1;
      const rx = Math.ceil(dcx + g);
      pc.set(lx, y, y < a.shoulderY + 6 ? D : S);
      pc.set(rx, y, D);
    }
    pc.set(dcx - 4, a.shoulderY - 2, S); pc.set(dcx - 3, a.shoulderY - 2, M);
    pc.set(dcx + 3, a.shoulderY - 2, S); pc.set(dcx + 2, a.shoulderY - 2, S);
    // bolsos inclinados
    pc.set(24 - hw + 2, a.hipY - 3, D); pc.set(24 - hw + 3, a.hipY - 4, D);
    pc.set(24 + hw - 3, a.hipY - 3, D); pc.set(24 + hw - 4, a.hipY - 4, D);
  } else {
    pc.rect(24 - hw + 2, a.shoulderY - 2, hw * 2 - 4, 2, S); // gola
    pc.rect(24 - hw + 1, a.shoulderY + 3, hw * 2 - 2, 1, S); // pala
    pc.rect(24, a.shoulderY + 4, 1, bottom - a.shoulderY - 5, S); // costura central
  }
  pc.rect(24 - hw, bottom - 1, hw * 2, 1, D); // barra
};

const DENIM_H = 0x46608c;
const DENIM = 0x34466a;
const DENIM_S = 0x26324d;
const DENIM_D = 0x1b2438;

export const paintJeansD: Painter = (pc, c) => {
  const { a, spec } = c;
  const fi = farIndex(a);
  const hw = Math.round(a.torsoHW(a.hipY, spec.ease));
  pc.rect(24 - hw, a.hipY - 1, hw * 2, 4, DENIM);
  pc.rect(24 + hw - 2, a.hipY, 2, 3, DENIM_S);
  a.legs.forEach((l, i) => {
    const far = i === fi;
    const x0 = l.x - (l.x < 24 ? spec.ease : 0);
    const w = l.w + spec.ease;
    const bottom = l.y + l.h - spec.shoeH;
    for (let y = a.hipY + 1; y < bottom; y++) {
      for (let x = x0; x < x0 + w; x++) {
        let t = far ? DENIM_S : DENIM;
        if (!far && x === x0) t = DENIM_H; // luz na frente da coxa/canela
        if (x === x0 + w - 1) t = far ? DENIM_D : DENIM_S;
        pc.set(x, y, t);
      }
    }
    if (!far) pc.set(x0 + 1, a.hipY + Math.round((bottom - a.hipY) * 0.45), DENIM_H); // joelho
    pc.rect(x0, bottom - 2, w, 1, far ? DENIM_D : DENIM_S); // dobra da barra
    pc.rect(x0, bottom - 1, w, 1, DENIM_D);
  });
  pc.rect(24 - hw, a.hipY - 1, hw * 2, 1, DENIM_D); // cós
  pc.set(detailCX(a), a.hipY, DENIM_D); // botão/braguilha
  pc.set(detailCX(a), a.hipY + 1, DENIM_S);
};

/** Tênis em 3/4: bico na direção do olhar (frente), contraforte do calcanhar nas costas. */
function shoeBox(a: Anchors, l: Limb | (Anchors['legs'][number]), legW: number) {
  const t = towardOf(a);
  const bottom = l.y + l.h;
  const toe = a.front ? 2 : 0;
  const x0 = l.x - 1 + (t < 0 ? -toe : 0);
  return { bottom, x0, w: legW + 2 + toe, t };
}

export const paintShoesUpperD: Painter = (pc, c) => {
  const { a, spec } = c;
  const [M, S, D] = spec.tones;
  const fi = farIndex(a);
  a.legs.forEach((l, i) => {
    const { bottom, x0, w, t } = shoeBox(a, l, spec.legs.w);
    const far = i === fi;
    const y0 = bottom - spec.shoeH;
    // cano (mais estreito, do lado do calcanhar) e corpo do tênis
    const collarX = t > 0 ? x0 : x0 + w - (spec.legs.w + 1);
    pc.rect(collarX, y0, spec.legs.w + 1, 1, far ? S : M);
    pc.rect(x0, y0 + 1, w, spec.shoeH - 2, far ? S : M);
    const heelX = t > 0 ? x0 : x0 + w - 1;
    const toeX = t > 0 ? x0 + w - 1 : x0;
    pc.set(heelX, y0 + 1, S);
    pc.set(heelX, y0, D);
    if (a.front) {
      pc.set(collarX + Math.floor((spec.legs.w + 1) / 2), y0, D); // cadarço/língua
      pc.set(toeX, y0 + 1, far ? S : M);
      pc.set(toeX - t, y0 + 1, S); // linha do bico
    } else {
      pc.rect(x0 + 1, y0, w - 2, 1, S); // contraforte
    }
  });
};

export const paintShoesSoleD: Painter = (pc, c) => {
  const { a, spec } = c;
  a.legs.forEach((l) => {
    const { bottom, x0, w, t } = shoeBox(a, l, spec.legs.w);
    pc.rect(x0, bottom - 1, w, 1, 0xede6da);
    pc.set(t > 0 ? x0 : x0 + w - 1, bottom - 1, 0xb9b0a3); // calcanhar em sombra
  });
};

export const paintGlassesD: Painter = (pc, c) => {
  const { a } = c;
  if (!a.front) return;
  const FR = 0x14161c;
  const t = towardOf(a);
  const ey = a.face.eyeY;
  const [near, far] = eyeXs(a);
  // lente próxima com 4 px, distante com 3 (encurtada); haste em direção à orelha
  const lenses: Array<[number, number]> = [[t > 0 ? near - 1 : near - 1, 4], [t > 0 ? far : far - 1, 3]];
  for (const [x0, w] of lenses) {
    pc.rect(x0, ey - 1, w, 3, 0x76ced4, 70);
    for (let x = x0 - 1; x <= x0 + w; x++) { pc.set(x, ey - 2, FR); pc.set(x, ey + 2, FR); }
    for (let y = ey - 1; y <= ey + 1; y++) { pc.set(x0 - 1, y, FR); pc.set(x0 + w, y, FR); }
    pc.set(t > 0 ? x0 : x0 + w - 1, ey - 1, WHITE);
  }
  const [nx, nw] = lenses[0];
  const [fx0] = lenses[1];
  const bridgeA = t > 0 ? nx + nw + 1 : fx0 + 4;
  const bridgeB = t > 0 ? fx0 - 2 : nx - 2;
  for (let x = Math.min(bridgeA, bridgeB); x <= Math.max(bridgeA, bridgeB); x++) pc.set(x, ey - 1, FR);
  const templeX = t > 0 ? nx - 2 : nx + nw + 1;
  pc.set(templeX, ey - 1, FR);
  pc.set(templeX - t, ey - 1, FR);
};
