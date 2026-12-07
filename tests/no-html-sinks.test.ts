// CA-04 / P1.3 (saída): texto de usuário (chat, nicknames) nunca vira HTML. Nenhum código de
// cliente ou servidor usa APIs que interpretam HTML; a única exceção é um ícone SVG estático do
// editor (constante do código, sem dado de usuário).
import { describe, expect, it } from 'vitest';

const SRC = import.meta.glob(['../src/**/*.ts', '../server/src/**/*.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const SINK = /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(|document\.write(ln)?\s*\(|createContextualFragment\s*\(|DOMParser\b|\.html\s*\(/;
const ALLOW: Record<string, RegExp> = { '../src/editor/editor.ts': /^\s*rot[LR]\.innerHTML = ARROW;$/ };

describe('CA-04: sem sumidouros de HTML', () => {
  it('nenhuma linha de código interpreta HTML (exceto o ícone estático do editor)', () => {
    const hits: string[] = [];
    for (const [file, src] of Object.entries(SRC)) {
      src.split('\n').forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        if (SINK.test(code) && !ALLOW[file]?.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
    expect(Object.keys(SRC).length).toBeGreaterThan(20);
  });
  it('o ícone liberado é mesmo uma constante (sem interpolação)', () => {
    const editor = SRC['../src/editor/editor.ts'];
    expect(editor).toMatch(/const ARROW = '<svg[^'$`]*';/);
  });
});
