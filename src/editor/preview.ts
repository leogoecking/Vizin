// Preview do editor: compõe o avatar em CPU (mesmas PNGs, paletas e camadas do
// mundo) e desenha num canvas na resolução do mundo, ampliado por fator inteiro
// via CSS (image-rendering: pixelated). Inclui piso isométrico, sombra e luz noturna.
import { composite, RecolorCache, type Rgba } from '../avatar/composite';
import { resolveLayers, resolvePortraitLayers } from '../avatar/outfit';
import type { Dir, Look } from '../avatar/types';
import type { AvatarAssets } from '../render/avatar-assets';
import { floorTile } from '../render/art/env';
import { lightTexture } from '../render/art/env';
import { shadowCanvas } from '../render/art/avatar/sheets';
import { AMBIENT, LEGIBILITY_FLOOR } from '../render/art/palette';
import type { Anim, Light } from './state';

export const STAGE_W = 112;
export const STAGE_H = 92;
const IDLE = [0, 1];
const WALK = [2, 3, 4, 5];

export class AvatarPreview {
  private readonly cache: RecolorCache;
  private readonly frameCanvas = document.createElement('canvas');
  private readonly mask = document.createElement('canvas');
  private readonly floor: HTMLCanvasElement[];
  private readonly shadow: HTMLCanvasElement;
  private readonly glow: HTMLCanvasElement;

  constructor(private readonly assets: AvatarAssets) {
    this.cache = new RecolorCache(assets.palettes, 128);
    this.floor = [0, 1, 2].map((v) => floorTile(v).toCanvas());
    this.shadow = shadowCanvas().toCanvas();
    // luminária quente (âmbar), como as luzes do cenário
    this.glow = lightTexture(70, 35).toCanvas();
    const g = this.glow.getContext('2d')!;
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#f5b86b';
    g.fillRect(0, 0, this.glow.width, this.glow.height);
  }

  frame(look: Look, dir: Dir, col: number, light = 0xffffff): Rgba {
    return composite(resolveLayers(look, dir), this.assets.images, this.cache, { width: 48, height: 64 }, col, light);
  }

  portrait(look: Look): Rgba {
    return composite(resolvePortraitLayers(look), this.assets.images, this.cache, { width: 96, height: 96 });
  }

  static column(anim: Anim, t: number): number {
    return anim === 'walk' ? WALK[Math.floor(t / 0.11) % WALK.length] : IDLE[Math.floor(t / 0.7) % IDLE.length];
  }

  private put(ctx: CanvasRenderingContext2D, img: Rgba, x: number, y: number) {
    this.frameCanvas.width = img.width;
    this.frameCanvas.height = img.height;
    this.frameCanvas.getContext('2d')!.putImageData(new ImageData(img.rgba as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
    ctx.drawImage(this.frameCanvas, x, y);
  }

  /** Palco: 3×3 tiles de piso, sombra e avatar centrado no tile do meio. */
  drawStage(cv: HTMLCanvasElement, look: Look, dir: Dir, anim: Anim, light: Light, t: number): void {
    cv.width = STAGE_W;
    cv.height = STAGE_H;
    const ctx = cv.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    const cx = STAGE_W / 2;
    const footY = 76;
    const drawFloor = (c: CanvasRenderingContext2D = ctx) => {
      for (let gy = -1; gy <= 1; gy++) for (let gx = -1; gx <= 1; gx++) {
        if (Math.abs(gx) + Math.abs(gy) > 1) continue; // losango em cruz: palco compacto
        const x = cx - 32 + (gx - gy) * 32;
        const y = footY - 16 + (gx + gy) * 16;
        c.drawImage(this.floor[(gx + 2 + (gy + 2) * 3) % 3], x, y);
      }
    };
    drawFloor();
    if (light === 'night') {
      // mapa de luz simplificado: ambiente noturno + luminária quente atrás do avatar
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `#${AMBIENT.toString(16).padStart(6, '0')}`;
      ctx.fillRect(0, 0, STAGE_W, STAGE_H);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.2;
      ctx.drawImage(this.glow, cx - 70, footY - 35);
      ctx.globalAlpha = 1;
      // a luz só existe sobre o piso: recorta pela máscara do piso inteiro (um único desenho)
      this.mask.width = STAGE_W;
      this.mask.height = STAGE_H;
      drawFloor(this.mask.getContext('2d')!);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(this.mask, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.drawImage(this.shadow, cx - 15, footY - 5);
    const col = AvatarPreview.column(anim, t);
    // à noite o avatar recebe a luz do modo legibilidade (piso mínimo), como no mundo
    this.put(ctx, this.frame(look, dir, col, light === 'night' ? LEGIBILITY_FLOOR : 0xffffff), cx - 24, footY - 62);
  }

  drawPortrait(cv: HTMLCanvasElement, look: Look): void {
    cv.width = 96;
    cv.height = 96;
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, 96, 96);
    this.put(ctx, this.portrait(look), 0, 0);
  }
}
