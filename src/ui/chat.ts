// Vista do chat público (P1.3a): histórico recolhível, campo com contador e silenciamento local.
// Todo texto de usuário entra por textContent (CA-04): nada de innerHTML, Markdown ou links.
// A lógica fica em chat-model.ts (testada sem navegador); aqui só DOM e a cola com a sessão.
import './chat.css';
import { CHAT_MAX, bubbleMs, graphemeCount } from '../net/chat-text';
import type { SessionEvent } from '../net/session';
import { ChatLimiter, ChatModel, chatKey, failureText, isControlTarget, isTypingTarget, type ChatEntry } from './chat-model';
import { EmojiPicker } from './emoji-picker';
import type { KeyValue } from './emoji-model';

/** localStorage, se o navegador deixar (modo privado/bloqueado: os recentes valem só nesta página). */
function localStore(): KeyValue | null {
  try { return window.localStorage; } catch { return null; }
}

export interface ChatDeps {
  /** Envia pela sessão; devolve o id local ou o código da recusa antecipada. */
  send(text: string): { ok: true; local: number; text: string } | { ok: false; code: string };
  /** Identidade própria (do servidor, após o welcome). */
  self(): { id: string; name: string } | null;
  /** Balão acima do avatar (`null` apaga). `id` do World: o próprio ou `net:<id>`. */
  bubble(userId: string, bubble: { id: string; text: string; ms: number } | null): void;
  /** O jogador começou a digitar: soltar teclas e parar o avatar. */
  onFocus(): void;
  /** Outro diálogo (editor) aberto: o chat não reage ao teclado. */
  blocked(): boolean;
  now(): number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const hhmm = (ts: number) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export class ChatPanel {
  readonly model = new ChatModel();
  readonly root = el('section', 'vz-chat');
  readonly input = el('input', 'vz-chat-input');
  private readonly log = el('ol', 'vz-chat-log');
  private readonly logWrap = el('div', 'vz-chat-logwrap');
  private readonly mutedRow = el('div', 'vz-chat-muted');
  private readonly note = el('div', 'vz-chat-note');
  private readonly count = el('span', 'vz-chat-count');
  private readonly toggle = el('button', 'vz-chat-toggle');
  private readonly limiter: ChatLimiter;
  readonly emoji: EmojiPicker;
  private drawn = -1;
  private unread = 0;
  private noteTimer: ReturnType<typeof setTimeout> | null = null;
  private slowTimer: ReturnType<typeof setTimeout> | null = null;
  historyOpen = false;

  constructor(private readonly deps: ChatDeps) {
    this.limiter = new ChatLimiter(deps.now);
    this.root.setAttribute('aria-label', 'Chat da sala');
    this.logWrap.hidden = true;
    this.logWrap.id = 'vz-chat-history';
    this.log.setAttribute('role', 'log');
    this.log.setAttribute('aria-live', 'polite');
    this.log.setAttribute('aria-label', 'Últimas mensagens da sala');
    this.logWrap.append(this.log, this.mutedRow);
    this.note.setAttribute('role', 'status');
    this.note.setAttribute('aria-live', 'polite');
    this.note.hidden = true;

    const form = el('form', 'vz-chat-form');
    form.noValidate = true;
    this.toggle.type = 'button';
    this.toggle.setAttribute('aria-controls', this.logWrap.id);
    this.toggle.setAttribute('aria-expanded', 'false');
    this.toggle.title = 'Histórico do chat';
    this.toggle.addEventListener('click', (e) => {
      this.setHistory(!this.historyOpen);
      if (e.detail > 0) this.toggle.blur(); // clique de mouse: o Enter seguinte volta a abrir o chat
    });
    this.input.type = 'text';
    this.input.autocomplete = 'off';
    this.input.spellcheck = true;
    this.input.enterKeyHint = 'send';
    this.input.maxLength = 600; // teto bruto (emojis compostos); o limite visível é o contador
    this.input.placeholder = 'Enter para conversar';
    this.input.setAttribute('aria-label', 'Mensagem para a sala');
    this.input.addEventListener('focus', () => { this.root.dataset.typing = '1'; deps.onFocus(); });
    this.input.addEventListener('blur', () => { delete this.root.dataset.typing; });
    this.input.addEventListener('input', () => this.updateCount());
    const go = el('button', 'vz-chat-send', 'Enviar');
    go.type = 'submit';
    this.emoji = new EmojiPicker({
      input: this.input,
      store: localStore(),
      onLimit: () => this.say(`Limite de ${CHAT_MAX} caracteres.`),
      onOpen: () => deps.onFocus(), // soltar teclas e parar o avatar, como ao focar o campo
    });
    form.append(this.toggle, this.input, this.emoji.button, this.count, go);
    form.addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });
    this.root.append(this.logWrap, this.note, this.emoji.panel, form);
    document.body.append(this.root);
    this.updateCount();
    this.renderToggle();

