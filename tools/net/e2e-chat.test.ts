// E2E do chat público (P1.3a) com dois navegadores reais (agent-browser/Chromium) contra o Worker +
// RoomDO + D1 local (`wrangler dev`, AUTH_MODE=session). Confere o que é DESENHADO: o histórico no
// DOM (textContent) e os balões no canvas (PixiRenderer.chatBubbles), não só o que a sessão recebe.
// Teclado real: Enter abre/foca e envia, Esc tira o foco e fecha; WASD digitado não move o avatar.
// Evidência: docs/evidence/p1.3a/ (JSON + capturas).
//
//   npm run net:e2e-chat    (precisa do agent-browser; VZ_AGENT_BROWSER troca o comando)
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { startDevServer, type DevServer } from './devserver';

const OUT = 'docs/evidence/p1.3a';
const AB = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');
const PORT = Number(process.env.VZ_E2E_PORT ?? 8796);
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

const ANA = `vz-e2e-chat-ana-${process.pid}`;
const BIA = `vz-e2e-chat-bia-${process.pid}`;
const report: Record<string, unknown> = { kind: 'LOCAL (wrangler dev/workerd + D1 local + 2 Chromium headless via agent-browser; mesma máquina)', startedAt: new Date().toISOString() };

const entryOpen = (s: string) => js<boolean>(s, `!!document.querySelector('.vz-entry')`);
const online = (s: string, peers: number) => js<boolean>(s, `!!window.__vizin?.mp && __vizin.mp.transport.status === 'online' && __vizin.mp.peerCount === ${peers}`);
const typing = (s: string) => js<boolean>(s, 'document.activeElement === __vizin.chat.input');
const historyOpen = (s: string) => js<boolean>(s, `!document.querySelector('.vz-chat-logwrap').hidden`);
/** Histórico como está no DOM: nome e texto (textContent), estado. */
const history = (s: string) => js<Array<{ name: string; text: string; cls: string }>>(s, `JSON.stringify([...document.querySelectorAll('.vz-chat-msg')].map((li) => ({
  name: li.querySelector('.vz-chat-name').textContent, text: li.querySelector('.vz-chat-text').textContent, cls: li.className })))`);
const bubbles = (s: string) => js<Array<{ id: string; text: string; x: number; y: number }>>(s, 'JSON.stringify(__vizin.renderer.chatBubbles())');
const labelsH = (s: string) => js<Record<string, number>>(s, 'JSON.stringify(Object.fromEntries(__vizin.renderer.nameLabels().map((l) => [l.id, Math.round(l.h)])))');
const playerPos = (s: string) => js<{ x: number; y: number }>(s, 'JSON.stringify({ x: __vizin.player.pos.x, y: __vizin.player.pos.y })');
const note = (s: string) => js<string>(s, `(() => { const n = document.querySelector('.vz-chat-note'); return n.hidden ? '' : n.textContent; })()`);

async function signup(s: string, url: string, nick: string, peers: number): Promise<void> {
  ab(s, ['open', url]);
  await until(`entrada ${nick}`, () => entryOpen(s));
  ab(s, ['fill', '#vz-entry-nick', nick]);
  ab(s, ['check', '#vz-entry-adult']);
  ab(s, ['check', '#vz-entry-terms']);
  ab(s, ['click', '.vz-entry-go']);
  await until(`${nick} online`, () => online(s, peers) && !entryOpen(s));
}

/** Escreve pelo campo (fill dispara input) e envia com Enter de verdade. */
function say(s: string, text: string): void {
  if (!typing(s)) ab(s, ['press', 'Enter']);
  ab(s, ['fill', '.vz-chat-input', text]);
  ab(s, ['press', 'Enter']);
}

