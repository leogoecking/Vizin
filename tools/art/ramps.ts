// Gera as rampas das paletas indexadas com deslocamento de matiz.
// Saída versionada em assets/avatar/palettes.json (pode ser ajustada à mão depois).
// Regra: luz puxa para o amarelo quente, sombra para o vermelho (pele), magenta
// (cabelo) ou azul-violeta (roupas); o cabelo ganha um degrau de rim light frio.

type HSL = [number, number, number];

function toHSL(hex: string): HSL {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function toHex([h, s, l]: HSL): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const v = (t: number) => Math.round(Math.min(1, Math.max(0, t + m)) * 255).toString(16).padStart(2, '0');
  return `#${v(r)}${v(g)}${v(b)}`.toUpperCase();
}

/** Gira o matiz `amount` graus na direção mais curta até `target`. */
function toward(h: number, target: number, amount: number): number {
  let d = ((target - h + 540) % 360) - 180;
  if (Math.abs(d) < amount) return target;
  return (h + Math.sign(d) * amount + 360) % 360;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`.toUpperCase();
}

export function ramp(base: string, kind: 'skin' | 'hair' | 'clothing'): string[] {
  const [h, s, l] = toHSL(base);
  const shadowHue = kind === 'skin' ? 355 : kind === 'hair' ? 330 : 255;
  const dark = l < 0.25;
  const hi: HSL = [toward(h, 48, 10), clamp(s * 0.95, 0, 1), clamp(l + (dark ? 0.1 : 0.11), 0, 0.96)];
  // Cores escuras ganham saturação na sombra (evita o "barro"); claras/pastel perdem um
  // pouco (em HSL, saturar um pastel ao escurecer gera neon: lima -> verde puro).
  const satSh = dark ? clamp(s * 1.08 + 0.03, 0, 1) : clamp(s * 0.9, 0, 0.72);
  const satDp = dark ? clamp(s * 1.12 + 0.05, 0, 1) : clamp(s * 0.82, 0, 0.62);
  const sh: HSL = [toward(h, shadowHue, 9), satSh, clamp(l - (dark ? 0.06 : 0.14), 0.03, 1)];
  const dp: HSL = [toward(h, shadowHue, 18), satDp, clamp(l - (dark ? 0.11 : 0.27), 0.02, 1)];
  const out = [toHex(hi), base.toUpperCase(), toHex(sh), toHex(dp)];
  if (kind === 'hair') {
    // rim light frio: separa a silhueta de cabelos escuros do fundo noturno
    out.push(mix(base, '#9FB6E0', l < 0.3 ? 0.42 : 0.3));
  }
  return out;
}
