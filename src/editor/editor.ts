// Editor visual de avatar (P0.3): sobreposição DOM no jogo. Toda a regra mora em
// state.ts; aqui só se desenha o estado e se traduzem cliques/teclas em ações.
import './editor.css';
import { catalog, item } from '../avatar/outfit';
import type { Look, Slot } from '../avatar/types';
import type { AvatarAssets } from '../render/avatar-assets';
import { pickFocus, trapTab } from './focus';
import { AvatarPreview } from './preview';
import {
  applyFix, canSave, chooseItem, commitSave, initState, isDirty, isUnpersisted, randomize, restore, rotate, setExpression,
  setHairColor, setItemColor, setSkin, slotOptions, type EditorState, type PersistResult,
} from './state';

const COLOR_NAMES: Record<string, string> = {
  '#F6D7C3': 'Porcelana', '#EBC1A0': 'Areia', '#D9A07A': 'Mel', '#C68A5E': 'Caramelo', '#A86B4A': 'Canela',
  '#8A5436': 'Castanha', '#6E432C': 'Cacau', '#4A2C1E': 'Ébano',
  '#1E1612': 'Preto', '#3B2418': 'Castanho-escuro', '#6B3E26': 'Castanho', '#A8683A': 'Acobreado', '#D9A55B': 'Loiro-mel',
  '#E8DCC8': 'Platinado', '#E88B80': 'Coral', '#76CED4': 'Ciano', '#B6EF99': 'Lima', '#8B6FB0': 'Lavanda',
  '#F5B86B': 'Âmbar', '#F4E9D7': 'Creme', '#594237': 'Madeira', '#203B46': 'Petróleo', '#252B35': 'Grafite',
  '#182F26': 'Verde-floresta', '#F2F2F2': 'Branco', '#3A3F4B': 'Chumbo',
};
const EXPRESSIONS: Record<string, string> = { neutral: 'De boa', happy: 'Feliz', surprised: 'Surpresa' };
const DIR_NAMES: Record<string, string> = { SE: 'frente', SW: 'frente, lado esquerdo', NE: 'costas', NW: 'costas, lado esquerdo' };
const CH_LABEL = { primary: 'Cor principal', secondary: 'Cor de detalhe' } as const;

const ARROW = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

type Tab = 'skin' | 'hair' | 'clothes' | 'shoes' | 'acc';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'skin', label: 'Pele' },
  { id: 'hair', label: 'Cabelo' },
  { id: 'clothes', label: 'Roupa' },
  { id: 'shoes', label: 'Tênis' },
  { id: 'acc', label: 'Acessórios' },
];

export interface EditorOptions {
  assets: AvatarAssets;
  /** Aparência aplicada ao jogador ao abrir o editor. */
  look: Look;
  /** Última aparência gravada com sucesso, se diferente da aplicada (falha anterior de armazenamento). */
  persisted?: Look;
  /**
   * Chamado ao salvar um visual válido: o chamador aplica `look` ao jogador e tenta
   * gravá-lo. A aparência vale na sessão mesmo que a gravação falhe.
   */
  onSave(look: Look): PersistResult;
  /** Ao fechar: devolve a aparência aplicada (não o rascunho). */
  onClose(look: Look): void;
  rand?: () => number;
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Array<Node | string>) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids);
  return el;
};

export class AvatarEditor {
  readonly root: HTMLElement;
  private s: EditorState;
  private tab: Tab = 'skin';
  private readonly preview: AvatarPreview;
  private readonly stage: HTMLCanvasElement;
  private readonly portrait: HTMLCanvasElement;
  private readonly panel: HTMLElement;
  private readonly msg: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly controlsEl: HTMLElement;
  private readonly restoreBtn: HTMLButtonElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly dirLabel: HTMLElement;
  private readonly toggles: HTMLElement;
  private raf = 0;
  private readonly keyHandler = (e: KeyboardEvent) => this.onKey(e);
  private t0 = performance.now();
  private readonly opener: Element | null;
  private readonly thumbs = new Map<string, HTMLCanvasElement>();
  private readonly inerted: HTMLElement[] = [];

