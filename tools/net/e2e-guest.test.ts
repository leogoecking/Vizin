import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { startDevServer } from './devserver';

const browser = process.env.VZ_AGENT_BROWSER ?? 'agent-browser';
const sessions = [`vz-guest-a-${process.pid}`, `vz-guest-b-${process.pid}`];
const output = 'evidence/p1.2a-visitante';
const run = (session: string, ...args: string[]) => execFileSync(browser, ['--session', session, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
const evaluate = (session: string, code: string): unknown => {
  const response = JSON.parse(execFileSync(browser, ['--session', session, '--json', 'eval', '--stdin'], { input: code, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 }));
  if (!response.success) throw new Error('avaliação do navegador falhou');
  return response.data.result;
};
async function until(session: string, code: string) {
  const start = Date.now();
  while (!evaluate(session, code)) {
    if (Date.now() - start > 25_000) throw new Error('estado esperado não apareceu');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('entrada visitante em dois navegadores', () => {
  it('acessa, recusa o nome ocupado e libera na saída', async () => {
    mkdirSync(output, { recursive: true });
    rmSync(`${output}/nickname-ocupado.png`, { force: true });
    const port = Number(process.env.VZ_E2E_PORT ?? 8975);
    const server = await startDevServer(port, { auth: { signup: true } });
    try {
      for (const session of sessions) {
        run(session, 'set', 'viewport', '1280', '800');
        run(session, 'open', `${server.url}/?net=staging`);
        await until(session, "!!document.querySelector('#vz-entry-nick')");
        run(session, 'fill', '#vz-entry-nick', 'Visita.Teste');
        run(session, 'check', '#vz-entry-adult');
        run(session, 'check', '#vz-entry-terms');
        if (session === sessions[0]) run(session, 'screenshot', `${output}/entrada.png`);
        if (session === sessions[1]) evaluate(session, `(() => {
          const original = window.fetch.bind(window);
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          window.__releaseEntry = release;
          window.fetch = async (...args) => { if (args[0] === '/api/session' && args[1]?.method === 'POST') await gate; return original(...args); };
          return true;
        })()`);
        run(session, 'click', '.vz-entry-go');
        if (session === sessions[1]) {
          expect(evaluate(session, "({ text: document.querySelector('.vz-entry-go')?.textContent, busy: document.querySelector('.vz-entry-card')?.getAttribute('aria-busy'), visibility: getComputedStyle(document.querySelector('#app')).visibility, error: document.querySelector('#vz-entry-err')?.textContent })")).toEqual({ text: 'Entrando…', busy: 'true', visibility: 'hidden', error: '' });
          evaluate(session, 'window.__releaseEntry()');
        }
        if (session === sessions[0]) await until(session, "window.__vizin?.mp?.transport.status === 'online'");
      }
      await until(sessions[1], "document.querySelector('#vz-entry-err')?.textContent === 'Este nickname já está em uso. Escolha outro.'");
      run(sessions[1], 'screenshot', `${output}/nickname-ocupado.png`);
      expect(existsSync(`${output}/nickname-ocupado.png`)).toBe(true);
      expect(evaluate(sessions[1], "document.querySelector('#vz-entry-nick').value")).toBe('Visita.Teste');
      expect(evaluate(sessions[1], "document.activeElement === document.querySelector('#vz-entry-nick')")).toBe(true);
      expect(evaluate(sessions[1], "document.querySelector('#vz-entry-adult').checked && document.querySelector('#vz-entry-terms').checked")).toBe(true);
      expect(evaluate(sessions[1], "getComputedStyle(document.querySelector('#app')).visibility")).toBe('hidden');
      run(sessions[1], 'fill', '#vz-entry-nick', 'Outra.Visita');
      run(sessions[1], 'click', '.vz-entry-go');
      await until(sessions[1], "window.__vizin?.mp?.transport.status === 'online'");
      expect(evaluate(sessions[1], "!document.querySelector('.vz-entry') && getComputedStyle(document.querySelector('#app')).visibility === 'visible'")).toBe(true);
      run(sessions[1], 'reload');
      await until(sessions[1], "window.__vizin?.mp?.transport.status === 'online'");
      expect(evaluate(sessions[1], "!document.querySelector('.vz-entry')")).toBe(true);
      run(sessions[0], 'find', 'role', 'button', 'click', '--name', 'Personalizar');
      run(sessions[0], 'find', 'role', 'radio', 'click', '--name', 'Cacau');
      run(sessions[0], 'find', 'role', 'button', 'click', '--name', 'Salvar');
      const savedLook = evaluate(sessions[0], 'JSON.stringify(window.__vizin.player.look)');
      run(sessions[0], 'find', 'role', 'button', 'click', '--name', 'Fechar editor');
      run(sessions[0], 'click', '.vz-guest-leave');
      await until(sessions[0], "!!document.querySelector('#vz-entry-nick')");
      expect(evaluate(sessions[0], "document.querySelector('#vz-entry-nick').value")).toBe('Visita.Teste');
      expect(evaluate(sessions[0], "JSON.stringify(JSON.parse(localStorage.getItem('vizin.avatar')).look)")).toBe(savedLook);
      run(sessions[0], 'check', '#vz-entry-adult');
      run(sessions[0], 'check', '#vz-entry-terms');
      run(sessions[0], 'click', '.vz-entry-go');
      await until(sessions[0], "window.__vizin?.mp?.transport.status === 'online'");
      run(sessions[0], 'screenshot', `${output}/entrada-reutilizada.png`);
    } finally {
      for (const session of sessions) { try { run(session, 'close'); } catch { /* já fechada */ } }
      await server.stop();
    }
  }, 240_000);
});
