// Entrada: traduz DOM (teclado/ponteiro) em comandos para o mundo.
// Não conhece PixiJS: a conversão tela -> tile vem por callback do renderizador.

import { screenKeysToGrid } from '../core/direction';
import type { Vec2 } from '../core/iso';

export interface Commands {
  setIntent(v: Vec2): void;
  moveTo(tile: Vec2): void;
}

export interface InputOptions {
  /** Elemento que recebe cliques (o canvas). */
  target: HTMLElement;
  /** Coordenadas do cliente (CSS px) -> tile, fornecido pelo renderizador. */
  pickTile(clientX: number, clientY: number): Vec2;
  commands: Commands;
  onZoom?(delta: number): void;
  onHover?(tile: Vec2 | null, clientX?: number, clientY?: number): void;
  /** Clique antes do movimento: devolve true se tratou (ex.: objeto interativo). */
  onClick?(clientX: number, clientY: number): boolean;
  /** false: ignora o teclado (ex.: editor de avatar aberto). */
  enabled?(): boolean;
  /**
   * P1.3a: o jogador está digitando (chat ou outro campo)? Então WASD/setas não movem o avatar.
   * Além disso, um evento cujo alvo é um campo de texto nunca vira movimento.
   */
  typing?(): boolean;
  /** Onde escutar teclado e foco (padrão: `window`). Injetável para testes sem navegador (D13). */
  keyTarget?: EventTarget;
}

/** O alvo de um evento de teclado é um campo de texto (movimento e atalhos não reagem)? */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as { tagName?: unknown; isContentEditable?: boolean; type?: string } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  if (tag !== 'INPUT') return false;
  return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image'].includes((el.type ?? 'text').toLowerCase());
}

const KEYMAP: Record<string, [number, number]> = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

/** e.code (posição física, independe do layout); fallback por e.key quando vazio (teclados virtuais/automação). */
function codeOf(e: KeyboardEvent): string {
  if (e.code) return e.code;
  const k = e.key.length === 1 ? `Key${e.key.toUpperCase()}` : e.key;
  return k;
}

export class InputController {
  private readonly held = new Set<string>();
  private lastSent = { x: 0, y: 0 };
  private readonly off: Array<() => void> = [];

  constructor(private readonly opt: InputOptions) {
    const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K, fn: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, o);
      this.off.push(() => t.removeEventListener(type, fn as EventListener, o));
    };

    const win = opt.keyTarget ?? window;
    on(win, 'keydown', (e) => {
      const code = codeOf(e);
      if (!(code in KEYMAP) || opt.enabled?.() === false) return;
      if (opt.typing?.() || isTypingTarget(e.target)) return; // digitando: a tecla é texto, não movimento
      e.preventDefault(); // setas não rolam a página
      this.held.add(code);
      this.emitIntent();
    });
    on(win, 'keyup', (e) => {
      if (this.held.delete(codeOf(e))) this.emitIntent();
    });
    // Sem isso, trocar de aba com a tecla pressionada deixa o avatar andando.
    on(win, 'blur', () => {
      this.held.clear();
      this.emitIntent();
    });

    on(opt.target, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      if (!opt.onClick?.(e.clientX, e.clientY)) opt.commands.moveTo(opt.pickTile(e.clientX, e.clientY));
      // O clique vence o teclado; teclas ainda seguradas só voltam a valer quando mudarem.
      this.lastSent = { x: 0, y: 0 };
    });
    on(opt.target, 'pointermove', (e) => opt.onHover?.(opt.pickTile(e.clientX, e.clientY), e.clientX, e.clientY));
    on(opt.target, 'pointerleave', () => opt.onHover?.(null));
    on(opt.target, 'wheel', (e) => {
      e.preventDefault();
      opt.onZoom?.(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  }

  /** Solta todas as teclas (ao abrir uma janela por cima do mundo). */
  release(): void {
    this.held.clear();
    this.emitIntent();
  }

  /** Vetor atual do teclado, em grade. */
  keyboardVector(): Vec2 {
    let right = 0;
    let down = 0;
    for (const code of this.held) {
      const [r, d] = KEYMAP[code];
      right += r;
      down += d;
    }
    // W+S ou A+D se anulam
    return screenKeysToGrid(Math.sign(right), Math.sign(down));
  }

  private emitIntent(): void {
    const v = this.keyboardVector();
    if (v.x === this.lastSent.x && v.y === this.lastSent.y) return;
    this.lastSent = v;
    this.opt.commands.setIntent(v);
  }

  destroy(): void {
    for (const f of this.off) f();
  }
}
