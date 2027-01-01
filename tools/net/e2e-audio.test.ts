// Uma jornada com Chromium + AudioContext reais contra o Worker/D1 local.
// VZ_AGENT_BROWSER permite apontar para o CLI instalado; VZ_SKIP_BUILD reutiliza o dist.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { startDevServer } from './devserver';

const SESSION = `vz-e2e-audio-${process.pid}`;
const PORT = Number(process.env.VZ_E2E_PORT ?? 8798);
const OUT = 'evidence/sx1.1';
const [browser, ...flags] = (process.env.VZ_AGENT_BROWSER ?? 'agent-browser').split(' ');

function ab(...args: string[]): string {
  return execFileSync(browser, [...flags, '--session', SESSION, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
}

function js<T>(script: string): T {
  const output = JSON.parse(ab('--json', 'eval', script)) as { success: boolean; data?: { result: T }; error?: string };
  if (!output.success) throw new Error(output.error);
  return output.data!.result;
}

function ready(expr: string): void {
  ab('wait', '--fn', expr);
}

function media(): string[] {
  return js<string[]>("performance.getEntriesByType('resource').map(r => new URL(r.name).pathname).filter(p => p.startsWith('/audio/'))");
}

const PLAYING = "document.querySelector('.vz-audio')?.dataset.state === 'playing'";
const ONLINE = "window.__vizin?.mp?.transport.status === 'online'";

describe.skipIf(process.env.VZ_E2E === '0')('SX.1.1 — áudio no navegador', () => {
  it('faz lazy load da rádio e ambientes, troca faixas/ambientes sem sobrepor e volta desligado depois de sair', async () => {
    if (process.env.VZ_SKIP_BUILD !== '1') execFileSync('npx', ['vite', 'build'], { stdio: 'ignore' });
    const dev = await startDevServer(PORT, { auth: { signup: true }, probes: false });
    mkdirSync(OUT, { recursive: true });
    try {
      ab('set', 'viewport', '390', '680');
      ab('open', dev.url);
      ready("!!document.querySelector('#vz-entry-nick')");
      expect(js<boolean>("!!document.querySelector('.vz-audio')")).toBe(false);
      expect(media()).toEqual([]);
      ab('fill', '#vz-entry-nick', 'Som_Resenha');
      ab('check', '#vz-entry-adult');
      ab('check', '#vz-entry-terms');
      ab('click', '.vz-entry-go');
      ready(ONLINE);
      expect(media()).toEqual([]);

      // Instrumenta o grafo do navegador depois da entrada e antes da ativação.
      js(`(() => {
        const gain = AudioContext.prototype.createGain;
        const start = AudioBufferSourceNode.prototype.start;
        const stop = AudioBufferSourceNode.prototype.stop;
        window.sxAudio = { gainNodes: 0, loops: 0, activeLoops: 0, stoppedLoops: 0, effects: 0, loopSeconds: 0, peak: () => 0 };
        AudioContext.prototype.createGain = function () {
          const node = gain.call(this);
          if (window.sxAudio.gainNodes === 0) {
            const analyser = this.createAnalyser();
            node.connect(analyser);
            window.sxAudio.peak = () => {
              const samples = new Float32Array(analyser.fftSize);
              analyser.getFloatTimeDomainData(samples);
              return Math.max(...samples.map(Math.abs));
            };
          }
          window.sxAudio.gainNodes++;
          return node;
        };
        AudioBufferSourceNode.prototype.start = function (...args) {
          if (this.loop) {
            window.sxAudio.loops++;
            window.sxAudio.activeLoops++;
            window.sxAudio.loopSeconds = this.buffer.duration;
          } else {
            window.sxAudio.effects++;
          }
          return start.apply(this, args);
        };
        AudioBufferSourceNode.prototype.stop = function (...args) {
          if (this.loop) {
            window.sxAudio.stoppedLoops++;
            window.sxAudio.activeLoops = Math.max(0, window.sxAudio.activeLoops - 1);
          }
          return stop.apply(this, args);
        };
      })()`);

      ab('click', '.vz-audio-toggle');
      expect(js<number>("document.querySelectorAll('#vz-audio-panel input[type=range]:disabled').length")).toBe(0);
      ab('focus', '#vz-audio-panel button:first-child');
      ab('press', 'Enter');
      ready(PLAYING);
      ready('window.sxAudio.peak() > 0.002');
      const playingPeak = js<number>('window.sxAudio.peak()');
      expect(js<string>("document.querySelector('.vz-audio-track').textContent")).toBe('Late Night Radio — Kevin MacLeod');
      expect(js<number>('window.sxAudio.activeLoops')).toBe(1);
      const loopSeconds = js<number>('window.sxAudio.loopSeconds');
      expect(loopSeconds).toBeGreaterThanOrEqual(10);
      expect(loopSeconds).toBeLessThanOrEqual(35);

      // Avança faixa na rádio e depois desliga a estação, mantendo a ambiência.
      ab('click', '.vz-audio-next');
      expect(js<string>("document.querySelector('.vz-audio-track').textContent")).toBe('Past Sadness — Kevin MacLeod');
      ab('click', '[data-station="off"]');
      expect(js<string>("document.querySelector('.vz-audio-track').textContent")).toBe('Estação desligada');
      expect(js<boolean>("JSON.parse(localStorage.getItem('vizin.audio.v1')).musicEnabled")).toBe(false);

      // Troca para cafeteria: encerra chuva e mantém exatamente 1 loop ativo.
      ab('click', '[role="radio"][data-ambience="cafeteria"]');
      ready(`${PLAYING} && window.sxAudio.loops === 2`);
      expect(js<number>('window.sxAudio.activeLoops')).toBe(1);
      expect(js<number>('window.sxAudio.stoppedLoops')).toBe(1);
      expect(js<string>("JSON.parse(localStorage.getItem('vizin.audio.v1')).ambienceId")).toBe('cafeteria');

      const position = () => js<{ x: number; y: number }>('window.__vizin.player.pos');
      const before = position();
      ab('focus', '#vz-audio-panel label:first-of-type input');
      ab('press', 'ArrowLeft');
      expect(js<number>("JSON.parse(localStorage.getItem('vizin.audio.v1')).master")).toBe(99);
      expect(position()).toEqual(before);
      ab('click', '#vz-audio-panel button[aria-pressed]');
      ready('window.sxAudio.peak() < 0.0001');
      const mutedPeak = js<number>('window.sxAudio.peak()');
      expect(js<boolean>("document.querySelector('.vz-audio').hasAttribute('data-muted')")).toBe(true);
      ab('click', '#vz-audio-panel button[aria-pressed]');
      ready('window.sxAudio.peak() > 0.002');
      ab('screenshot', `${OUT}/mixer-390.png`);
      const panelFits = js<boolean>(`(() => {
        const r = document.querySelector('#vz-audio-panel').getBoundingClientRect();
        return r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.left >= 0;
      })()`);
      expect(panelFits).toBe(true);

      ab('set', 'viewport', '1280', '800');
      ab('click', '.vz-me');
      expect(js<boolean>("document.querySelector('.vz-audio').inert")).toBe(true);
      ab('find', 'first', '.vz-controls .vz-swatch[aria-checked=false]', 'click');
      ab('click', '.vz-panel .vz-btn.vz-primary:not([disabled])');
      const saved = js<{ status: string; played: number; message: string }>(`({
        status: document.querySelector('.vz-audio').dataset.state,
        played: window.sxAudio.effects,
        message: document.querySelector('.vz-msg').textContent,
      })`);
      expect(saved).toMatchObject({ status: 'playing', played: 1, message: expect.stringContaining('salvo') });
      ab('click', '.vz-close');
      expect(js<boolean>("document.querySelector('.vz-audio').inert")).toBe(false);

      const opensBefore = js<number>('window.__vizin.mp.transport.stats.opens');
      const startedReconnect = Date.now();
      ab('eval', 'window.__vizin.mp.transport.ws.close()');
      ready(`${ONLINE} && window.__vizin.mp.transport.stats.opens > ${opensBefore}`);
      const opensAfter = js<number>('window.__vizin.mp.transport.stats.opens');
      const reconnectMs = Date.now() - startedReconnect;
      expect(js<boolean>(PLAYING)).toBe(true);
      expect(js<number>('window.sxAudio.activeLoops')).toBe(1);
      ab('click', '.vz-guest-leave');
      ready("!!document.querySelector('#vz-entry-nick')");
      expect(media()).toEqual([]);
      ab('click', '.vz-entry-offline');
      ready("document.querySelector('.vz-audio')?.dataset.state === 'off'");
      expect(media()).toEqual([]);
      expect(js<number>("Number(document.querySelector('#vz-audio-panel label:first-of-type input').value)")).toBe(99);
      expect(js<string>("document.querySelector('[role=\"radio\"][data-ambience=\"cafeteria\"]').getAttribute('aria-checked')")).toBe('true');
      expect(js<string>("document.querySelector('[data-station=\"off\"]').getAttribute('aria-checked')")).toBe('true');
      writeFileSync(`${OUT}/e2e-audio.json`, JSON.stringify({
        result: 'ok', viewport: [390, 680], playingPeak, mutedPeak, reconnectMs, opensBefore, opensAfter, loopSeconds,
        activeLoopsAfterSwitch: 1, activeLoopsAfterReconnect: 1, effectsOnSave: 1,
        freshMediaBeforeActivation: 0, masterRestored: 99, ambienceRestored: 'cafeteria', musicRestored: false, panelFits,
      }, null, 2) + '\n');
    } finally {
      try { ab('close'); } finally { await dev.stop(); }
    }
  }, 150_000);
});
