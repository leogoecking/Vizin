// Monta a sala da P1.0 (A Resenha) com o mesmo conteúdo do cliente. Usado pelo RoomDO e pelos testes.
import { buildRoom } from '../../../src/world/room';
import { sanitizeLook } from '../../../src/avatar/persistence';
import { defaultLook } from '../../../src/avatar/looks';
import { CONTENT_HASH, MP_FURNITURE, MP_ROOM, MP_ROOM_ID, ROOM_CAPACITY } from '../../../src/net/content';
import { RoomCore, type Host } from './core';
import { makeChatFilter } from './chat-filter';

export const scene = buildRoom(MP_ROOM, MP_FURNITURE);

export function lookTools(): Pick<Host, 'sanitizeLook' | 'defaultLook'> {
  return { sanitizeLook: (raw) => sanitizeLook(raw).look, defaultLook: () => defaultLook() };
}

/** Capacidade efetiva: 25 por padrão; valores de 1 a 30 aceitos (PRD §escopo: até 30 por instância). */
export function roomCapacity(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 30 ? n : ROOM_CAPACITY;
}

/** `chatTerms`: lista de termos graves (CHAT_FILTER_TERMS; vazia = sem filtro até a aprovação 👤). */
export function createRoom(host: Host, opts: { probes: boolean; capacity?: number; chatTerms?: string }): RoomCore {
  return new RoomCore(host, scene, {
    roomId: MP_ROOM_ID, roomVersion: 1, contentHash: CONTENT_HASH,
    capacity: opts.capacity ?? ROOM_CAPACITY, probes: opts.probes, chatFilter: makeChatFilter(opts.chatTerms),
  });
}
