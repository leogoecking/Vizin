// Looks prontos do catálogo de produção: padrão e aleatório (sempre compatíveis). Puro.
import { catalog as production, equip } from './outfit';
import type { Catalog, Look, Slot } from './types';

export const OPTIONAL_SLOTS: Slot[] = ['head', 'face', 'torso', 'back'];

export function defaultLook(c: Catalog = production): Look {
  const body = c.bodies[0];
  let look: Look = { body: body.id, skin: c.palettes.skin[4], hairColor: c.palettes.hair[1], expression: body.expressions[0], items: {} };
  for (const slot of c.requiredSlots ?? []) {
    const first = c.items.find((i) => i.slot === slot && i.bodies.includes(body.id));
    if (first) look = equip(look, first.id, c).look;
  }
  return look;
}

/** Look aleatório e válido: tenta itens opcionais e descarta os incompatíveis. */
export function randomLook(rand: () => number, c: Catalog = production, body = c.bodies[0].id): Look {
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
  const of = (slot: Slot) => c.items.filter((i) => i.slot === slot && i.bodies.includes(body));
  const b = c.bodies.find((x) => x.id === body)!;
  let look: Look = { body, skin: pick(c.palettes.skin), hairColor: pick(c.palettes.hair), expression: pick(b.expressions), items: {} };
  for (const slot of c.requiredSlots ?? ['hair', 'top', 'bottom', 'shoes']) {
    const opts = of(slot);
    if (opts.length) look = equip(look, pick(opts).id, c).look;
  }
  for (const slot of OPTIONAL_SLOTS) {
    const opts = of(slot);
    if (opts.length && rand() < 0.35) look = equip(look, pick(opts).id, c).look; // incompatível: equip não altera
  }
  for (const eq of Object.values(look.items)) {
    if (!eq?.colors) continue;
    const it = c.items.find((i) => i.id === eq.id)!;
    for (const ch of ['primary', 'secondary'] as const) {
      const def = it.colors?.[ch];
      if (def && eq.colors[ch]) eq.colors[ch] = pick(c.palettes[def.palette]);
    }
  }
  return look;
}
