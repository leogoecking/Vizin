// Alpha experimental: multiplayer como padrão (escolha do modo de rede), saída offline, textos
// mínimos publicados como arquivos estáticos e o esquema que permite vincular e-mail/Google depois.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { chooseNet, offlineHref, type HealthFetch } from '../src/net/mode';
import { TERMS_VERSION } from '../server/src/auth/store';
import { CHAT_RETENTION_MS, RESUME_MS } from '../server/src/room/core';
import { SESSION_RENEW_MS, SESSION_TTL_MS } from '../server/src/auth/primitives';

const health = (body: unknown, status = 200): HealthFetch => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const never: HealthFetch = () => { throw new Error('não deveria consultar o servidor'); };
const q = (s: string) => new URLSearchParams(s);

describe('escolha do modo de rede', () => {
  it('sem parâmetros e com o servidor em modo sessão e multiplayer aberto: online por padrão', async () => {
    expect(await chooseNet(q(''), health({ ok: true, proto: 2, mp: true, auth: 'session' }))).toEqual({ net: 'staging', auth: 'session' });
  });
  it('consulta só /api/health da mesma origem, sem cache', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    await chooseNet(q(''), async (i, init) => { calls.push([i, init]); return new Response('{}'); });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('/api/health');
    expect(calls[0][1]).toMatchObject({ cache: 'no-store' });
  });
  it('?net=off, ?room e ?scene ficam offline sem consultar o servidor', async () => {
    for (const s of ['net=off', 'room=test', 'room=a-resenha', 'debug=1&scene=compare', 'net=qualquer']) {
      expect(await chooseNet(q(s), never)).toEqual({ net: null });
    }
  });
  it('?net=staging e ?net=local seguem como na P1.0', async () => {
    expect(await chooseNet(q('net=staging'), never)).toEqual({ net: 'staging' });
    expect(await chooseNet(q('net=local'), never)).toEqual({ net: 'local' });
  });
  it('multiplayer fechado pelo orçamento (mp: false): offline com o motivo', async () => {
    expect(await chooseNet(q(''), health({ ok: true, mp: false, auth: 'session' }))).toEqual({ net: null, reason: 'closed' });
  });
  it('modo token (convites da P1.0): offline sem aviso; o convite continua por ?net=staging#token=…', async () => {
    expect(await chooseNet(q(''), health({ ok: true, mp: true, auth: 'token' }))).toEqual({ net: null });
  });
  it('servidor indisponível, erro HTTP, HTML no lugar de JSON (npm run dev) ou tempo esgotado: offline', async () => {
    const unavailable = { net: null, reason: 'unavailable' };
    expect(await chooseNet(q(''), async () => { throw new TypeError('rede'); })).toEqual(unavailable);
    expect(await chooseNet(q(''), health({ error: 'x' }, 503))).toEqual(unavailable);
    expect(await chooseNet(q(''), health('<!doctype html><html></html>'))).toEqual(unavailable);
    expect(await chooseNet(q(''), health({ ok: false, mp: true, auth: 'session' }))).toEqual(unavailable);
    const hang: HealthFetch = (_i, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abort'))));
    expect(await chooseNet(q(''), hang, 20)).toEqual(unavailable);
  });
  it('"jogar offline" leva à mesma página com ?net=off, preservando o resto', () => {
    expect(offlineHref('https://exemplo.test/')).toBe('https://exemplo.test/?net=off');
    expect(offlineHref('https://exemplo.test/?debug=1&net=staging#x')).toBe('https://exemplo.test/?debug=1&net=off#x');
  });
});

