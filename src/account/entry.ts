// Tela de entrada (P1.2a): nickname, declaração de 18+, aceite dos termos e "Colaí na resenha".
// Todo texto vai por textContent (nada de innerHTML). O Turnstile só aparece se o servidor pedir
// (comportamento suspeito) e se houver chave configurada.
import './entry.css';
import { checkNickname, NICK_MAX, NICK_MESSAGES } from './nickname';
import { signup, type Fetch, type Me, type SignupState } from './client';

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

/** Mostra a tela e resolve quando a conta foi criada (a sessão já está no cookie). */
export function showEntry(opts: { state: SignupState; look: unknown; fetch: Fetch }): Promise<Me> {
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
    const terms = check('vz-entry-terms', 'Li e aceito os termos da alpha (abaixo).');

    const details = el('details', 'vz-entry-terms');
    details.append(el('summary', undefined, 'Termos da alpha — resumo'));
    const list = el('ul');
    for (const line of [
      'A Vizin é uma alpha experimental, só para maiores de 18 anos. A idade é autodeclarada.',
      'Guardamos só o seu nickname, a sua aparência e a sessão deste navegador. Sem e-mail, sem senha.',
      'Seja gente boa: assédio, discurso de ódio, conteúdo sexual e golpes levam a suspensão.',
      'A conta pode ser suspensa ou apagada durante a alpha, e o serviço pode sair do ar sem aviso.',
      'Você pode pedir a exclusão dos seus dados. Os detalhes de privacidade (LGPD) seguem na versão completa dos termos.',
    ]) list.append(el('li', undefined, line));
    details.append(list);

    const notice = el('p', 'vz-entry-notice',
      'Acesso experimental: sua identidade fica guardada só neste navegador. Ainda não há recuperação de conta — se você limpar os dados do navegador, usar outro aparelho ou sair, este nickname não poderá ser recuperado.');

    const challenge = el('div', 'vz-entry-challenge');
    const btn = el('button', 'vz-entry-go', 'Colaí na resenha');
    btn.type = 'submit';

    card.append(brand, nickLabel, nick, hint, err, adult.wrap, terms.wrap, details, notice, challenge, btn);
    root.append(card);
    document.body.append(root);

    let busy = false;
    let turnstileToken: string | undefined;
    const closed = !opts.state.signup;
    if (closed) err.textContent = 'O cadastro está fechado no momento. Volte mais tarde.';

    const valid = () => checkNickname(nick.value).ok && adult.box.checked && terms.box.checked;
    const refresh = () => { btn.disabled = closed || busy || !valid(); };
    nick.addEventListener('input', () => {
      const r = checkNickname(nick.value);
      nick.setAttribute('aria-invalid', String(!r.ok && nick.value.trim().length > 0));
      if (!closed) err.textContent = !r.ok && nick.value.trim().length >= 3 ? NICK_MESSAGES[r.error] : '';
      refresh();
    });
    adult.box.addEventListener('change', refresh);
    terms.box.addEventListener('change', refresh);
    refresh();
    queueMicrotask(() => nick.focus());

    card.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      busy = true; refresh();
      btn.textContent = 'Entrando…';
      const r = await signup(opts.fetch, { nickname: nick.value, terms: opts.state.terms, look: opts.look, turnstile: turnstileToken });
      busy = false;
      btn.textContent = 'Colaí na resenha';
      if (r.kind === 'ok') { root.remove(); resolve(r.me); return; }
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
    });
  });
}
