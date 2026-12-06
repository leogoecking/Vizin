// Teste de arquitetura estendido (N3 / B-005, P1.0): fronteiras entre lógica pura, rede,
// servidor e renderização; e requisitos estáticos do Durable Object (hibernação).
import { describe, expect, it } from 'vitest';

const ALL = import.meta.glob(['../src/net/*.ts', '../server/src/**/*.ts', '../src/core/*.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
function filter(prefixes: string[]): Array<[string, string]> {
  return Object.entries(ALL).filter(([f]) => prefixes.some((p) => f.startsWith(p)));
}

describe('arquitetura (N3)', () => {
  it('src/net é puro (sem DOM, PixiJS, renderização, entrada ou UI), exceto a cola do navegador mp.ts', () => {
    for (const [file, src] of filter(['../src/net/'])) {
      expect(src, file).not.toMatch(/from ['"]pixi|\/render\/|\/input\/|\/ui\/|\/editor\//);
      if (file.endsWith('/mp.ts')) continue;
      expect(src, file).not.toMatch(/\bdocument\.|\bwindow\.|localStorage|sessionStorage|\blocation\./);
    }
  });

  it('server/ não importa renderização, entrada, UI, editor, a cola do navegador nem o main', () => {
    const files = filter(['../server/src/']);
    expect(files.length).toBeGreaterThan(4);
    for (const [file, src] of files) {
      expect(src, file).not.toMatch(/from ['"]pixi|src\/render\/|src\/input\/|src\/ui\/|src\/editor\/|src\/net\/mp|src\/main|\bdocument\.|\bwindow\./);
    }
  });

  it('o Durable Object não agenda timers nem alarmes (fica elegível à hibernação)', () => {
    for (const [file, src] of filter(['../server/src/'])) {
      expect(src, file).not.toMatch(/setTimeout|setInterval|setAlarm|\.alarm\s*\(/);
    }
  });

  it('a regra de movimento é determinística: sem relógio nem aleatoriedade próprios', () => {
    const [[, motion]] = filter(['../src/core/motion.ts']);
    expect(motion).not.toMatch(/Date\.now|performance\.now|Math\.random/);
  });

  it('o núcleo da sala não conhece o runtime da Cloudflare (testável em memória)', () => {
    const [[, core]] = filter(['../server/src/room/core.ts']);
    expect(core).not.toMatch(/cloudflare:|WebSocketPair|DurableObject|ctx\.storage/);
  });
});
