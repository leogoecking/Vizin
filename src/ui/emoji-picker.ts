// Seletor de emojis do chat (P1.3a). Painel compacto acima do campo, com abas por categoria e
// "Recentes" (só neste navegador). Catálogo local (emoji-data.ts): nada de CDN nem requisição.
// Tudo é criado com textContent (CA-04). As regras ficam em emoji-model.ts (testadas sem navegador).
//
// Foco: com o mouse/toque, os botões do seletor não roubam o foco do campo (mousedown sem efeito
// padrão), então o emoji entra no cursor e a digitação continua. Pelo teclado, Enter/Espaço no botão
// leva o foco à grade (setas navegam, Enter insere) e Esc devolve o foco ao campo.
import { EMOJI_CATEGORIES } from './emoji-data';
import { EmojiRecents, gridMove, insertEmoji, type KeyValue } from './emoji-model';

export interface EmojiPickerDeps {
  /** O campo de mensagem do chat. */
  input: HTMLInputElement;
  /** Inserção recusada: passaria de 200 caracteres. */
  onLimit(): void;
  /** O painel abriu (o chat trava o movimento e solta as teclas). */
  onOpen(): void;
  /** Armazenamento dos recentes (localStorage; null = sem armazenamento). */
  store: KeyValue | null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Ponteiro grosso (toque): abrir o seletor não chama o teclado virtual por cima dele. */
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export class EmojiPicker {
  readonly button = el('button', 'vz-emoji-btn');
  readonly panel = el('div', 'vz-emoji-panel');
  private readonly tabs = el('div', 'vz-emoji-tabs');
  private readonly title = el('div', 'vz-emoji-title');
  private readonly grid = el('div', 'vz-emoji-grid');
  readonly recents: EmojiRecents;
  private tab = 'recentes';
  isOpen = false;

  constructor(private readonly deps: EmojiPickerDeps) {
    this.recents = new EmojiRecents(deps.store);
    this.button.type = 'button';
    this.button.textContent = '🙂';
    this.button.title = 'Emojis';
    this.button.setAttribute('aria-label', 'Abrir emojis');
    this.button.setAttribute('aria-haspopup', 'true');
    this.button.setAttribute('aria-expanded', 'false');
    this.panel.id = 'vz-emoji-panel';
    this.button.setAttribute('aria-controls', this.panel.id);
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'Emojis');
    this.tabs.setAttribute('role', 'tablist');
    this.tabs.setAttribute('aria-label', 'Categorias de emoji');
    this.grid.id = 'vz-emoji-grid';
    this.grid.setAttribute('role', 'tabpanel');
    this.title.id = 'vz-emoji-title';
    this.grid.setAttribute('aria-labelledby', this.title.id);
    this.panel.append(this.tabs, this.title, this.grid);

    // mouse/toque: não tirar o foco do campo (o emoji entra no cursor e a digitação continua)
    const keep = (e: Event) => e.preventDefault();
    this.button.addEventListener('mousedown', keep);
    this.panel.addEventListener('mousedown', keep);
    this.button.addEventListener('click', (e) => {
      if (this.isOpen) { this.close(); return; }
      const byKeyboard = e.detail === 0;
      this.open();
      if (byKeyboard) this.focusGrid(0);
      else if (!coarse()) this.deps.input.focus();
    });
    this.grid.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest?.('button.vz-emoji');
      if (b?.textContent) this.pick(b.textContent, b as HTMLButtonElement);
    });
    this.panel.addEventListener('keydown', (e) => {
      // dentro do seletor nenhuma tecla vira atalho do jogo nem movimento
      e.stopPropagation();
      const items = this.items();
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (i < 0) return;
      const j = gridMove(e.key, i, items.length, this.columns(items));
      if (j === null) return;
      e.preventDefault();
      this.focusGrid(j);
    });
    // clique ou toque fora do seletor e da barra do chat: fecha. A barra conta como dentro: tocar em
    // "Enviar" com o painel aberto envia (fechar antes esconderia o botão sob o dedo, no celular).
    document.addEventListener('pointerdown', (e) => {
      if (!this.isOpen) return;
      const t = e.target as Node;
      const bar = this.deps.input.form ?? this.deps.input;
      if (this.panel.contains(t) || this.button.contains(t) || bar.contains(t)) return;
      this.close();
    }, true);
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.tab = this.recents.items.length ? 'recentes' : EMOJI_CATEGORIES[0].id;
    this.render();
    this.panel.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.button.setAttribute('aria-label', 'Fechar emojis');
    this.deps.onOpen();
  }

  /** Fecha; se o foco estava no seletor, volta para o campo (Esc pelo teclado). */
  close(): void {
    if (!this.isOpen) return;
    const inside = this.panel.contains(document.activeElement);
    this.isOpen = false;
    this.panel.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    this.button.setAttribute('aria-label', 'Abrir emojis');
    if (inside) this.deps.input.focus();
  }

  /** O foco está no seletor (grade ou abas)? */
  get focused(): boolean { return this.panel.contains(document.activeElement); }

  private pick(emoji: string, from: HTMLButtonElement): void {
    const input = this.deps.input;
    const typing = document.activeElement === input;
    const r = insertEmoji(input.value, input.selectionStart, input.selectionEnd, emoji);
    if (!r.ok) { this.deps.onLimit(); return; }
    input.value = r.value;
    input.setSelectionRange(r.caret, r.caret);
    input.dispatchEvent(new Event('input', { bubbles: true })); // contador de caracteres
    this.recents.use(emoji);
    if (typing) input.focus();
    else if (this.panel.contains(from)) from.focus(); // teclado: continua na grade
    // a aba "Recentes" só é redesenhada ao reabrir (não pular o que está sob o dedo)
  }

  private items(): HTMLButtonElement[] { return [...this.grid.querySelectorAll<HTMLButtonElement>('button.vz-emoji')]; }

  private columns(items: HTMLButtonElement[]): number {
    if (items.length < 2) return 1;
    const top = items[0].offsetTop;
    const n = items.findIndex((b) => b.offsetTop !== top);
    return n < 0 ? items.length : n;
  }

  private focusGrid(i: number): void {
    const items = this.items();
    items.forEach((b, k) => { b.tabIndex = k === i ? 0 : -1; });
    items[i]?.focus();
  }

  private render(): void {
    const tabs: Array<{ id: string; icon: string; label: string }> = [{ id: 'recentes', icon: '🕘', label: 'Recentes' }, ...EMOJI_CATEGORIES];
    this.tabs.replaceChildren(...tabs.map((t) => {
      const b = el('button', 'vz-emoji-tab', t.icon);
      b.type = 'button';
      b.title = t.label;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-label', t.label);
      b.setAttribute('aria-selected', String(t.id === this.tab));
      b.setAttribute('aria-controls', this.grid.id);
      b.dataset.tab = t.id;
      b.addEventListener('click', (e) => {
        this.tab = t.id;
        this.render();
        if (e.detail === 0) this.tabs.querySelector<HTMLButtonElement>(`[data-tab="${t.id}"]`)?.focus(); // teclado: foco continua na aba
      });
      return b;
    }));
    const cat = EMOJI_CATEGORIES.find((c) => c.id === this.tab);
    const list = cat ? cat.emojis : this.recents.items;
    this.title.textContent = cat ? cat.label : 'Usados recentemente';
    this.grid.replaceChildren(...list.map((emoji, k) => {
      const b = el('button', 'vz-emoji', emoji);
      b.type = 'button';
      b.tabIndex = k === 0 ? 0 : -1;
      b.setAttribute('aria-label', emoji);
      return b;
    }));
    if (!list.length) this.grid.append(el('p', 'vz-emoji-empty', 'Os emojis que você usar aparecem aqui.'));
    this.grid.scrollTop = 0;
  }
}
