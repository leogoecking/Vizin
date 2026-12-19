// Tela de entrada (P1.2a; alpha experimental): entrada como visitante só com nickname, declaração
// de 18+, aceite dos termos e "Colaí na resenha" — ou "Explorar offline", sem conta nem rede.
// Todo texto vai por textContent (nada de innerHTML). O Turnstile só aparece se o servidor pedir
// (comportamento suspeito) e se houver chave configurada.
import './entry.css';
import { checkNickname, NICK_MAX, NICK_MESSAGES } from './nickname';
import { getSession, signup, type Fetch, type Me, type SignupState } from './client';

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

interface TurnstileApi { render(el: HTMLElement, o: { sitekey: string; action?: string; callback: (t: string) => void; 'error-callback'?: () => void; theme?: string; language?: string }): string }

let turnstileLoad: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  turnstileLoad ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TURNSTILE_SRC; s.async = true;
    s.onload = () => { const t = (window as unknown as { turnstile?: TurnstileApi }).turnstile; if (t) resolve(t); else reject(new Error('turnstile')); };
    s.onerror = () => { turnstileLoad = null; reject(new Error('turnstile')); };
    document.head.append(s);
  });
  return turnstileLoad;
}

/** Textos da alpha (arquivos estáticos em public/alpha/). */
export const ALPHA_DOCS = [
  { href: '/alpha/termos.html', label: 'Termos da alpha' },
  { href: '/alpha/privacidade.html', label: 'Privacidade' },
  { href: '/alpha/regras.html', label: 'Regras de convivência' },
] as const;

/**
 * Mostra a tela e resolve com a sessão criada (o cookie já está no navegador) ou com null, quando a
 * pessoa escolhe explorar offline.
 */
