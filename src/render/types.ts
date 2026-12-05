// Contrato entre o jogo e qualquer renderizador. O main só conhece isto;
// trocar PixiJS por outro motor significa implementar esta interface.
import type { Vec2 } from '../core/iso';
import type { World } from '../core/world';

export interface DebugFlags {
  footprints: boolean;
  paths: boolean;
  lighting: boolean;
  /** Avatares com luz própria calculada e piso mínimo de legibilidade. */
  legibility: boolean;
}

export interface RenderStats {
  syncMs: number; // atualizar sprites, ordenar profundidade
  lightMs: number; // mapa de luz + passe emissivo (CPU de submissão)
  drawMs: number; // CPU do render principal
  zoom: number; // pixels de tela (dispositivo) por pixel de mundo
  dpr: number;
  backend: string;
}

export interface WorldRenderer {
  readonly canvas: HTMLCanvasElement;
  /** Coordenadas de cliente (CSS) -> tile da grade. */
  pickTile(clientX: number, clientY: number): Vec2;
  zoomBy(steps: number): void;
  setHover(tile: Vec2 | null): void;
  readonly debug: DebugFlags;
  /** Sincroniza o estado do mundo e desenha um quadro. */
  render(world: World, dt: number): void;
  readonly stats: RenderStats;
  /** Cor ambiente do mapa de luz (multiplicação). */
  readonly ambient: number;
  setAmbient(color: number): void;
  /** Móvel interativo sob o ponteiro (salas declarativas); null se nenhum. */
  pickFurniture(clientX: number, clientY: number): string | null;
  setHighlight(id: string | null): void;
  /** Grade (+ altura em px de mundo) -> coordenadas de cliente, para rótulos DOM. */
  toClient(gx: number, gy: number, z?: number): Vec2;
}
