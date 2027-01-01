export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;

export interface ZoomInput {
  viewportWidth: number;
  viewportHeight: number;
  boundsWidth: number;
  boundsHeight: number;
  dpr: number;
  maxZoom?: number;
}

export function clampZoom(zoom: number, maxZoom = MAX_ZOOM): number {
  return Math.max(MIN_ZOOM, Math.min(maxZoom, Math.round(zoom)));
}

/**
 * Zoom inicial em pixels inteiros de dispositivo (escala CSS = zoom / dpr), preservando pixel art nítida.
 * - Viewports estreitos (< 640 px): mantém escala legível ~1× CSS (respeitando DPR em telas HiDPI).
 * - Desktop (>= 640 px): tende a preencher o viewport sem margens escuras amplas, com teto vertical
 *   confortável (~55% da altura da sala visível) para preservar leitura do avatar e do HUD.
 */
export function computeInitialZoom({
  viewportWidth,
  viewportHeight,
  boundsWidth,
  boundsHeight,
  dpr,
  maxZoom = MAX_ZOOM,
}: ZoomInput): number {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const safeW = Math.max(1, boundsWidth);
  const safeH = Math.max(1, boundsHeight);
  if (viewportWidth < 640) {
    return clampZoom(Math.round(safeDpr), maxZoom);
  }
  const fitW = (viewportWidth * safeDpr) / safeW;
  const fitH = (viewportHeight * safeDpr) / safeH;
  const cover = Math.ceil(Math.max(fitW, fitH) - 0.15);
  const minDesktop = Math.max(MIN_ZOOM, Math.round(safeDpr * 1.5));
  const comfortableMax = Math.max(MIN_ZOOM, Math.floor((viewportHeight * safeDpr) / (safeH * 0.55)));
  return clampZoom(Math.min(Math.max(minDesktop, cover), comfortableMax), maxZoom);
}