describe('cliente: padrão online e saídas offline', () => {
  const main = readFileSync('src/main.ts', 'utf8');
  const mp = readFileSync('src/net/mp.ts', 'utf8');
  const entry = readFileSync('src/account/entry.ts', 'utf8');
  it('o main.ts escolhe a rede por chooseNet (não mais só por ?net)', () => {
    expect(main).toMatch(/const NET_CHOICE = await chooseNet\(params,/);
    expect(main).toMatch(/const NET = NET_CHOICE\.net;/);
    expect(main).not.toMatch(/const NET = params\.get\('net'\)/);
  });
  it('a tela de entrada oferece "Explorar offline" e resolve com null', () => {
    expect(entry).toMatch(/Promise<Me \| null>/);
    expect(entry).toMatch(/Explorar offline/);
    expect(entry).toMatch(/resolve\(null\)/);
    expect(main).toMatch(/showOfflineNotice\('chosen'\)/);
    expect(main).toMatch(/showOfflineNotice\('unavailable'\)/);
  });
  it('sala cheia e multiplayer fechado oferecem o modo offline', () => {
    expect(mp).toMatch(/st === 'full' \|\| st === 'closed'.*offlineHref/);
  });
  it('a declaração de 18+ e o aceite dos termos continuam obrigatórios para entrar', () => {
    expect(entry).toMatch(/checkNickname\(nick\.value\)\.ok && adult\.box\.checked && terms\.box\.checked/);
  });
});

describe('textos mínimos da alpha', () => {
  const pages = ['termos', 'privacidade', 'regras'].map((n) => `public/alpha/${n}.html`);
  it('existem, levam a versão atual dos termos e se ligam entre si', () => {
    for (const p of pages) {
      const html = readFileSync(p, 'utf8');
      expect(html, p).toContain(`Versão ${TERMS_VERSION}`);
      expect(html, p).toContain('<html lang="pt-BR">');
      expect(html, p).toContain('<meta name="robots" content="noindex">');
      for (const other of ['termos.html', 'privacidade.html', 'regras.html']) expect(html, p).toContain(`href="${other}"`);
      expect(html, p).not.toMatch(/<script|<iframe|https?:\/\//i); // estático, sem terceiros
    }
  });
  it('a tela de entrada aponta para os três textos, que existem', () => {
    const entry = readFileSync('src/account/entry.ts', 'utf8');
    for (const href of entry.match(/\/alpha\/[a-z]+\.html/g) ?? []) expect(existsSync(`public${href}`), href).toBe(true);
    expect((entry.match(/\/alpha\/[a-z]+\.html/g) ?? []).length).toBe(3);
  });
  it('cobrem idade, limite da sala, retenção do chat, Turnstile, direitos da LGPD e sanções', () => {
    const all = pages.map((p) => readFileSync(p, 'utf8')).join('\n');
    for (const s of ['18 anos', 'até 25 pessoas', '72 horas', 'Turnstile', 'art. 18', 'suspensão', 'modo offline', '__Host-vz_session']) expect(all).toContain(s);
  });
  it('a privacidade descreve a retenção que o código implementa', () => {
    const priv = readFileSync('public/alpha/privacidade.html', 'utf8');
    expect(CHAT_RETENTION_MS).toBe(72 * 3600_000);
    expect(SESSION_TTL_MS).toBe(30 * 24 * 3600_000);
    expect(SESSION_RENEW_MS).toBe(24 * 3600_000);
    for (const s of ['72 horas', 'limpeza física acontece em desconexões posteriores', '30 dias a partir da criação ou da última renovação',
      'no máximo uma vez por dia', 'registro expirado é removido gradualmente', 'Contadores diários com mais de dois dias e horários com mais de duas horas',
      'Workers Logs', 'até 7 dias no plano gratuito', 'sem o nickname']) expect(priv).toContain(s);
  });
  it('descreve a comprovação de titularidade com sessão válida e o atendimento quando o código é perdido', () => {
    const priv = readFileSync('public/alpha/privacidade.html', 'utf8');
    for (const s of ['href="/api/account/proof"', 'enquanto sua sessão estiver válida', 'identificador de visitante (<code>userId</code>)',
      'Conferimos o código', 'Se perdeu a sessão ou o código, você ainda pode enviar seu pedido',
      'O nickname sozinho não comprova titularidade', 'Se não for possível atender à solicitação, informaremos o motivo']) expect(priv).toContain(s);
    expect(readFileSync('public/alpha/termos.html', 'utf8')).toContain('código de titularidade');
  });
  it('descreve o acesso como visitante, a persistência local e os limites de moderação', () => {
    const termos = readFileSync('public/alpha/termos.html', 'utf8');
    const priv = readFileSync('public/alpha/privacidade.html', 'utf8');
    const regras = readFileSync('public/alpha/regras.html', 'utf8');
    expect(RESUME_MS).toBe(60_000);
    for (const s of ['Não há cadastro de conta permanente', '60 segundos após a desconexão', 'você o libera imediatamente',
      'Não há reserva permanente de nickname', 'armazenamento local do navegador']) expect(termos).toContain(s);
    for (const s of ['A aparência de visitante não fica cadastrada no D1', 'permanecem no armazenamento local do navegador mesmo após sair',
      'A exclusão no servidor não limpa automaticamente o navegador']) expect(priv).toContain(s);
    for (const s of ['O efeito é local', 'A suspensão bloqueia a identidade daquela sessão',
      'a mesma pessoa pode tentar voltar criando outra sessão']) expect(regras).toContain(s);
  });
  it('controlador e contato preenchidos: sem campos pendentes; contato como mailto, o mesmo nos três textos', () => {
    const texts = Object.fromEntries(pages.map((p) => [p, readFileSync(p, 'utf8')]));
    const all = Object.values(texts).join('\n');
    expect(all).not.toMatch(/A DEFINIR|\[[A-ZÇÃÕ ]{6,}\]/);
    const controller = /Controlador:\s*([^.<]+)/.exec(texts['public/alpha/privacidade.html'])?.[1].trim();
    expect(controller).toMatch(/^\S+\s+\S+/);
    expect(texts['public/alpha/termos.html']).toContain(`Controlador dos dados: ${controller}.`);
    const links = [...all.matchAll(/<a href="mailto:([^"?]+)">([^<]+)<\/a>/g)];
    for (const p of pages) expect(texts[p], p).toMatch(/href="mailto:/); // os três oferecem o contato
    expect(links.length).toBeGreaterThanOrEqual(4);
    const addrs = new Set(links.map((m) => m[1]));
    expect(addrs.size).toBe(1); // um único canal
    const [addr] = addrs;
    expect(addr).toMatch(/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/);
    for (const m of links) expect(m[2]).toBe(m[1]); // o texto visível é o próprio endereço
  });
  it('a versão dos termos mudou junto com os textos (novas entradas exigem o novo aceite)', () => {
    expect(TERMS_VERSION).toBe('2026-12-alpha3');
  });
});

describe('vinculação futura (e-mail/Google) sem perder a aparência', () => {
  const sql = readFileSync('server/migrations/0001_identidade.sql', 'utf8');
  it('identidades externas apontam para users.id; a aparência é do usuário, não do método de entrada', () => {
    expect(sql).toMatch(/CREATE TABLE identities \(\s*provider\s+TEXT NOT NULL,\s*subject\s+TEXT NOT NULL,\s*user_id\s+TEXT NOT NULL REFERENCES users \(id\)/);
    expect(sql).toMatch(/PRIMARY KEY \(provider, subject\)/);
    expect(sql).toMatch(/CREATE TABLE looks \(\s*user_id\s+TEXT PRIMARY KEY REFERENCES users \(id\)/);
    expect(sql).toMatch(/CREATE TABLE sessions \([^;]*user_id\s+TEXT NOT NULL REFERENCES users \(id\)/);
  });
});
