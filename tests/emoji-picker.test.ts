// Seletor de emojis do chat (P1.3a): catálogo local válido para o chat, inserção no cursor dentro
// do limite de 200 caracteres (grafemas) e do teto bruto, recentes locais validados e navegação.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHAT_MAX, CHAT_WIRE_MAX, cleanChatText, graphemeCount } from '../src/net/chat-text';
import { EMOJI_CATEGORIES, EMOJI_SET } from '../src/ui/emoji-data';
import { EmojiRecents, RECENT_KEY, RECENT_MAX, gridMove, insertEmoji, type KeyValue } from '../src/ui/emoji-model';

const mem = (init: Record<string, string> = {}): KeyValue & { data: Map<string, string> } => {
  const data = new Map(Object.entries(init));
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
};

describe('catálogo local', () => {
  it('cada emoji é 1 caractere e passa intacto pela limpeza do chat; sem repetidos; categorias com nome e ícone', () => {
    const all = EMOJI_CATEGORIES.flatMap((c) => c.emojis);
    expect(all.length).toBeGreaterThan(300);
    expect(new Set(all).size).toBe(all.length);
    expect(EMOJI_SET.size).toBe(all.length);
    for (const c of EMOJI_CATEGORIES) {
      expect(c.emojis.length).toBeGreaterThan(20);
      expect(c.label).toBeTruthy();
      expect(graphemeCount(c.icon)).toBe(1);
    }
    for (const e of all) {
      expect(graphemeCount(e), e).toBe(1);
      expect(cleanChatText(e), e).toEqual({ ok: true, text: e });
      expect(/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(e), e).toBe(true);
    }
  });

  it('sem dependências nem rede: só texto local (nenhuma URL, fetch ou import externo)', () => {
    for (const f of ['src/ui/emoji-data.ts', 'src/ui/emoji-model.ts', 'src/ui/emoji-picker.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/https?:\/\/|fetch\(|XMLHttpRequest|import\(|new Image|<img/);
      for (const m of src.matchAll(/from '([^']+)'/g)) expect(m[1].startsWith('.'), `${f}: ${m[1]}`).toBe(true);
    }
  });
});

describe('inserção no cursor', () => {
  it('no meio, no lugar da seleção, no fim; cursor logo depois do emoji; texto preservado', () => {
    expect(insertEmoji('oi tudo', 2, 2, '👋')).toEqual({ ok: true, value: 'oi👋 tudo', caret: 4 });
    expect(insertEmoji('oi tudo bem', 3, 7, '🔥')).toEqual({ ok: true, value: 'oi 🔥 bem', caret: 5 });
    expect(insertEmoji('oi', null, null, '😀')).toEqual({ ok: true, value: 'oi😀', caret: 4 });
    expect(insertEmoji('', 0, 0, '👨‍👩‍👧')).toEqual({ ok: true, value: '👨‍👩‍👧', caret: 8 });
    expect(insertEmoji('ab', 99, -3, '✨')).toEqual({ ok: true, value: 'ab✨', caret: 3 }); // limites saneados
  });

  it('respeita os 200 caracteres (emoji composto conta 1) e o teto bruto do fio', () => {
    const at199 = 'x'.repeat(CHAT_MAX - 1);
    const ok = insertEmoji(at199, 0, 0, '🏳️‍🌈');
    expect(ok.ok && graphemeCount(ok.value)).toBe(CHAT_MAX);
    expect(insertEmoji('x'.repeat(CHAT_MAX), 5, 5, '😀')).toEqual({ ok: false, reason: 'too_long' });
    // trocar uma seleção por um emoji não aumenta: permitido mesmo no limite
    expect(insertEmoji('x'.repeat(CHAT_MAX), 0, 1, '😀').ok).toBe(true);
    // 75 famílias (8 unidades cada) = 600 unidades: mais uma passaria do teto bruto, mesmo com 76 grafemas
    const families = '👨‍👩‍👧'.repeat(75);
    expect(families.length).toBe(CHAT_WIRE_MAX);
    expect(insertEmoji(families, null, null, '👨‍👩‍👧')).toEqual({ ok: false, reason: 'too_long' });
  });
});

describe('recentes (só neste navegador)', () => {
  it('o mais novo primeiro, sem repetir, no máximo 24; persistidos e relidos', () => {
    const store = mem();
    const r = new EmojiRecents(store);
    expect(r.items).toEqual([]);
    for (const e of ['😀', '🔥', '😀']) r.use(e);
    expect(r.items).toEqual(['😀', '🔥']);
    const all = [...EMOJI_SET];
    for (const e of all.slice(0, 30)) r.use(e);
    expect(r.items).toHaveLength(RECENT_MAX);
    expect(r.items[0]).toBe(all[29]);
    expect(new EmojiRecents(store).items).toEqual(r.items);
    r.use('<b>x</b>'); // fora do catálogo: ignorado
    expect(r.items[0]).toBe(all[29]);
  });

  it('dado local adulterado ou corrompido não entra: só emojis do catálogo', () => {
    expect(new EmojiRecents(mem({ [RECENT_KEY]: JSON.stringify(['🔥', '<img src=x onerror=alert(1)>', 42, '🔥', 'abc', '😀']) })).items).toEqual(['🔥', '😀']);
    expect(new EmojiRecents(mem({ [RECENT_KEY]: '{"a":1}' })).items).toEqual([]);
    expect(new EmojiRecents(mem({ [RECENT_KEY]: 'não é json' })).items).toEqual([]);
    expect(new EmojiRecents(mem({ [RECENT_KEY]: JSON.stringify(Array(100).fill(0).map((_, i) => [...EMOJI_SET][i])) })).items).toHaveLength(RECENT_MAX);
  });

  it('sem armazenamento (modo privado) ou com erro ao gravar: continua funcionando nesta página', () => {
    const broken: KeyValue = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('cheio'); } };
    const r = new EmojiRecents(broken);
    r.use('🎉');
    expect(r.items).toEqual(['🎉']);
    const none = new EmojiRecents(null);
    none.use('🎉');
    expect(none.items).toEqual(['🎉']);
  });
});

describe('navegação pelo teclado na grade', () => {
  it('setas, Home e End; bordas não saem da grade; outras teclas não navegam', () => {
    expect(gridMove('ArrowRight', 0, 10, 4)).toBe(1);
    expect(gridMove('ArrowRight', 9, 10, 4)).toBe(9);
    expect(gridMove('ArrowLeft', 0, 10, 4)).toBe(0);
    expect(gridMove('ArrowDown', 1, 10, 4)).toBe(5);
    expect(gridMove('ArrowDown', 7, 10, 4)).toBe(7);
    expect(gridMove('ArrowUp', 5, 10, 4)).toBe(1);
    expect(gridMove('ArrowUp', 2, 10, 4)).toBe(2);
    expect(gridMove('Home', 6, 10, 4)).toBe(0);
    expect(gridMove('End', 0, 10, 4)).toBe(9);
    expect(gridMove('KeyW', 0, 10, 4)).toBeNull();
    expect(gridMove('ArrowRight', 0, 0, 4)).toBeNull();
  });
});