describe.skipIf(process.env.VZ_E2E === '0')('E2E: chat público (P1.3a)', () => {
  it('teclado, balões, histórico, texto hostil, silenciamento, limites, reconexão e emojis em dois navegadores', async () => {
    mkdirSync(OUT, { recursive: true });
    if (process.env.VZ_SKIP_BUILD !== '1') execSync('npx vite build', { stdio: 'ignore' });
    const dev: DevServer = await startDevServer(PORT, { probes: false, auth: { signup: true } });
    const url = `${dev.url}/?net=staging`;
    try {
      for (const s of [ANA, BIA]) ab(s, ['set', 'viewport', '1280', '800']);
      await signup(ANA, url, 'Ana.Teste', 0);
      await signup(BIA, url, 'Bia_Noite', 1);
      await until('Ana vê Bia', () => online(ANA, 1));
      const anaId = js<string>(ANA, '__vizin.mp.session.self.id');
      const anaLocal = js<string>(ANA, '__vizin.player.id');
      const remoteAna = `net:${anaId}`;
      // afasta Ana da porta para os balões não empilharem com os da Bia
      js(ANA, '__vizin.mp.moveTo({ x: 7, y: 6 })');
      await sleep(2500);

      // ---- teclado: Enter abre/foca; WASD digitado não move; Enter envia e mantém o foco ----
      expect(typing(ANA)).toBe(false);
      ab(ANA, ['press', 'Enter']);
      await until('Enter focou o chat', () => typing(ANA), 3000);
      const p0 = playerPos(ANA);
      ab(ANA, ['keyboard', 'type', 'wasd dddd oi Bia']);
      ab(ANA, ['keyboard', 'inserttext', ' 👋🏽']);
      await sleep(700);
      const p1 = playerPos(ANA);
      const typed = js<string>(ANA, '__vizin.chat.input.value');
      report.keyboard = { focusedByEnter: true, typed, posBefore: p0, posAfterTyping: p1, counter: js<string>(ANA, `document.querySelector('.vz-chat-count').textContent`) };
      expect(typed).toBe('wasd dddd oi Bia 👋🏽');
      expect(p1).toEqual(p0); // WASD virou texto, não movimento
      ab(ANA, ['press', 'Enter']);
      await until('Bia recebe', () => history(BIA).length === 0 && js<number>(BIA, '__vizin.chat.model.entries.length') === 1, 5000);
      expect(typing(ANA)).toBe(true); // continua digitando depois de enviar
      expect(js<string>(ANA, '__vizin.chat.input.value')).toBe('');

      // ---- balões desenhados nos dois navegadores ----
      await until('balão da Ana nos dois', () => bubbles(BIA).some((b) => b.id === remoteAna) && bubbles(ANA).some((b) => b.id === anaLocal), 5000);
      const bb = bubbles(BIA).find((b) => b.id === remoteAna)!;
      const lh = labelsH(BIA);
      report.bubbles = { onBia: bubbles(BIA), onAna: bubbles(ANA), blockHeightWithBubble: lh[remoteAna], blockHeightBia: lh[js<string>(BIA, '__vizin.player.id')] };
      expect(bb.text).toBe('wasd dddd oi Bia 👋🏽');
      expect(lh[remoteAna]).toBeGreaterThan(30); // nickname (16 px) + balão acima dele
      ab(BIA, ['screenshot', `${OUT}/bia-balao-da-ana.png`]);
      ab(ANA, ['screenshot', `${OUT}/ana-balao-proprio.png`]);

      // ---- histórico recolhível (Bia abre pelo botão) ----
      ab(BIA, ['click', '.vz-chat-toggle']);
      await until('histórico aberto', () => historyOpen(BIA), 3000);
      expect(history(BIA)).toEqual([{ name: 'Ana.Teste', text: 'wasd dddd oi Bia 👋🏽', cls: 'vz-chat-msg' }]);

      // ---- CA-04: texto hostil aparece como texto, nos dois lugares ----
      const hostile = ['<img src=x onerror="window.__pwn=1">', '<script>window.__pwn=2</script> **negrito** https://exemplo.com'];
      say(BIA, hostile[0]);
      await sleep(1700);
      say(BIA, hostile[1]);
      await until('hostis chegaram na Ana', () => js<number>(ANA, '__vizin.chat.model.entries.length') === 3, 5000);
      ab(ANA, ['press', 'Escape']); // tira o foco
      ab(ANA, ['click', '.vz-chat-toggle']);
      await until('histórico da Ana', () => historyOpen(ANA), 3000);
      const hA = history(ANA);
      const dom = js<{ imgs: number; scripts: number; links: number; pwn: unknown }>(ANA, `JSON.stringify({ imgs: document.querySelectorAll('.vz-chat img').length, scripts: document.querySelectorAll('.vz-chat script').length, links: document.querySelectorAll('.vz-chat a').length, pwn: window.__pwn ?? null })`);
      await until('balão hostil na Ana', () => bubbles(ANA).some((b) => b.text === hostile[1]), 5000);
      report.hostile = { historyAna: hA.slice(1), dom, bubbleOnAna: bubbles(ANA).find((b) => b.text === hostile[1]) };
      expect(hA.slice(1).map((h) => h.text)).toEqual(hostile);
      expect(dom).toEqual({ imgs: 0, scripts: 0, links: 0, pwn: null });
      ab(ANA, ['screenshot', `${OUT}/ana-texto-hostil.png`]);

      // ---- Esc: com foco, tira o foco; sem foco, fecha o histórico; depois WASD volta a mover ----
      ab(ANA, ['press', 'Enter']);
      await until('focado de novo', () => typing(ANA), 3000);
      ab(ANA, ['press', 'Escape']);
      await until('Esc tirou o foco', () => !typing(ANA), 3000);
      expect(historyOpen(ANA)).toBe(true);
      ab(ANA, ['press', 'Escape']);
      await until('Esc fechou o histórico', () => !historyOpen(ANA), 3000);
      const q0 = playerPos(ANA);
      for (let i = 0; i < 6; i++) ab(ANA, ['press', 'd']);
      await sleep(900);
      const q1 = playerPos(ANA);
      report.escape = { blurThenClose: true, moveAfterBlur: { from: q0, to: q1 } };
      expect(q1).not.toEqual(q0);

      // ---- silenciamento local: Bia silencia Ana; mensagens e balões somem só para Bia ----
      js(BIA, `(() => { [...document.querySelectorAll('.vz-chat-msg')].find((li) => li.querySelector('.vz-chat-name').textContent === 'Ana.Teste').querySelector('.vz-chat-mute').click(); return 1; })()`);
      await until('Bia silenciou', () => js<boolean>(BIA, `__vizin.chat.model.isMuted(${JSON.stringify(anaId)})`), 3000);
      expect(bubbles(BIA).some((b) => b.id === remoteAna)).toBe(false);
      await sleep(1600);
      say(ANA, 'mensagem para quem não silenciou');
      await until('eco na Ana', () => js<string>(ANA, `__vizin.chat.model.entries.find((e) => e.text === 'mensagem para quem não silenciou')?.state ?? ''`) === 'sent', 5000);
      await until('chegou na Bia (guardada)', () => js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text === 'mensagem para quem não silenciou').length`) === 1, 5000);
      await sleep(400);
      const muted = { history: history(BIA).map((h) => h.text), bubbleOfAna: bubbles(BIA).filter((b) => b.id === remoteAna), mutedRow: js<string>(BIA, `document.querySelector('.vz-chat-muted').textContent`) };
      expect(muted.history.some((t) => t === 'mensagem para quem não silenciou' || t.startsWith('wasd'))).toBe(false);
      expect(muted.bubbleOfAna).toEqual([]);
      ab(BIA, ['screenshot', `${OUT}/bia-ana-silenciada.png`]);
      js(BIA, `(() => { document.querySelector('.vz-chat-unmute').click(); return 1; })()`);
      await until('desfeito', () => history(BIA).some((h) => h.text === 'mensagem para quem não silenciou'), 3000);
      report.mute = { ...muted, afterUnmute: history(BIA).map((h) => h.text) };

      // ---- limites: rajada de 3; a 4ª é segurada pelo cliente; 201 caracteres recusados ----
      await sleep(4600); // fichas cheias de novo
      // 4 envios seguidos pelo formulário, no mesmo quadro (o agent-browser é lento demais para uma rajada)
      js(ANA, `(() => { const i = __vizin.chat.input; for (let k = 1; k <= 4; k++) { i.value = 'rajada ' + k; i.dispatchEvent(new Event('input')); i.form.requestSubmit(); } return 1; })()`);
      const flood = note(ANA);
      await sleep(1000);
      const sentBurst = js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text.startsWith('rajada')).length`);
      // CA-07: cliente modificado (sem o limitador de cortesia) manda 10 de uma vez direto pela sessão
      await sleep(4600);
      js(ANA, `(() => { for (let k = 1; k <= 10; k++) __vizin.mp.session.chat('flood ' + k); return 1; })()`);
      await sleep(1500);
      const floodArrived = js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text.startsWith('flood')).length`);
      const anaStillOnline = online(ANA, 1);
      ab(ANA, ['fill', '.vz-chat-input', 'a'.repeat(201)]);
      const over = js<{ count: string; over: string }>(ANA, `JSON.stringify({ count: document.querySelector('.vz-chat-count').textContent, over: document.querySelector('.vz-chat-count').dataset.over })`);
      await sleep(1600);
      ab(ANA, ['press', 'Enter']);
      await sleep(600);
      const tooLong = note(ANA);
      const longArrived = js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text.startsWith('aaaa')).length`);
      report.limits = { burstNote: flood, burstArrived: sentBurst, serverFlood: { sent: 10, arrived: floodArrived, anaStillOnline }, counter201: over, tooLongNote: tooLong, tooLongArrived: longArrived };
      expect(sentBurst).toBe(3);
      expect(floodArrived).toBeLessThanOrEqual(3);
      expect(anaStillOnline).toBe(true); // 7 recusas não chegam ao fechamento por suspeita
      expect(flood).toMatch(/Calma/);
      expect(over).toEqual({ count: '201/200', over: '1' });
      expect(tooLong).toMatch(/longa demais/);
      expect(longArrived).toBe(0);
      ab(ANA, ['fill', '.vz-chat-input', '']);

      // ---- emojis compostos: contam como 1 caractere; chegam íntegros ----
      await sleep(4600);
      const emoji = '👨‍👩‍👧 🇧🇷 🏳️‍🌈 🏴󠁧󠁢󠁳󠁣󠁴󠁿 ✨';
      say(ANA, emoji);
      await until('emoji na Bia', () => bubbles(BIA).some((b) => b.id === remoteAna && b.text === emoji), 5000);
      report.emoji = { sent: emoji, bia: history(BIA).at(-1), graphemes: js<number>(ANA, `[...new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(${JSON.stringify(emoji)})].length`) };
      expect(history(BIA).at(-1)!.text).toBe(emoji);
      ab(BIA, ['screenshot', `${OUT}/bia-emojis.png`]);

      // ---- reconexão: a conexão da Ana cai; a mensagem digitada sai uma única vez ----
      await sleep(1600);
      js(ANA, '(() => { __vizin.mp.transport.ws.close(); return 1; })()');
      await until('Ana offline', () => js<string>(ANA, '__vizin.mp.transport.status') !== 'online', 5000);
      say(ANA, 'digitada durante a queda');
      await until('Ana reconectada', () => online(ANA, 1), 30_000);
      await until('saiu depois da volta', () => js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text === 'digitada durante a queda').length`) >= 1, 10_000);
      await sleep(1500);
      const recon = {
        arrivedOnBia: js<number>(BIA, `__vizin.chat.model.entries.filter((e) => e.text === 'digitada durante a queda').length`),
        stateOnAna: js<string>(ANA, `__vizin.chat.model.entries.find((e) => e.text === 'digitada durante a queda')?.state`),
        welcomes: js<number>(ANA, '__vizin.mp.session.stats.welcomes'),
      };
      report.reconnect = recon;
      expect(recon).toMatchObject({ arrivedOnBia: 1, stateOnAna: 'sent' });

      // ---- layout responsivo (tela estreita) ----
      js(BIA, '(() => { __vizin.chat.setHistory(false); return 1; })()');
      ab(BIA, ['set', 'viewport', '390', '844']);
      await sleep(600);
      const narrow = js<{ chat: DOMRect; me: DOMRect | null }>(BIA, `JSON.stringify({ chat: document.querySelector('.vz-chat').getBoundingClientRect(), me: document.querySelector('.vz-me')?.getBoundingClientRect() ?? null })`);
      report.responsive = narrow;
      expect(narrow.chat.left).toBeGreaterThanOrEqual(0);
      expect(narrow.chat.right).toBeLessThanOrEqual(390);
      if (narrow.me) expect(narrow.me.bottom <= narrow.chat.top + 1 || narrow.me.top >= narrow.chat.bottom).toBe(true);
      ab(BIA, ['screenshot', `${OUT}/bia-tela-estreita.png`]);
      report.ok = true;
    } finally {
      for (const s of [ANA, BIA]) { try { ab(s, ['close']); } catch { /* já fechada */ } }
      await dev.stop();
      report.finishedAt = new Date().toISOString();
      writeFileSync(`${OUT}/e2e-chat.json`, JSON.stringify(report, null, 2) + '\n');
    }
  }, 300_000);
});
