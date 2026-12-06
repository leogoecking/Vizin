// Conteúdo compartilhado entre cliente e servidor (P1.0): a sala, o catálogo de
// cenário e o catálogo de avatar entram no mesmo bundle dos dois lados. O hash vai
// no hello: catálogos divergentes fariam o servidor recusar aparências válidas.
import furniture from '../../assets/world/furniture.json';
import resenha from '../../assets/world/rooms/a-resenha.json';
import avatarCatalog from '../../assets/avatar/catalog.json';
import type { FurnitureCatalog, RoomDef } from '../world/types';
import { shortHash } from './protocol';

export const MP_ROOM = resenha as unknown as RoomDef;
export const MP_FURNITURE = furniture as unknown as FurnitureCatalog;
/** Hash do conteúdo que afeta regras e aparências. */
export const CONTENT_HASH = shortHash(JSON.stringify(avatarCatalog) + JSON.stringify(furniture) + JSON.stringify(resenha));
/** Sala lógica e instância (P1.0: uma instância). */
export const MP_ROOM_ID = 'a-resenha';
export const ROOM_CAPACITY = 25;
