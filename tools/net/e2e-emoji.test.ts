// E2E do seletor de emojis do chat (P1.3a) com dois navegadores reais (agent-browser/Chromium):
// Ana no desktop (1280×800, mouse e teclado) e Bia num celular emulado (iPhone 14: toque, tela
// estreita). Confere no DOM e no canvas: inserção no cursor sem perder texto nem foco, Esc e clique
// externo fechando, recentes guardados no navegador, limite de 200, movimento travado e a mensagem
// chegando ao outro navegador (histórico e balão). Evidência: docs/evidence/p1.3a-emoji/.
//
//   npm run net:e2e-emoji    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';

const OUT = 'docs/evidence/p1.3a-emoji';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8797);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ab(session: string, args: string[], input?: string): string {
  return execFileSync(AB[0], [...AB.slice(1), '--session', session, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
}
function js<T = unknown>(session: string, code: string): T {
  const out = ab(session, ['--json', 'eval', '--stdin'], code);
  const r = JSON.parse(out) as { success: boolean; data?: { result: unknown }; error?: string };
  if (!r.success) throw new Error(`eval falhou em ${session}: ${r.error}`);
  const v = r.data!.result;
  return (typeof v === 'string' && /^[[{"]/.test(v) ? JSON.parse(v) : v) as T;
}
async function until(what: string, fn: () => boolean, ms = 20_000): Promise<number> {
  const t = Date.now();
  for (;;) {
    try { if (fn()) return Date.now() - t; } catch { /* página ainda carregando */ }
    if (Date.now() - t > ms) throw new Error(`tempo esgotado: ${what}`);
    await sleep(200);
  }
}

const ANA = `vz-e2e-emoji-ana-${process.pid}`;
const BIA = `vz-e2e-emoji-bia-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser: desktop 1280×800 e iPhone 14 emulado; mesma máquina)', startedAt: new Date().toISOString() };

const entryOpen = (s: string) => js<boolean>(s, `!!document.querySelector('.vz-entry')`);
const online = (s: string, peers: number) => js<boolean>(s, `!!window.__vizin?.mp && __vizin.mp.transport.status === 'online' && __vizin.mp.peerCount === ${peers}`);
const focusedInput = (s: string) => js<boolean>(s, 'document.activeElement === __vizin.chat.input');
const panelOpen = (s: string) => js<boolean>(s, `!document.querySelector('.vz-emoji-panel').hidden`);
const field = (s: string) => js<{ value: string; caret: number; count: string }>(s, `JSON.stringify({ value: __vizin.chat.input.value, caret: __vizin.chat.input.selectionStart, count: document.querySelector('.vz-chat-count').textContent })`);
const playerPos = (s: string) => js<{ x: number; y: number }>(s, 'JSON.stringify({ x: __vizin.player.pos.x, y: __vizin.player.pos.y })');
const note = (s: string) => js<string>(s, `(() => { const n = document.querySelector('.vz-chat-note'); return n.hidden ? '' : n.textContent; })()`);
const rect = (s: string, sel: string) => js<DOMRect>(s, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`);
const tab = (s: string) => js<string>(s, `document.querySelector('.vz-emoji-tab[aria-selected="true"]').dataset.tab`);
const emojiSel = (e: string) => `.vz-emoji[aria-label="${e}"]`;
/** Clique real num emoji; antes, rola a grade até ele (como a pessoa faria com a roda ou o dedo). */
function pick(s: string, e: string): void {
  js(s, `(() => { document.querySelector(${JSON.stringify(emojiSel(e))}).scrollIntoView({ block: 'nearest' }); return 1; })()`);
  ab(s, ['click', emojiSel(e)]);
}

async function signup(s: string, url: string, nick: string, peers: number): Promise<void> {
  ab(s, ['open', url]);
  await until(`entrada ${nick}`, () => entryOpen(s));
  ab(s, ['fill', '#vz-entry-nick', nick]);
  ab(s, ['check', '#vz-entry-adult']);
  ab(s, ['check', '#vz-entry-terms']);
  ab(s, ['click', '.vz-entry-go']);
  await until(`${nick} online`, () => online(s, peers) && !entryOpen(s));
}

describe.skipIf(process.env.VZ_E2E === '0')('E2E: seletor de emojis do chat (P1.3a)', () => {
  it('cursor, foco, Esc, clique externo, recentes, limite, teclado, toque e entrega em dois navegadores', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, auth: { signup: true } });
    const url = `${dev.url}/?net=staging`;
    try {
      ab(ANA, ['set', 'viewport', '1280', '800']);
      ab(BIA, ['set', 'device', 'iPhone 14']);
      await signup(ANA, url, 'Ana.Emoji', 0);
      await signup(BIA, url, 'Bia_Toque', 1);
      await until('Ana vê Bia', () => online(ANA, 1));
      const anaId = js<string>(ANA, '__vizin.mp.session.self.id');
      js(ANA, '__vizin.mp.moveTo({ x: 7, y: 6 })');
      await sleep(2500);

      // ---- desktop: botão ao lado do campo; painel acima da barra; foco continua no campo ----
      ab(ANA, ['press', 'Enter']);
      await until('campo focado', () => focusedInput(ANA), 3000);
      ab(ANA, ['keyboard', 'type', 'oi tudo bem']);
      js(ANA, '(() => { __vizin.chat.input.setSelectionRange(2, 2); return 1; })()');
      const p0 = playerPos(ANA);
      ab(ANA, ['click', '.vz-emoji-btn']);
      await until('painel aberto', () => panelOpen(ANA), 3000);
      const btn = rect(ANA, '.vz-emoji-btn');
      const input = rect(ANA, '.vz-chat-input');
      const panel = rect(ANA, '.vz-emoji-panel');
      const form = rect(ANA, '.vz-chat-form');
      const layout = { btnRightOfInput: btn.left >= input.right - 1, panelAboveForm: panel.bottom <= form.top + 1, panel, viewport: [1280, 800], firstTab: tab(ANA), focusKept: focusedInput(ANA) };
      expect(layout).toMatchObject({ btnRightOfInput: true, panelAboveForm: true, firstTab: 'carinhas', focusKept: true });
      expect(panel.top).toBeGreaterThanOrEqual(0);
      ab(ANA, ['screenshot', `${OUT}/ana-painel-aberto.png`]);

      pick(ANA, '😀');
      const afterPick = field(ANA);
      expect(afterPick).toEqual({ value: 'oi😀 tudo bem', caret: 4, count: '12/200' });
      expect(focusedInput(ANA)).toBe(true);
      ab(ANA, ['keyboard', 'type', '!']); // a digitação continua no cursor
      expect(field(ANA).value).toBe('oi😀! tudo bem');
      ab(ANA, ['keyboard', 'type', 'wasd']); // WASD com o painel aberto: texto, nunca movimento
      await sleep(500);
      expect(playerPos(ANA)).toEqual(p0);
      report.desktopInsert = { layout, afterPick, typedAfter: field(ANA), posUnchanged: true };

      // ---- outra categoria; emojis compostos contam 1 ----
      ab(ANA, ['click', '.vz-emoji-tab[data-tab="coracoes"]']);
      expect(tab(ANA)).toBe('coracoes');
      expect(focusedInput(ANA)).toBe(true);
      js(ANA, '(() => { const i = __vizin.chat.input; i.setSelectionRange(i.value.length, i.value.length); return 1; })()');
      pick(ANA, '🇧🇷');
      pick(ANA, '❤️‍🔥');
      const composed = field(ANA);
      expect(composed.value).toBe('oi😀!wasd tudo bem🇧🇷❤️‍🔥');
      expect(composed.count).toBe('19/200'); // bandeira e coração com ZWJ contam 1 cada

      // ---- Esc fecha só o painel (foco fica no campo, texto intacto) ----
      ab(ANA, ['press', 'Escape']);
      await until('Esc fechou', () => !panelOpen(ANA), 3000);
      expect(focusedInput(ANA)).toBe(true);
      expect(field(ANA).value).toBe(composed.value);

      // ---- recentes: o mais novo primeiro, guardados no navegador ----
      ab(ANA, ['click', '.vz-emoji-btn']);
      await until('reaberto', () => panelOpen(ANA), 3000);
      expect(tab(ANA)).toBe('recentes');
      const recents = js<string[]>(ANA, `JSON.stringify([...document.querySelectorAll('.vz-emoji')].map((b) => b.textContent))`);
      const stored = js<string[]>(ANA, `localStorage.getItem('vz.chat.emojiRecent')`);
      expect(recents).toEqual(['❤️‍🔥', '🇧🇷', '😀']);
      expect(stored).toEqual(recents);
      report.recents = { shown: recents, localStorage: stored };

      // ---- clique externo (no mundo) fecha ----
      ab(ANA, ['click', 'canvas']);
      await until('clique fora fechou', () => !panelOpen(ANA), 3000);
      expect(field(ANA).value).toBe(composed.value); // nada se perde
      // o clique no mundo também anda (comportamento normal): espera a Ana parar
      let last = playerPos(ANA);
      await until('Ana parada', () => { const p = playerPos(ANA); const still = p.x === last.x && p.y === last.y; last = p; return still; }, 15_000);

      // ---- só teclado: Tab até o botão, Enter abre com foco na grade, setas, Enter insere, Esc volta ----
      js(ANA, '(() => { document.querySelector(".vz-emoji-btn").focus(); return 1; })()');
      js(ANA, '(() => { const i = __vizin.chat.input; i.setSelectionRange(0, 0); return 1; })()');
      ab(ANA, ['press', 'Enter']);
      await until('aberto pelo teclado', () => panelOpen(ANA), 3000);
      const inGrid = js<string>(ANA, 'document.activeElement.textContent');
      expect(inGrid).toBe('❤️‍🔥');
      const p1 = playerPos(ANA);
      ab(ANA, ['press', 'ArrowRight']);
      ab(ANA, ['press', 'KeyW']);
      ab(ANA, ['press', 'KeyC']); // atalho do editor: não abre com o foco no seletor
      await sleep(500);
      expect(playerPos(ANA)).toEqual(p1);
      expect(js<boolean>(ANA, '!!__vizin.editor()')).toBe(false);
      expect(js<string>(ANA, 'document.activeElement.textContent')).toBe('🇧🇷');
      ab(ANA, ['press', 'Enter']);
      expect(field(ANA).value).toBe(`🇧🇷${composed.value}`);
      ab(ANA, ['press', 'Escape']);
      await until('Esc pelo teclado fechou', () => !panelOpen(ANA), 3000);
      expect(focusedInput(ANA)).toBe(true);
      report.keyboard = { firstFocused: inGrid, arrowRightTo: '🇧🇷', inserted: field(ANA).value, posUnchanged: true, editorOpened: false };

      // ---- envio: chega à Bia como texto, com balão ----
      const final = field(ANA).value;
      ab(ANA, ['press', 'Enter']);
      await until('Bia recebeu', () => js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text === ${JSON.stringify(final)}).length`) === 1, 5000);
      await until('balão na Bia', () => js<boolean>(BIA, `__vizin.renderer.chatBubbles().some((b) => b.id === 'net:${anaId}' && b.text === ${JSON.stringify(final)})`), 5000);
      expect(field(ANA).value).toBe('');
      expect(panelOpen(ANA)).toBe(false);
      report.delivered = { text: final, onBia: true, bubbleOnBia: true };

      // ---- limite de 200: o emoji não entra e o aviso aparece ----
      await sleep(1600);
      ab(ANA, ['fill', '.vz-chat-input', 'x'.repeat(200)]);
      ab(ANA, ['click', '.vz-emoji-btn']);
      await until('aberto no limite', () => panelOpen(ANA), 3000);
      ab(ANA, ['click', '.vz-emoji']);
      const limit = { field: field(ANA), note: note(ANA) };
      expect(limit.field.value).toBe('x'.repeat(200));
      expect(limit.field.count).toBe('200/200');
      expect(limit.note).toBe('Limite de 200 caracteres.');
      report.limit = { count: limit.field.count, note: limit.note };
      ab(ANA, ['press', 'Escape']);
      ab(ANA, ['fill', '.vz-chat-input', '']);
      ab(ANA, ['press', 'Escape']);

      // ---- celular (toque, 390 px): painel cabe na tela, alvos ≥ 40 px, insere e envia ----
      const coarse = js<boolean>(BIA, `matchMedia('(pointer: coarse)').matches`);
      const vw = js<number>(BIA, 'innerWidth');
      ab(BIA, ['click', '.vz-emoji-btn']);
      await until('painel no celular', () => panelOpen(BIA), 3000);
      const mp = rect(BIA, '.vz-emoji-panel');
      const cell = rect(BIA, '.vz-emoji');
      const mform = rect(BIA, '.vz-chat-form');
      const mobile = { coarse, viewportW: vw, panel: mp, cell: { w: Math.round(cell.width), h: Math.round(cell.height) }, keyboardNotForced: !focusedInput(BIA) };
      expect(mp.left).toBeGreaterThanOrEqual(0);
      expect(mp.right).toBeLessThanOrEqual(vw);
      expect(mp.top).toBeGreaterThanOrEqual(0);
      expect(mp.bottom).toBeLessThanOrEqual(mform.top + 1);
      expect(cell.height).toBeGreaterThanOrEqual(40);
      if (coarse) expect(mobile.keyboardNotForced).toBe(true); // toque: abrir não chama o teclado virtual
      const bp = playerPos(BIA);
      ab(BIA, ['click', '.vz-emoji-tab[data-tab="comida"]']);
      pick(BIA, '🍕');
      pick(BIA, '🧋');
      expect(field(BIA).value).toBe('🍕🧋');
      expect(field(BIA).count).toBe('2/200');
      expect(playerPos(BIA)).toEqual(bp);
      ab(BIA, ['screenshot', `${OUT}/bia-celular-painel.png`]);
      ab(BIA, ['click', '.vz-chat-send']);
      await until('Ana recebeu do celular', () => js<number>(ANA, `__vizin.chat.model.entries.filter((e) => e.text === '🍕🧋').length`) === 1, 5000);
      expect(panelOpen(BIA)).toBe(false);
      report.mobile = { ...mobile, sent: '🍕🧋', arrivedOnAna: true };

      // ---- regressão rápida do chat: Enter/Esc e WASD voltam ao normal depois do seletor ----
      ab(ANA, ['press', 'Escape']);
      await until('sem foco', () => !focusedInput(ANA), 3000);
      const q0 = playerPos(ANA);
      for (let i = 0; i < 6; i++) ab(ANA, ['press', 'd']);
      await sleep(900);
      const q1 = playerPos(ANA);
      expect(q1.x !== q0.x || q1.y !== q0.y).toBe(true);
      report.regression = { wasdMovesAfterClose: true };
      ab(ANA, ['screenshot', `${OUT}/ana-depois.png`]);
      report.ok = true;
    } finally {
      for (const s of [ANA, BIA]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-emoji.json`, JSON.stringify(report, null, 2) + '\n');
    }
  }, 300_000);
});
