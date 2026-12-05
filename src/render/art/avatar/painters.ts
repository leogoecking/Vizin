// Pintores procedurais das peças do avatar. Cada pintor desenha UM quadro a
// partir dos pontos de ancoragem do corpo; por isso o mesmo item serve às três
// propostas. Peças com tint são desenhadas em cinza (rampa do corpo);
// peças 'none' usam cores finais.
import { PixelCanvas } from '../pixel';
import type { Anchors, BodySpec } from './bodies';

export interface Ctx {
  spec: BodySpec;
  a: Anchors;
  dir: 'SE' | 'SW' | 'NE' | 'NW';
}
export type Painter = (pc: PixelCanvas, c: Ctx) => void;

const EYE = 0x1d1a22;
const BROW = 0x2a1d18;
const MOUTH = 0x3a1f22;
const WHITE = 0xffffff;

// ---------- utilitários ----------

export function inEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  const dx = (x + 0.5 - cx) / rx;
  const dy = (y + 0.5 - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

export function region(pc: PixelCanvas, test: (x: number, y: number) => boolean, color: (x: number, y: number) => number | null): void {
  for (let y = 0; y < pc.height; y++) {
    for (let x = 0; x < pc.width; x++) {
      if (!test(x, y)) continue;
      const c = color(x, y);
      if (c !== null) pc.set(x, y, c);
    }
  }
}

function rect(pc: PixelCanvas, r: { x: number; y: number; w: number; h: number }, c: number): void {
  pc.rect(Math.round(r.x), Math.round(r.y), r.w, r.h, c);
}

/** Lado da tela "longe da luz" (direita) recebe a sombra. */
function torsoFill(pc: PixelCanvas, c: Ctx, top: number, bottom: number, extra: number, tones: [number, number, number]): void {
  const { a } = c;
  for (let y = top; y < bottom; y++) {
    const hw = Math.round(a.torsoHW(y, extra));
    for (let x = a.torsoCX - hw; x < a.torsoCX + hw; x++) {
      const shadeSide = x >= a.torsoCX + hw - Math.max(2, Math.round(hw * 0.35));
      pc.set(x, y, shadeSide ? tones[1] : tones[0]);
    }
  }
}

/** Máscara do rosto (vista de frente): região que cabelo não deve cobrir. */
export function faceMask(c: Ctx, x: number, y: number, fringe: number): boolean {
  const { a } = c;
  if (!a.front) return false;
  return y > fringe && inEllipse(x, y, a.face.cx, a.face.eyeY + 2, a.head.rx * 0.78, a.head.ry * 0.78);
}

/** Lado do personagem na tela. Frente: direita do personagem = esquerda da tela. */
export function charRightIsScreenLeft(c: Ctx): boolean {
  return c.dir === 'SE' || c.dir === 'SW';
}

// ---------- corpo e rosto ----------

export const paintBody: Painter = (pc, c) => {
  const { a, spec } = c;
  const [M, S] = spec.tones;
  for (const l of a.legs) rect(pc, { ...l, h: l.h }, S);
  a.arms.forEach((r, i) => rect(pc, r, i === (a.mirror ? 1 : 0) ? M : S));
  for (const h of a.hands) rect(pc, h, M);
  torsoFill(pc, c, a.shoulderY, a.hipY + 1, 0, [S, S, S]);
  const nw = spec.neck.w;
  pc.rect(24 - nw / 2, Math.round(a.head.cy + a.head.ry - 2), nw, a.shoulderY - Math.round(a.head.cy + a.head.ry - 2) + 1, S);
  const { cx, cy, rx, ry } = a.head;
  region(pc, (x, y) => inEllipse(x, y, cx, cy, rx, ry), (x, y) => {
    // sombra em meia-lua do lado oposto à luz, em estilos com 3 tons
    if (spec.outline !== 'bold' && inEllipse(x, y, cx + rx * 0.9, cy + ry * 0.5, rx * 0.5, ry * 0.7) && !inEllipse(x, y, cx - 1, cy - 1, rx - 1, ry - 1)) return S;
    return M;
  });
  // orelha: na vista de frente, do lado oposto ao rosto; nas costas, idem
  const earX = a.front ? (a.face.cx > cx ? cx - rx : cx + rx - 2) : (a.mirror ? cx - rx : cx + rx - 2);
  pc.rect(Math.round(earX), Math.round(cy - 1), 2, 3, S);
};

export function paintExpression(expr: string): Painter {
  return (pc, c) => {
    const { a, spec } = c;
    if (!a.front) return;
    const fx = Math.round(a.face.cx);
    const ey = a.face.eyeY;
    const look = a.mirror ? -1 : 1; // olhar para o lado da direção
    const e1 = fx - Math.round(a.head.rx * 0.38) - (look < 0 ? 1 : 0);
    const e2 = fx + Math.round(a.head.rx * 0.38) - (look < 0 ? 1 : 0);
    const surprised = expr === 'surprised';
    const happy = expr === 'happy';
    if (spec.eyes === 'big') {
      const h = surprised ? 4 : 3;
      for (const ex of [e1, e2]) {
        if (happy) {
          // olhos fechados sorrindo: arco
          pc.set(ex - 1, ey + 1, EYE); pc.set(ex, ey, EYE); pc.set(ex + 1, ey + 1, EYE);
        } else {
          pc.rect(ex, ey - (surprised ? 1 : 0), 2, h, EYE);
          pc.set(ex + (look > 0 ? 1 : 0), ey - (surprised ? 1 : 0), WHITE);
        }
        pc.rect(ex - (look > 0 ? 0 : 1), ey - 3 - (surprised ? 1 : 0), 3, 1, BROW);
      }
      pc.rect(e1 - 2, ey + 3, 2, 1, 0xe88b80, 140); // bochecha
      pc.rect(e2 + 2, ey + 3, 2, 1, 0xe88b80, 140);
      const my = ey + 5;
      if (happy) { pc.rect(fx - 1, my, 4, 1, MOUTH); pc.set(fx - 2, my - 1, MOUTH); pc.set(fx + 3, my - 1, MOUTH); pc.rect(fx, my + 1, 2, 1, 0xb5525a); }
      else if (surprised) { pc.rect(fx, my, 2, 2, MOUTH); }
      else pc.rect(fx, my, 3, 1, MOUTH);
    } else if (spec.eyes === 'small') {
      for (const ex of [e1, e2]) {
        if (happy) { pc.set(ex - 1, ey, EYE); pc.set(ex, ey - 1, EYE); pc.set(ex + 1, ey, EYE); }
        else {
          pc.rect(ex, ey - (surprised ? 1 : 0), 1, surprised ? 3 : 2, EYE);
          pc.set(ex + look, ey - 1 - (surprised ? 1 : 0), EYE); // cílio
          pc.set(ex + look, ey, WHITE); // esclera: contraste em peles escuras
        }
        pc.rect(ex - 1, ey - 3 - (surprised ? 1 : 0), 2, 1, BROW);
      }
      const my = ey + 4;
      if (happy) { pc.rect(fx - 1, my, 3, 1, MOUTH); pc.set(fx - 2, my - 1, MOUTH); pc.set(fx + 2, my - 1, MOUTH); }
      else if (surprised) pc.rect(fx, my, 1, 2, MOUTH);
      else pc.rect(fx, my, 2, 1, 0x7a3b42);
    } else {
      for (const [i, ex] of [e1, e2].entries()) {
        if (happy) { pc.rect(ex - 1, ey, 3, 1, EYE); pc.set(ex - 1, ey + 1, EYE); pc.set(ex + 1, ey + 1, EYE); }
        else {
          pc.rect(ex - 1, ey - (surprised ? 1 : 0), 2, surprised ? 3 : 2, EYE);
          pc.set(look > 0 ? ex : ex - 1, ey - (surprised ? 1 : 0), WHITE); // brilho: contraste em peles escuras
        }
        // sobrancelhas grossas, anguladas
        const by = ey - 3 - (surprised ? 2 : 0);
        pc.rect(ex - 2, by + (i === 0 ? 0 : 0), 4, 1, BROW);
        if (!surprised) pc.set(i === 0 ? ex + 1 : ex - 2, by + 1, BROW);
      }
      const my = ey + 4;
      if (happy) { pc.rect(fx - 2, my, 5, 2, MOUTH); pc.rect(fx - 1, my + 1, 3, 1, 0xb5525a); }
      else if (surprised) pc.rect(fx - 1, my, 3, 3, MOUTH);
      else pc.rect(fx - 1, my, 4, 1, MOUTH);
    }
  };
}

// ---------- cabelo ----------

/** Distância da franja até a linha dos olhos (rostos expressivos têm sobrancelha mais alta). */
function fringeOffset(spec: BodySpec): number {
  return spec.eyes === 'big' || spec.eyes === 'expressive' ? 4 : 3;
}

/** Rampa de cabelo da proposta D: brilho, base, sombra, sombra profunda. */
export const HAIR_RAMP_D = [0xffffff, 0xd6d6d6, 0xa6a6a6, 0x767676] as const;

/** Sombreamento refinado (D): luz de cima/esquerda, faixa de brilho na coroa, mechas ou cachos. */
function hairToneRefined(c: Ctx, x: number, y: number, curly: boolean): number {
  const [H, B, S, Dp] = HAIR_RAMP_D;
  const { cx, cy, rx, ry } = c.a.head;
  const u = (x + 0.5 - cx) / rx;
  const v = (y + 0.5 - cy) / ry;
  let tone: number = B;
  if (u > 0.4 || v > 0.35) tone = S;
  if (u > 0.8 && v > -0.1) tone = Dp;
  const darker = (t: number) => (t === H ? B : t === B ? S : Dp);
  if (curly) {
    // cachos: células 3×3 em quincôncio, brilho no canto superior esquerdo e sombra no inferior direito
    const row = Math.floor(y / 3);
    const lx = (((x + (row % 2) * 1.5) % 3) + 3) % 3;
    const ly = ((y % 3) + 3) % 3;
    if (lx < 1 && ly < 1) return tone === B ? H : B;
    if (lx >= 2 && ly >= 2) return darker(tone);
    return tone;
  }
  if ((u + 0.25) ** 2 / 0.3 + (v + 0.6) ** 2 / 0.05 <= 1) tone = H; // faixa de brilho
  if ((((x * 2 - y) % 5) + 5) % 5 === 0 && v < 0.5) tone = darker(tone); // mechas
  return tone;
}

/** Tom de cabelo de uma proposta (usado também pelos pintores refinados). */
export function hairToneOf(c: Ctx, x: number, y: number, curly = false): number {
  return hairColorAt(c, x, y, curly);
}

function hairColorAt(c: Ctx, x: number, y: number, curly = false): number {
  if (c.spec.refined) return hairToneRefined(c, x, y, curly);
  const [M, S, D] = c.spec.tones;
  const { cx, cy, rx } = c.a.head;
  if (x > cx + rx * 0.45) return S;
  if (c.spec.outline !== 'bold' && (x + y) % 7 === 0 && y < cy) return D; // mechas
  if (y < cy - c.a.head.ry * 0.7 && x < cx) return 0xffffff; // brilho
  return M;
}

export const hairShortRegion = (c: Ctx) => (x: number, y: number) => {
  const { a } = c;
  const { cx, cy, rx, ry } = a.head;
  if (!inEllipse(x, y, cx, cy - 1, rx + 1, ry + 1)) return false;
  if (!a.front) return y <= cy + ry * 0.55;
  const fringe = a.face.eyeY - fringeOffset(c.spec);
  // lado oposto ao rosto (nuca/lateral) desce mais
  // (limite recuado: com o contorno, precisa sobrar pele antes do olho mais distante)
  const farSide = a.face.cx > cx ? x < cx - rx * 0.62 : x >= cx + rx * 0.62;
  if (farSide) return y <= cy + ry * 0.35;
  return y <= fringe && !(y === fringe && (x % 3 === 0));
};

export const paintHairShort: Painter = (pc, c) => region(pc, hairShortRegion(c), (x, y) => hairColorAt(c, x, y));

export const paintHairShortUnderHat: Painter = (pc, c) => {
  const test = hairShortRegion(c);
  region(pc, (x, y) => test(x, y) && y > c.a.capY, (x, y) => hairColorAt(c, x, y));
};

export function curlyBlob(c: Ctx, x: number, y: number): boolean {
  const { cx, cy, rx, ry } = c.a.head;
  const ox = c.a.front ? (c.a.face.cx > cx ? -1 : 1) : 0;
  // volume proporcional à cabeça (cabe no quadro em todas as propostas)
  const ccy = cy - ry * 0.15;
  if (inEllipse(x, y, cx + ox, ccy, rx * 1.35, ry * 1.2)) return true;
  // contorno ondulado: pequenos círculos ao redor
  const br = Math.max(1.8, rx * 0.24);
  for (let k = 0; k < 9; k++) {
    const t = Math.PI * (0.95 + k * 0.14);
    const bx = cx + ox + Math.cos(t) * rx * 1.3;
    const by = ccy + Math.sin(t) * ry * 1.1;
    if (inEllipse(x, y, bx, by, br, br)) return true;
  }
  return false;
}

export const paintHairCurlyFront: Painter = (pc, c) => {
  const { a } = c;
  const fringe = a.face.eyeY - fringeOffset(c.spec);
  region(pc, (x, y) => curlyBlob(c, x, y) && !faceMask(c, x, y, fringe) && y <= a.head.cy + a.head.ry * (a.front ? 0.45 : 0.8),
    (x, y) => (c.spec.refined ? hairColorAt(c, x, y, true) : (x * 3 + y * 5) % 11 === 0 ? c.spec.tones[1] : hairColorAt(c, x, y)));
};

export const paintHairCurlyBack: Painter = (pc, c) => {
  if (!c.a.front) return;
  const { cx, cy, rx, ry } = c.a.head;
  const ox = c.a.face.cx > cx ? -1 : 1;
  region(pc, (x, y) => inEllipse(x, y, cx + ox, cy + 1, rx * 1.35, ry * 1.15), () => (c.spec.refined ? HAIR_RAMP_D[3] : c.spec.tones[2]));
};

export const paintHairCurlyUnderHat: Painter = (pc, c) => {
  const { a } = c;
  // sob o boné o cabelo só aparece nas laterais e na nuca: a testa fica livre
  const fringe = a.capY;
  region(pc, (x, y) => curlyBlob(c, x, y) && y > a.capY && !faceMask(c, x, y, fringe) && y <= a.head.cy + a.head.ry * (a.front ? 0.45 : 0.8),
    (x, y) => hairColorAt(c, x, y, true));
};

/** Assimétrico: risca do lado esquerdo do personagem, franja caindo para a direita dele. */
export const paintHairSidepartFront: Painter = (pc, c) => {
  const { a } = c;
  const { cx, cy, rx, ry } = a.head;
  const rightOnLeft = charRightIsScreenLeft(c);
  const fringeBase = a.face.eyeY - fringeOffset(c.spec);
  const partX = a.front ? (rightOnLeft ? cx + rx * 0.35 : cx - rx * 0.35) : (rightOnLeft ? cx + rx * 0.35 : cx - rx * 0.35);
  region(pc, (x, y) => {
    const crown = inEllipse(x, y, cx, cy - 1, rx + 1.5, ry + 1);
    const curtain = y >= cy - 2 && y <= a.shoulderY + 1 && (x < cx - rx + 2.5 || x >= cx + rx - 2.5) && x >= cx - rx - 2 && x < cx + rx + 2;
    if (!crown && !curtain) return false;
    if (!a.front) return true;
    // franja em diagonal: mais baixa do lado direito do personagem
    const tSide = rightOnLeft ? (cx + rx - x) / (2 * rx) : (x - (cx - rx)) / (2 * rx);
    const fringe = fringeBase + Math.round(tSide * 4) - 1;
    return !(y > fringe && inEllipse(x, y, a.face.cx, a.face.eyeY + 2, rx * 0.8, ry * 0.8));
  }, (x, y) => (Math.abs(x + 0.5 - partX) < 0.6 && y < cy - ry * 0.3 ? c.spec.tones[2] : hairColorAt(c, x, y)));
};

export const paintHairSidepartBack: Painter = (pc, c) => {
  const { a } = c;
  const { cx, cy, rx } = a.head;
  const [, S, D] = c.spec.tones;
  if (a.front) {
    region(pc, (x, y) => y >= cy && y <= a.shoulderY + 3 && x >= cx - rx - 1 && x < cx + rx + 1, () => D);
    return;
  }
  // nas costas o cabelo cobre o tronco; a ponta é mais longa do lado direito do personagem (direita da tela)
  region(pc, (x, y) => {
    const longer = !charRightIsScreenLeft(c) ? x >= cx : x < cx;
    const bottom = a.shoulderY + (longer ? 6 : 3);
    return y >= cy && y <= bottom && x >= cx - rx - 1 && x < cx + rx + 1;
  }, (x) => (x >= cx + rx - 2 ? S : 0xffffff));
};

// ---------- roupas ----------

function sleeves(pc: PixelCanvas, c: Ctx, len: 'long' | 'short', tones: [number, number, number], ease = 0): void {
  const { a } = c;
  a.arms.forEach((r, i) => {
    const h = len === 'long' ? r.h : Math.ceil(r.h * 0.4);
    const shade = i === (a.mirror ? 0 : 1);
    pc.rect(r.x - (i === 0 ? ease : 0), r.y - 1, r.w + ease, h + 1, shade ? tones[1] : tones[0]);
    if (len === 'long') pc.rect(r.x - (i === 0 ? ease : 0), r.y + h - 1, r.w + ease, 1, tones[2]);
  });
}

export const paintHoodie: Painter = (pc, c) => {
  const { a, spec } = c;
  const t = spec.tones;
  const e = spec.ease + 1;
  torsoFill(pc, c, a.shoulderY - 1, a.hipY + 2 + spec.ease, e, t);
  sleeves(pc, c, 'long', t, spec.ease);
  const hw = Math.round(a.torsoHW(a.shoulderY, e));
  if (a.front) {
    pc.rect(24 - hw + 2, a.shoulderY - 2, hw * 2 - 4, 3, t[1]); // capuz dobrado
    pc.set(22, a.shoulderY + 1, t[2]); pc.set(22, a.shoulderY + 2, t[2]); // cordões
    pc.set(26, a.shoulderY + 1, t[2]); pc.set(26, a.shoulderY + 2, t[2]);
    const pw = Math.round(a.torsoHW(a.hipY - 4, 0) * 1.2);
    pc.rect(24 - pw, a.hipY - 5, pw * 2, 4, t[1]); // bolso
    if (spec.outline === 'bold') pc.rect(24 - pw, a.hipY - 5, pw * 2, 1, t[2]);
  } else {
    pc.rect(24 - hw + 3, a.shoulderY - 2, hw * 2 - 6, 8, t[1]); // capuz nas costas
    pc.rect(24 - hw + 4, a.shoulderY + 6, hw * 2 - 8, 1, t[2]);
  }
  pc.rect(24 - hw, a.hipY + 1 + spec.ease, hw * 2, 1, t[2]); // barra
};

export const paintJacketInner: Painter = (pc, c) => {
  const { a, spec } = c;
  if (!a.front) return;
  torsoFill(pc, c, a.shoulderY - 1, a.hipY + 1, spec.ease, spec.tones);
  pc.rect(22, a.shoulderY - 1, 4, 1, spec.tones[2]); // gola
};

export const paintJacketShell: Painter = (pc, c) => {
  const { a, spec } = c;
  const t = spec.tones;
  const e = spec.ease + 1;
  const open = Math.max(2, Math.round(spec.shoulderHW * 0.35));
  for (let y = a.shoulderY - 1; y < a.hipY + 2 + spec.ease; y++) {
    const hw = Math.round(a.torsoHW(y, e));
    const gap = a.front ? open + Math.round(((y - a.shoulderY) / (a.hipY - a.shoulderY)) * 1) : 0;
    for (let x = 24 - hw; x < 24 + hw; x++) {
      if (a.front && Math.abs(x + 0.5 - 24) < gap) continue;
      const lapel = a.front && Math.abs(Math.abs(x + 0.5 - 24) - gap) < 1 && y < a.shoulderY + 6;
      pc.set(x, y, lapel ? t[2] : x >= 24 + hw - Math.max(2, Math.round(hw * 0.35)) ? t[1] : t[0]);
    }
  }
  sleeves(pc, c, 'long', t, spec.ease);
  if (!a.front) {
    const hw = Math.round(a.torsoHW(a.shoulderY, e));
    pc.rect(24 - hw + 2, a.shoulderY - 1, hw * 2 - 4, 2, t[1]); // gola nas costas
  }
};

const DENIM = 0x34466a;
const DENIM_S = 0x26324d;
const DENIM_D = 0x1b2438;

export const paintJeans: Painter = (pc, c) => {
  const { a, spec } = c;
  const hw = Math.round(a.torsoHW(a.hipY, spec.ease));
  pc.rect(24 - hw, a.hipY - 1, hw * 2, 4, DENIM);
  a.legs.forEach((l, i) => {
    const bottom = l.y + l.h - spec.shoeH;
    pc.rect(l.x - (spec.ease ? 1 : 0), a.hipY + 1, l.w + (spec.ease ? 1 : 0), bottom - a.hipY - 1, i === (a.mirror ? 0 : 1) ? DENIM_S : DENIM);
    pc.rect(l.x - (spec.ease ? 1 : 0), bottom - 1, l.w + (spec.ease ? 1 : 0), 1, DENIM_D); // barra
  });
  pc.rect(24 - hw, a.hipY - 1, hw * 2, 1, DENIM_D); // cós
};

export const paintSkirt: Painter = (pc, c) => {
  const { a, spec } = c;
  const t = spec.tones;
  const legLen = a.footY - a.hipY;
  const len = Math.round(legLen * 0.48);
  for (let y = a.hipY - 1; y < a.hipY + len; y++) {
    const k = (y - a.hipY) / len;
    const hw = Math.round(a.torsoHW(a.hipY, spec.ease) + k * 3);
    for (let x = 24 - hw; x < 24 + hw; x++) {
      const pleat = (x - (24 - hw)) % 3 === 2 && y > a.hipY + 1;
      pc.set(x, y, pleat ? t[2] : x >= 24 + hw - 2 ? t[1] : t[0]);
    }
  }
  const hw = Math.round(a.torsoHW(a.hipY, spec.ease));
  pc.rect(24 - hw, a.hipY - 1, hw * 2, 1, t[2]);
};

export const paintShoesUpper: Painter = (pc, c) => {
  const { a, spec } = c;
  const toward = a.mirror ? -1 : 1;
  a.legs.forEach((l) => {
    const bottom = l.y + l.h;
    const x0 = l.x - 1 + (a.front ? (toward > 0 ? 0 : -1) : 0);
    pc.rect(x0, bottom - spec.shoeH, l.w + 2, spec.shoeH - 1, spec.tones[0]);
    pc.rect(x0 + (toward > 0 ? l.w + 1 : 0), bottom - spec.shoeH + 1, 1, spec.shoeH - 2, spec.tones[1]);
  });
};

export const paintShoesSole: Painter = (pc, c) => {
  const { a } = c;
  const toward = a.mirror ? -1 : 1;
  a.legs.forEach((l) => {
    const bottom = l.y + l.h;
    const x0 = l.x - 1 + (a.front ? (toward > 0 ? 0 : -1) : 0);
    pc.rect(x0, bottom - 1, c.spec.legs.w + 2, 1, 0xede6da);
  });
};

// ---------- acessórios ----------

export const paintCapCrown: Painter = (pc, c) => {
  const { a, spec } = c;
  const { cx, cy, rx, ry } = a.head;
  region(pc, (x, y) => inEllipse(x, y, cx, cy - 1.5, rx + 1.2, ry + 1) && y <= a.capY, (x, y) =>
    y === a.capY ? spec.tones[2] : x > cx + rx * 0.4 ? spec.tones[1] : spec.tones[0]);
  if (!a.front) pc.rect(Math.round(cx) - 2, a.capY - 2, 4, 2, spec.tones[2]); // regulagem
  else pc.set(Math.round(cx), Math.round(cy - ry - 1), spec.tones[2]); // botão
};

export const paintCapVisor: Painter = (pc, c) => {
  const { a, spec } = c;
  if (!a.front) return;
  const toward = a.mirror ? -1 : 1;
  // em 3/4 a aba se projeta para o lado do olhar, saindo da silhueta da cabeça
  const vx = a.face.cx + toward * a.head.rx * 0.55;
  region(pc, (x, y) => inEllipse(x, y, vx, a.capY + 0.5, a.head.rx * 0.62, 1.7) && y >= a.capY, (x) =>
    (toward > 0 ? x > vx + 1 : x < vx - 1) ? spec.tones[1] : spec.tones[0]);
};

export const paintGlasses: Painter = (pc, c) => {
  const { a } = c;
  if (!a.front) return;
  const FR = 0x14161c;
  const look = a.mirror ? -1 : 1;
  const fx = Math.round(a.face.cx);
  const ey = a.face.eyeY;
  const off = Math.round(a.head.rx * 0.38);
  const w = c.spec.eyes === 'small' ? 3 : 4;
  for (const ex of [fx - off - (look < 0 ? 1 : 0), fx + off - (look < 0 ? 1 : 0)]) {
    const x0 = ex - Math.floor(w / 2) + (c.spec.eyes === 'small' ? 0 : 1) - 1;
    pc.rect(x0, ey - 1, w, 3, 0x76ced4, 70);
    for (let x = x0 - 1; x <= x0 + w; x++) { pc.set(x, ey - 2, FR); pc.set(x, ey + 2, FR); }
    pc.set(x0 - 1, ey - 1, FR); pc.set(x0 - 1, ey, FR); pc.set(x0 - 1, ey + 1, FR);
    pc.set(x0 + w, ey - 1, FR); pc.set(x0 + w, ey, FR); pc.set(x0 + w, ey + 1, FR);
    pc.set(x0, ey - 1, WHITE);
  }
  pc.rect(fx - 1, ey - 1, 2, 1, FR); // ponte
};

export const paintBackpackPack: Painter = (pc, c) => {
  const { a, spec } = c;
  const t = spec.tones;
  const hw = Math.round(a.torsoHW(a.shoulderY + 4, spec.ease)) + (a.front ? 2 : 0);
  const top = a.shoulderY + (a.front ? -1 : 1);
  const bottom = a.hipY - (a.front ? 0 : 1);
  pc.rect(24 - hw, top, hw * 2, bottom - top, t[1]);
  if (!a.front) {
    pc.rect(24 - hw, top, hw * 2, bottom - top, t[0]);
    pc.rect(24 + hw - 2, top, 2, bottom - top, t[1]);
    pc.rect(24 - hw + 2, bottom - 6, hw * 2 - 4, 4, t[1]); // bolso
    pc.rect(24 - hw, top + 3, hw * 2, 1, t[2]); // aba
  }
};

export const paintBackpackStraps: Painter = (pc, c) => {
  const { a } = c;
  if (!a.front) return;
  const hw = Math.round(a.torsoHW(a.shoulderY + 2, c.spec.ease));
  for (const x of [24 - hw + 1, 24 + hw - 3]) pc.rect(x, a.shoulderY - 1, 2, Math.round((a.hipY - a.shoulderY) * 0.6), c.spec.tones[0]);
};

/** Assimétrico: alça do ombro direito do personagem até o quadril esquerdo; bolsa no quadril esquerdo. */
export const paintCrossbody: Painter = (pc, c) => {
  const { a, spec } = c;
  const t = spec.tones;
  const hwS = Math.round(a.torsoHW(a.shoulderY, spec.ease));
  const hwH = Math.round(a.torsoHW(a.hipY - 3, spec.ease));
  // a alça sai do ombro direito do personagem: à esquerda da tela na frente, à direita nas costas
  const startLeft = charRightIsScreenLeft(c);
  const x0 = startLeft ? 24 - hwS + 1 : 24 + hwS - 2;
  const x1 = startLeft ? 24 + hwH - 1 : 24 - hwH;
  const y0 = a.shoulderY - 1;
  const y1 = a.hipY - 4;
  const n = y1 - y0;
  for (let i = 0; i <= n; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / n);
    pc.set(x, y0 + i, t[1]);
    pc.set(x + 1, y0 + i, t[1]);
  }
  const bw = Math.max(6, Math.round(spec.shoulderHW * 0.8));
  const bx = startLeft ? x1 - 2 : x1 - bw + 3;
  pc.rect(bx, y1 - 1, bw, 6, t[0]);
  pc.rect(bx, y1 - 1, bw, 2, t[1]); // aba
  pc.set(bx + Math.floor(bw / 2), y1 + 1, t[2]); // fecho
};