  constructor(private readonly opt: EditorOptions) {
    this.s = initState(opt.look, opt.persisted ?? opt.look);
    this.opener = document.activeElement;
    this.preview = new AvatarPreview(opt.assets);

    this.stage = h('canvas', { class: 'vz-stage-canvas', role: 'img' });
    this.portrait = h('canvas', { class: 'vz-portrait-canvas', role: 'img', 'aria-label': 'Retrato do avatar' });
    this.dirLabel = h('span', { class: 'vz-dir', 'aria-live': 'polite' });
    const rotL = h('button', { class: 'vz-rot vz-rot-l', type: 'button', 'aria-label': 'Girar para a esquerda' });
    const rotR = h('button', { class: 'vz-rot vz-rot-r', type: 'button', 'aria-label': 'Girar para a direita' });
    rotL.innerHTML = ARROW;
    rotR.innerHTML = ARROW;
    rotL.onclick = () => this.set(rotate(this.s, -1));
    rotR.onclick = () => this.set(rotate(this.s, 1));
    this.toggles = h('div', { class: 'vz-toggles' });

    this.tabsEl = h('div', { class: 'vz-tabs', role: 'tablist', 'aria-label': 'Partes do visual' });
    this.controlsEl = h('div', { class: 'vz-controls', role: 'tabpanel' });
    this.msg = h('div', { class: 'vz-msg', role: 'status', 'aria-live': 'polite' });

    const rnd = h('button', { class: 'vz-btn vz-ghost', type: 'button' }, 'Aleatório');
    rnd.onclick = () => this.set(randomize(this.s, opt.rand ?? Math.random));
    this.restoreBtn = h('button', { class: 'vz-btn vz-ghost', type: 'button' }, 'Desfazer mudanças');
    this.restoreBtn.onclick = () => this.set(restore(this.s));
    const cancel = h('button', { class: 'vz-btn vz-ghost', type: 'button' }, 'Fechar');
    this.closeBtn = cancel;
    cancel.onclick = () => this.close();
    this.saveBtn = h('button', { class: 'vz-btn vz-primary', type: 'button' }, 'Salvar visual');
    this.saveBtn.onclick = () => this.save();
    const closeX = h('button', { class: 'vz-close', type: 'button', 'aria-label': 'Fechar editor' }, '✕');
    closeX.onclick = () => this.close();

    this.panel = h('div', { class: 'vz-panel' },
      h('header', { class: 'vz-head' },
        h('div', {}, h('h2', { id: 'vz-ed-title', text: 'Seu visual' }), h('p', { class: 'vz-sub', text: 'Monte do seu jeito. O mundo vê do jeito que você salvar.' })),
        closeX),
      h('div', { class: 'vz-body' },
        h('section', { class: 'vz-left', 'aria-label': 'Prévia' },
          h('div', { class: 'vz-stage' }, this.stage, rotL, rotR, this.dirLabel),
          this.toggles,
          h('div', { class: 'vz-portrait' }, this.portrait, h('div', {}, h('b', { text: 'Retrato' }), h('span', { text: 'Aparece no seu perfil e nas conversas.' })))),
        h('section', { class: 'vz-right' }, this.tabsEl, this.controlsEl)),
      this.msg,
      h('footer', { class: 'vz-foot' }, rnd, this.restoreBtn, h('span', { class: 'vz-spacer' }), cancel, this.saveBtn));
    this.root = h('div', { class: 'vz-editor', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'vz-ed-title' }, this.panel);
    // no documento (captura): o foco pode cair no <body> quando um botão focado fica desabilitado
    document.addEventListener('keydown', this.keyHandler, true);
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.close(); });

    // o resto da página fica inerte: Tab, cliques e leitor de tela não saem do diálogo
    for (const el of document.body.children) {
      if (el instanceof HTMLElement && !el.inert) { el.inert = true; this.inerted.push(el); }
    }
    document.body.append(this.root);
    this.renderAll();
    (this.tabsEl.querySelector('[aria-selected="true"]') as HTMLElement).focus();
    const loop = (now: number) => {
      this.drawStage(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  get state(): EditorState {
    return this.s;
  }

  // ---------- ações ----------
  private set(next: EditorState) {
    const lookChanged = next.draft !== this.s.draft;
    this.s = next;
    if (lookChanged) this.thumbs.clear();
    this.renderAll();
  }

  private save() {
    this.set(commitSave(this.s, (look) => this.opt.onSave(look)));
  }

  close() {
    cancelAnimationFrame(this.raf);
    document.removeEventListener('keydown', this.keyHandler, true);
    for (const el of this.inerted) el.inert = false;
    this.root.remove();
    this.opt.onClose(this.s.applied);
    (this.opener as HTMLElement | null)?.focus?.();
  }

  private onKey(e: KeyboardEvent) {
    e.stopPropagation(); // atalhos do mundo não valem com o editor aberto
    if (e.key === 'Escape') { e.preventDefault(); this.close(); return; }
    if (e.key === 'Tab') { // mantém o foco dentro da janela
      const f = [...this.panel.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]')]
        .filter((x) => x.tabIndex >= 0 && x.offsetParent);
      const next = trapTab(f.length, f.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (next !== null) { e.preventDefault(); f[next].focus(); }
      return;
    }
    const tab = (e.target as HTMLElement).closest('[role="tab"]');
    if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const i = TABS.findIndex((t) => t.id === this.tab);
      this.tab = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length].id;
      this.renderAll();
      (this.tabsEl.querySelector('[aria-selected="true"]') as HTMLElement).focus();
      return;
    }
    if (!(e.target as HTMLElement).closest('.vz-right') && (e.key === 'q' || e.key === 'e')) this.set(rotate(this.s, e.key === 'e' ? 1 : -1));
  }

  // ---------- desenho ----------
  private drawStage(now: number) {
    const t = (now - this.t0) / 1000;
    this.preview.drawStage(this.stage, this.s.draft, this.s.dir, this.s.anim, this.s.light, t);
  }

  private renderAll() {
    // quem tem o foco agora: controles recriados abaixo perdem o nó; a chave os reencontra
    const active = document.activeElement instanceof HTMLElement && this.root.contains(document.activeElement) ? document.activeElement : null;
    const snap = active?.dataset.fk ? { key: active.dataset.fk, group: active.dataset.fg ?? null } : null;
    this.draw();
    if (active) this.restoreFocus(active, snap);
  }

  /** Devolve o foco depois de redesenhar, sem deixá-lo cair no <body> (fora do diálogo). */
  private restoreFocus(prev: HTMLElement, snap: { key: string; group: string | null } | null) {
    if (prev.isConnected && !(prev as HTMLButtonElement).disabled && document.activeElement === prev) return;
    let el: HTMLElement | null = null;
    if (snap) {
      const cands = [...this.panel.querySelectorAll<HTMLElement>('[data-fk]')];
      const isOn = (c: HTMLElement) => ['aria-checked', 'aria-selected', 'aria-pressed'].some((a) => c.getAttribute(a) === 'true');
      const key = pickFocus(snap, cands.map((c) => ({ key: c.dataset.fk!, group: c.dataset.fg ?? null, checked: isOn(c) })));
      el = cands.find((c) => c.dataset.fk === key) ?? null;
      // ex.: o botão de correção some ao ser usado -> vai para a opção marcada da aba
      el ??= this.controlsEl.querySelector<HTMLElement>('[aria-checked="true"]') ?? this.tabsEl.querySelector<HTMLElement>('[aria-selected="true"]');
    }
    // botões fixos que ficaram desabilitados (Salvar, Desfazer): "Fechar" é sempre válido
    (el ?? this.closeBtn).focus();
  }

  private draw() {
    const s = this.s;
    this.stage.setAttribute('aria-label', `Prévia do avatar, ${DIR_NAMES[s.dir]}, ${s.anim === 'walk' ? 'andando' : 'parado'}, luz ${s.light === 'night' ? 'noturna' : 'do dia'}`);
    this.dirLabel.textContent = DIR_NAMES[s.dir];
    this.root.dataset.light = s.light;
    this.preview.drawPortrait(this.portrait, s.draft);
    this.drawStage(performance.now());

    this.toggles.replaceChildren(
      this.segmented('anim', 'Animação', [['idle', 'Parado'], ['walk', 'Andando']], s.anim, (v) => this.set({ ...this.s, anim: v as 'idle' })),
      this.segmented('light', 'Luz', [['day', '☀ Dia'], ['night', '☾ Noite']], s.light, (v) => this.set({ ...this.s, light: v as 'day' })));

    this.tabsEl.replaceChildren(...TABS.map((t) => {
      const b = h('button', {
        class: 'vz-tab', type: 'button', role: 'tab', id: `vz-tab-${t.id}`,
        'aria-selected': String(t.id === this.tab), tabindex: t.id === this.tab ? '0' : '-1',
        'data-fk': `tab:${t.id}`, 'data-fg': 'tabs',
      }, t.label);
      b.onclick = () => { this.tab = t.id; this.renderAll(); };
      return b;
    }));
    this.controlsEl.setAttribute('aria-labelledby', `vz-tab-${this.tab}`);
    this.controlsEl.replaceChildren(...this.tabContent());

    const m = s.message;
    this.msg.className = `vz-msg${m ? ` vz-${m.kind}` : ''}`;
    this.msg.replaceChildren();
    if (m) {
      this.msg.append(h('span', { class: 'vz-msg-ico', 'aria-hidden': 'true' }, m.kind === 'error' || m.kind === 'warn' ? '!' : m.kind === 'ok' ? '✓' : 'i'), h('span', { text: m.text }));
      if (m.fix) {
        const fix = h('button', { class: 'vz-btn vz-fix', type: 'button', 'data-fk': 'fix' }, m.fix.label);
        fix.onclick = () => this.set(applyFix(this.s));
        this.msg.append(fix);
      }
    }
    const dirty = isDirty(s);
    this.restoreBtn.disabled = !dirty;
    this.saveBtn.disabled = !canSave(s);
    this.saveBtn.textContent = dirty ? 'Salvar visual' : isUnpersisted(s) ? 'Tentar salvar de novo' : 'Salvo';
  }

  private segmented(id: string, label: string, opts: Array<[string, string]>, cur: string, on: (v: string) => void) {
    return h('div', { class: 'vz-seg', role: 'group', 'aria-label': label }, ...opts.map(([v, text]) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(v === cur), 'data-fk': `seg:${id}:${v}`, 'data-fg': `seg:${id}` }, text);
      b.onclick = () => on(v);
      return b;
    }));
  }

  private group(title: string, ...kids: Node[]) {
    return h('fieldset', { class: 'vz-group' }, h('legend', { text: title }), ...kids);
  }

  /** `id`: grupo estável para o foco (o rótulo pode mudar com o item). */
  private swatches(id: string, label: string, palette: string[], cur: string | undefined, on: (hex: string) => void) {
    return this.group(label, h('div', { class: 'vz-swatches', role: 'radiogroup', 'aria-label': label }, ...palette.map((hex) => {
      const sel = hex.toUpperCase() === cur?.toUpperCase();
      const b = h('button', {
        class: 'vz-swatch', type: 'button', role: 'radio', 'aria-checked': String(sel),
        'aria-label': COLOR_NAMES[hex.toUpperCase()] ?? hex, title: COLOR_NAMES[hex.toUpperCase()] ?? hex,
        style: `--c:${hex}`, 'data-fk': `sw:${id}:${hex.toUpperCase()}`, 'data-fg': `sw:${id}`,
      });
      b.onclick = () => on(hex);
      return b;
    })));
  }

  private thumb(id: string | null): HTMLElement {
    if (!id) return h('span', { class: 'vz-thumb vz-none', 'aria-hidden': 'true' }, '∅');
    let cv = this.thumbs.get(id);
    if (!cv) {
      cv = h('canvas', { class: 'vz-thumb', 'aria-hidden': 'true' });
      const it = item(id);
      const look: Look = { ...this.s.draft, items: { ...this.s.draft.items } };
      // miniatura: só o item, com as cores atuais (ou as padrão)
      if (look.items[it.slot]?.id !== id) look.items[it.slot] = { id, colors: Object.fromEntries(Object.entries(it.colors ?? {}).map(([k, v]) => [k, v!.default])) };
      const f = this.preview.frame({ ...look, items: { [it.slot]: look.items[it.slot] } }, 'SE', 0);
      const bodyOnly = this.preview.frame({ ...look, items: {} }, 'SE', 0);
      // isola os pixels do item: diferença em relação ao corpo sem itens
      let x0 = 48, y0 = 64, x1 = 0, y1 = 0;
      const px = new Uint8ClampedArray(f.rgba.length);
      for (let i = 0; i < f.rgba.length; i += 4) {
        const same = f.rgba[i] === bodyOnly.rgba[i] && f.rgba[i + 1] === bodyOnly.rgba[i + 1] && f.rgba[i + 2] === bodyOnly.rgba[i + 2] && f.rgba[i + 3] === bodyOnly.rgba[i + 3];
        if (same || !f.rgba[i + 3]) continue;
        px.set(f.rgba.subarray(i, i + 4), i);
        const x = (i / 4) % 48, y = Math.floor(i / 4 / 48);
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      const w = Math.max(1, x1 - x0 + 1), hh = Math.max(1, y1 - y0 + 1);
      const k = Math.max(1, Math.floor(Math.min(44 / w, 44 / hh)));
      cv.width = 48; cv.height = 48;
      const tmp = h('canvas');
      tmp.width = 48; tmp.height = 64;
      tmp.getContext('2d')!.putImageData(new ImageData(px, 48, 64), 0, 0);
      const ctx = cv.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, x0, y0, w, hh, Math.floor((48 - w * k) / 2), Math.floor((48 - hh * k) / 2), w * k, hh * k);
      this.thumbs.set(id, cv);
    }
    return cv;
  }

  private items(label: string, slot: Slot) {
    const opts = slotOptions(this.s.draft, slot);
    return this.group(label, h('div', { class: 'vz-items', role: 'radiogroup', 'aria-label': label }, ...opts.map((o) => {
      const b = h('button', {
        class: `vz-item${o.blocked ? ' vz-blocked' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(o.selected),
        'data-fk': `item:${slot}:${o.id ?? 'none'}`, 'data-fg': `item:${slot}`,
        ...(o.blocked ? { 'aria-description': `Incompatível: ${o.blocked}`, title: o.blocked } : {}),
      }, this.thumb(o.id), h('span', { class: 'vz-item-name', text: o.name }), ...(o.blocked ? [h('span', { class: 'vz-badge', 'aria-hidden': 'true' }, '!')] : []));
      b.onclick = () => this.set(chooseItem(this.s, slot, o.id));
      return b;
    })));
  }

  private colorsOf(slot: Slot): Node[] {
    const eq = this.s.draft.items[slot];
    if (!eq) return [];
    const it = item(eq.id);
    return (['primary', 'secondary'] as const).filter((ch) => it.colors?.[ch]).map((ch) =>
      this.swatches(`${slot}:${ch}`, `${CH_LABEL[ch]} · ${it.name}`, catalog.palettes[it.colors![ch]!.palette], eq.colors?.[ch], (hex) => this.set(setItemColor(this.s, slot, ch, hex))));
  }

  private tabContent(): Node[] {
    const L = this.s.draft;
    const body = catalog.bodies.find((b) => b.id === L.body)!;
    switch (this.tab) {
      case 'skin':
        return [
          this.swatches('skin', 'Tom de pele', catalog.palettes.skin, L.skin, (hex) => this.set(setSkin(this.s, hex))),
          this.group('Expressão', h('div', { class: 'vz-chips', role: 'radiogroup', 'aria-label': 'Expressão' }, ...body.expressions.map((e) => {
            const b = h('button', { class: 'vz-chip', type: 'button', role: 'radio', 'aria-checked': String(L.expression === e), 'data-fk': `expr:${e}`, 'data-fg': 'expr' }, EXPRESSIONS[e] ?? e);
            b.onclick = () => this.set(setExpression(this.s, e));
            return b;
          }))),
        ];
      case 'hair':
        return [this.items('Estilo', 'hair'), this.swatches('hair', 'Cor do cabelo', catalog.palettes.hair, L.hairColor, (hex) => this.set(setHairColor(this.s, hex)))];
      case 'clothes':
        return [this.items('Parte de cima', 'top'), ...this.colorsOf('top'), this.items('Parte de baixo', 'bottom'), ...this.colorsOf('bottom')];
      case 'shoes':
        return [this.items('Calçado', 'shoes'), ...this.colorsOf('shoes')];
      case 'acc':
        return [this.items('Cabeça', 'head'), ...this.colorsOf('head'), this.items('Rosto', 'face'), this.items('Bolsa', 'torso'), ...this.colorsOf('torso')];
    }
  }
}