export function showEntry(opts: { state: SignupState; look: unknown; fetch: Fetch; admit: (me: Me) => Promise<'online' | 'nickname_taken' | 'full' | 'closed' | 'unavailable'>; initialSession?: Me }): Promise<Me | null> {
  return new Promise((resolve) => {
    const root = el('div', 'vz-entry');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'vz-entry-title');

    const card = el('form', 'vz-entry-card');
    card.noValidate = true;
    const brand = el('div', 'vz-entry-brand');
    const title = el('h1', 'vz-entry-title', 'Vizin');
    title.id = 'vz-entry-title';
    brand.append(title, el('p', 'vz-entry-tag', 'Colaí na resenha. O mundo do seu jeito.'));

    const nickLabel = el('label', 'vz-entry-label', 'Seu nickname');
    nickLabel.htmlFor = 'vz-entry-nick';
    const nick = el('input', 'vz-entry-input');
    Object.assign(nick, { id: 'vz-entry-nick', type: 'text', name: 'nickname', maxLength: NICK_MAX, autocomplete: 'off', spellcheck: false, autocapitalize: 'off' });
    try { nick.value = localStorage.getItem('vizin.guest.nickname') ?? ''; } catch { /* armazenamento indisponível */ }
    nick.setAttribute('aria-describedby', 'vz-entry-hint vz-entry-err');
    const hint = el('p', 'vz-entry-hint', `3 a ${NICK_MAX} caracteres: letras, números, "_", "." ou "-". É assim que a resenha vai te ver.`);
    hint.id = 'vz-entry-hint';
    const err = el('p', 'vz-entry-err');
    err.id = 'vz-entry-err';
    err.setAttribute('role', 'alert');

    const check = (id: string, text: string) => {
      const wrap = el('label', 'vz-entry-check');
      const box = el('input');
      Object.assign(box, { type: 'checkbox', id });
      wrap.append(box, el('span', undefined, text));
      return { wrap, box };
    };
    const adult = check('vz-entry-adult', 'Declaro que tenho 18 anos ou mais.');
    const terms = check('vz-entry-terms', 'Li e aceito os termos da alpha, a política de privacidade e as regras de convivência.');
    if (opts.initialSession) { nick.value = opts.initialSession.user.nickname; adult.box.checked = true; terms.box.checked = true; }

    const details = el('details', 'vz-entry-terms');
    details.append(el('summary', undefined, 'Termos da alpha — resumo'));
    const list = el('ul');
    for (const line of [
      'A Vizin é uma alpha experimental, só para maiores de 18 anos. A idade é autodeclarada.',
      'Você entra como visitante. O nickname e a aparência ficam neste navegador, e a sessão identifica sua entrada. Sem e-mail, sem senha.',
      'O chat é público na sala; as mensagens recentes ficam guardadas para moderação e deixam de ser usadas após 72 horas.',
      'Seja gente boa: assédio, discurso de ódio, conteúdo sexual e golpes levam a suspensão.',
      'A sessão pode ser suspensa durante a alpha, e o serviço pode sair do ar sem aviso.',
      'Você pode pedir acesso ou exclusão dos seus dados.',
    ]) list.append(el('li', undefined, line));
    const links = el('p', 'vz-entry-links');
    ALPHA_DOCS.forEach((d, i) => {
      const a = el('a', undefined, d.label);
      Object.assign(a, { href: d.href, target: '_blank', rel: 'noopener noreferrer' });
      if (i) links.append(document.createTextNode(' · '));
      links.append(a);
    });
    details.append(list, links);

    const notice = el('p', 'vz-entry-notice',
      'Acesso experimental: seu nickname não é reservado. Ele fica disponível para outras pessoas depois da sua saída. O nickname e a aparência são lembrados neste navegador.');

    const challenge = el('div', 'vz-entry-challenge');
    const btn = el('button', 'vz-entry-go', 'Colaí na resenha');
    btn.type = 'submit';

    const offline = el('button', 'vz-entry-offline', 'Explorar offline, sem os outros jogadores');
    offline.type = 'button';
    offline.addEventListener('click', () => { if (!busy) { root.remove(); resolve(null); } });

    card.append(brand, nickLabel, nick, hint, err, adult.wrap, terms.wrap, details, notice, challenge, btn, offline);
    root.append(card);
    document.body.append(root);

    let busy = false;
    let turnstileToken: string | undefined;
    let state = opts.state;
    let pending: Me | undefined = opts.initialSession;
    let mustRelease = false;
    const closed = () => !state.signup && !pending;
    if (closed()) err.textContent = 'O cadastro está fechado no momento. Volte mais tarde ou explore offline.';

    const valid = () => checkNickname(nick.value).ok && adult.box.checked && terms.box.checked;
    const refresh = () => { btn.disabled = closed() || busy || !valid(); nick.disabled = busy; offline.disabled = busy; card.setAttribute('aria-busy', String(busy)); };
    nick.addEventListener('input', () => {
      const r = checkNickname(nick.value);
      nick.setAttribute('aria-invalid', String(!r.ok && nick.value.trim().length > 0));
      if (!closed()) err.textContent = !r.ok && nick.value.trim().length >= 3 ? NICK_MESSAGES[r.error] : '';
      refresh();
    });
    adult.box.addEventListener('change', refresh);
    terms.box.addEventListener('change', refresh);
    refresh();
    queueMicrotask(() => nick.focus());

    const enter = async () => {
      busy = true; refresh();
      btn.textContent = 'Entrando…';
      if (pending && (mustRelease || pending.user.nickname !== nick.value.trim())) {
        try {
          const response = await opts.fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' });
          if (!response.ok) throw new Error('logout');
          pending = undefined; mustRelease = false;
          const current = await getSession(opts.fetch);
          if (current.kind !== 'signed_out') throw new Error('session');
          state = current.state;
        } catch {
          busy = false; btn.textContent = 'Colaí na resenha';
          err.textContent = 'Não foi possível liberar a sessão. Tente novamente.'; refresh(); return;
        }
      }
      const r = pending ? { kind: 'ok' as const, me: pending } : await signup(opts.fetch, { nickname: nick.value, terms: state.terms, look: opts.look, turnstile: turnstileToken });
      if (r.kind === 'ok') {
        pending = r.me;
        turnstileToken = undefined;
        const admission = await opts.admit(r.me);
        if (admission === 'online') {
          try { localStorage.setItem('vizin.guest.nickname', r.me.user.nickname); } catch { /* armazenamento indisponível */ }
          root.remove(); resolve(r.me); return;
        }
        busy = false; btn.textContent = 'Colaí na resenha';
        mustRelease = admission === 'nickname_taken';
        err.textContent = mustRelease ? 'Este nickname já está em uso. Escolha outro.'
          : admission === 'full' ? 'A sala está cheia. Tente novamente ou explore offline.'
          : admission === 'closed' ? 'O multiplayer está fechado. Tente novamente ou explore offline.'
          : 'Não foi possível entrar na sala. Tente novamente.';
        nick.setAttribute('aria-invalid', String(mustRelease));
        refresh(); nick.focus(); return;
      }
      busy = false;
      btn.textContent = 'Colaí na resenha';
      if (r.kind === 'challenge') {
        turnstileToken = undefined;
        err.textContent = 'Confirme que você é uma pessoa para continuar.';
        challenge.replaceChildren();
        try {
          const ts = await loadTurnstile();
          ts.render(challenge, {
            sitekey: r.siteKey, theme: 'dark', language: 'pt-BR', action: 'signup', // conferida no servidor
            callback: (t) => { turnstileToken = t; err.textContent = ''; refresh(); },
            'error-callback': () => { err.textContent = 'Não foi possível carregar a verificação. Tente de novo.'; },
          });
        } catch {
          err.textContent = 'Não foi possível carregar a verificação. Tente de novo mais tarde.';
        }
        refresh();
        return;
      }
      err.textContent = r.message;
      turnstileToken = undefined; // token de uso único
      if (r.field === 'nickname') nick.focus();
      refresh();
    };
    card.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!btn.disabled) void enter();
    });
    if (pending) void enter();
  });
}