    // Enter/Esc em captura: o campo trata antes dos atalhos do jogo (que ignoram campos de texto)
    window.addEventListener('keydown', (e) => {
      const typing = document.activeElement === this.input;
      if (!typing && isTypingTarget(e.target)) return; // outro campo (ex.: tela de entrada)
      // seletor de emojis aberto: Esc fecha só ele (o foco fica/volta no campo)
      if (this.emoji.isOpen && e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        this.emoji.close();
        return;
      }
      const action = chatKey({ key: e.key, typing, historyOpen: this.historyOpen, blocked: deps.blocked(), text: this.input.value, composing: e.isComposing, onControl: !typing && isControlTarget(e.target) });
      if (action === 'none') return;
      e.preventDefault();
      e.stopPropagation();
      if (action === 'focus') this.focus();
      else if (action === 'send') this.submit();
      else if (action === 'blur') this.input.blur();
      else if (action === 'close') this.setHistory(false);
    }, true);
  }

  focus(): void {
    this.input.focus();
  }

  /** Digitando: no campo ou com o seletor de emojis aberto (WASD não move, atalhos não disparam). */
  get typing(): boolean { return document.activeElement === this.input || this.emoji.isOpen; }

  setHistory(open: boolean): void {
    this.historyOpen = open;
    this.logWrap.hidden = !open;
    this.toggle.setAttribute('aria-expanded', String(open));
    if (open) { this.unread = 0; this.draw(true); }
    this.renderToggle();
  }

  private renderToggle(): void {
    this.toggle.replaceChildren(el('span', 'vz-chat-ico', '💬'));
    if (this.unread && !this.historyOpen) this.toggle.append(el('span', 'vz-chat-badge', String(Math.min(this.unread, 99))));
    this.toggle.setAttribute('aria-label', this.historyOpen ? 'Recolher histórico do chat' : `Abrir histórico do chat${this.unread ? ` (${this.unread} novas)` : ''}`);
  }

  private updateCount(): void {
    const n = graphemeCount(this.input.value);
    this.count.textContent = `${n}/${CHAT_MAX}`;
    this.count.dataset.over = n > CHAT_MAX ? '1' : '';
  }

  private say(text: string, ms = 4000): void {
    this.note.textContent = text;
    this.note.hidden = false;
    if (this.noteTimer) clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { this.note.hidden = true; }, ms);
  }

  private submit(): void {
    const raw = this.input.value;
    if (!raw.trim()) { this.emoji.close(); this.input.blur(); return; }
    const wait = this.limiter.waitMs();
    if (wait > 0) { this.say(this.limiter.slowUntil > this.deps.now() ? failureText('slow_mode', wait) : `Calma aí — dá para mandar de novo em ${Math.ceil(wait / 1000)} s.`); return; }
    const me = this.deps.self();
    const r = this.deps.send(raw);
    if (!r.ok) { this.say(failureText(r.code)); return; }
    this.limiter.sent();
    this.emoji.close();
    this.input.value = '';
    this.updateCount();
    this.model.addOwn(r.local, me?.id ?? '', me?.name ?? 'Você', r.text, Date.now());
    this.draw();
  }

  /** Eventos da sessão (encadeado em Multiplayer.session.onEvent). */
  onSession(e: SessionEvent): void {
    if (e.kind === 'chat') {
      const entry = this.model.receive(e.msg, e.local);
      if (!entry) return;
      if (!this.model.isMuted(entry.from) || entry.self) this.deps.bubble(entry.from, { id: entry.key, text: entry.text, ms: bubbleMs(entry.text) });
      if (!this.historyOpen && !entry.self && !this.model.isMuted(entry.from)) { this.unread++; this.renderToggle(); }
      this.draw();
    } else if (e.kind === 'chat_status') {
      const entry = this.model.status(e.local, e.state, e.code);
      if (e.state === 'unknown') this.say(failureText(e.code));
      if (e.state === 'failed') {
        if (e.code === 'rate_limited') this.limiter.limited();
        if (e.code === 'slow_mode' && e.wait) this.limiter.slowWait(e.wait);
        this.say(failureText(e.code, e.wait));
      }
      if (entry) this.draw();
    } else if (e.kind === 'notice' && e.code === 'slow_mode') {
      const ms = e.inMs ?? 60_000;
      this.limiter.slowUntil = Math.max(this.limiter.slowUntil, this.deps.now() + ms);
      this.root.dataset.slow = '1';
      this.say('Sala movimentada: modo lento (1 mensagem a cada 10 s).', 6000);
      if (this.slowTimer) clearTimeout(this.slowTimer);
      this.slowTimer = setTimeout(() => { delete this.root.dataset.slow; }, ms);
    }
  }

  mute(id: string, name: string): void {
    this.model.mute(id, name);
    this.deps.bubble(id, null);
    this.draw(true);
  }

  unmute(id: string): void {
    this.model.unmute(id);
    this.draw(true);
  }

  private retry(entry: ChatEntry): void {
    this.model.remove(entry.key);
    this.input.value = entry.text;
    this.updateCount();
    this.submit();
  }

  /** Redesenha o histórico (só quando o modelo mudou e ele está visível). */
  private draw(force = false): void {
    if (!this.historyOpen) return;
    if (!force && this.drawn === this.model.version) return;
    this.drawn = this.model.version;
    const nearBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
    const items = this.model.visible().map((m) => this.item(m));
    this.log.replaceChildren(...items);
    if (!items.length) this.log.append(el('li', 'vz-chat-empty', 'Ninguém falou ainda. Diz um oi!'));
    const muted = [...this.model.muted];
    this.mutedRow.replaceChildren();
    this.mutedRow.hidden = !muted.length;
    if (muted.length) {
      this.mutedRow.append(el('span', undefined, 'Silenciados nesta sessão: '));
      for (const [id, name] of muted) {
        const b = el('button', 'vz-chat-unmute', `${name} ✕`);
        b.type = 'button';
        b.setAttribute('aria-label', `Voltar a ver ${name}`);
        b.addEventListener('click', () => this.unmute(id));
        this.mutedRow.append(b);
      }
    }
    if (nearBottom || force) this.log.scrollTop = this.log.scrollHeight;
  }

  private item(m: ChatEntry): HTMLLIElement {
    const li = el('li', `vz-chat-msg${m.self ? ' self' : ''}${m.state !== 'sent' ? ` ${m.state}` : ''}`);
    li.dataset.key = m.key;
    const time = el('time', 'vz-chat-time', hhmm(m.ts));
    time.dateTime = new Date(m.ts).toISOString();
    li.append(time, el('b', 'vz-chat-name', m.name), el('span', 'vz-chat-text', m.text));
    if (m.state === 'sending') li.append(el('small', 'vz-chat-state', 'enviando…'));
    if (m.state === 'failed' || m.state === 'unknown') {
      li.append(el('small', 'vz-chat-state', failureText(m.code)));
      const again = el('button', 'vz-chat-retry', 'tentar de novo');
      again.type = 'button';
      again.addEventListener('click', () => this.retry(m));
      li.append(again);
    }
    if (!m.self) {
      const mute = el('button', 'vz-chat-mute', 'silenciar');
      mute.type = 'button';
      mute.setAttribute('aria-label', `Silenciar ${m.name} só para mim`);
      mute.addEventListener('click', () => this.mute(m.from, m.name));
      li.append(mute);
    }
    return li;
  }
}
