// Pontos de interação (P0.4), lógica pura: quais ações um móvel oferece, qual ação
// está ao alcance do jogador e para onde ele deve olhar. Os sistemas por trás das
// ações (pedir, jogar…) ainda não existem: a UI só anuncia "em breve". Sentar existe desde a
// P1.5a (ocupação autoritativa no multiplayer; local no offline).
import { directionFromVector, type Direction } from '../core/direction';
import { tileCenter, type Vec2 } from '../core/iso';
import type { SeatPose } from '../core/world';
import type { RoomScene } from './room';
import type { InteractionKind, Tile } from './types';

export interface Action {
  furniture: string;
  kind: InteractionKind;
  label: string;
  /** Tile onde o avatar fica para agir. */
  access: Tile;
  /** Centro do móvel (para onde o avatar olha). */
  target: Vec2;
  /** Assento (só `kind: 'sit'`): id da sala, ex. "sofa-lounge#1". */
  seat?: string;
}

/** Rótulos de sentar e levantar (P1.5a; pose definitiva desde a P1.5b). */
export const SIT_LABEL = 'Sentar';
export const STAND_LABEL = 'Levantar';

/** Geometria de desenho de um assento da sala, ou undefined se não existir. */
export function seatPose(scene: RoomScene, id: string): SeatPose | undefined {
  const s = scene.seats.find((x) => x.id === id);
  if (!s) return undefined;
  return {
    id: s.id, at: tileCenter(s.tile[0], s.tile[1]), access: tileCenter(s.access[0], s.access[1]), dir: s.facing as Direction,
    furniture: s.furniture, hip: { x: s.hip[0], y: s.hip[1] }, height: s.height, pose: s.pose,
  };
}

/** Ações de um móvel: interações declaradas + assentos ("Sentar"). */
export function actionsOf(scene: RoomScene, furnitureId: string): Action[] {
  const f = scene.furniture.find((o) => o.id === furnitureId);
  if (!f) return [];
  const target = { x: f.x + Math.max(f.w, 0.01) / 2, y: f.y + Math.max(f.h, 0.01) / 2 };
  const out: Action[] = scene.interactions.filter((i) => i.furniture === f.id).map((i) => ({ furniture: f.id, kind: i.kind, label: i.label, access: i.access, target }));
  for (const s of scene.seats.filter((x) => x.furniture === f.id)) {
    out.push({ furniture: f.id, kind: 'sit', label: SIT_LABEL, access: s.access, target: { x: s.tile[0] + 0.5, y: s.tile[1] + 0.5 }, seat: s.id });
  }
  return out;
}

/** Todas as ações da sala (para o mapa de áreas e testes). */
export function allActions(scene: RoomScene): Action[] {
  return scene.furniture.flatMap((f) => actionsOf(scene, f.id));
}

/** Ação cujo tile de acesso está sob o avatar (pés a até `reach` tiles do centro do acesso). */
export function actionAt(scene: RoomScene, pos: Vec2, reach = 0.6): Action | null {
  let best: Action | null = null;
  let bestD = Infinity;
  for (const a of allActions(scene)) {
    const d = Math.hypot(pos.x - (a.access[0] + 0.5), pos.y - (a.access[1] + 0.5));
    // entre ações no mesmo acesso, prefere a interação declarada ao assento genérico
    const score = d + (a.kind === 'sit' ? 0.01 : 0);
    if (d <= reach && score < bestD) { best = a; bestD = score; }
  }
  return best;
}

/** Ação de um móvel mais perto do avatar (para o clique). */
export function nearestActionOf(scene: RoomScene, furnitureId: string, from: Vec2): Action | null {
  const list = actionsOf(scene, furnitureId);
  let best: Action | null = null;
  let bestD = Infinity;
  for (const a of list) {
    const d = Math.hypot(from.x - (a.access[0] + 0.5), from.y - (a.access[1] + 0.5)) + (a.kind === 'sit' ? 0.25 : 0);
    if (d < bestD) { best = a; bestD = d; }
  }
  return best;
}

/** Direção para encarar o alvo a partir da posição do avatar. */
export function faceToward(from: Vec2, target: Vec2, fallback: Direction): Direction {
  return directionFromVector(target.x - from.x, target.y - from.y, fallback);
}
