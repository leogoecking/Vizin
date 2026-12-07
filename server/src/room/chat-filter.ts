// Filtro de termos graves do chat (P1.3a, segurança §10). Configurável e VAZIO por padrão: a lista e
// o tom são decididos pelo proprietário (👤) e entram pela variável CHAT_FILTER_TERMS (recomendado
// como *secret*, para a lista não ficar no repositório). Sem termos, o filtro não recusa nada.
//
// Formato (separados por vírgula ou quebra de linha; maiúsculas, acentos e "leet" são ignorados):
//   palavra    → palavra inteira ("palavra", "PaLaVrA", "p4l4vr4", "palavraaa")
//   palavra*   → palavra que começa assim ("palavrinha")
//   ~palavra   → em qualquer lugar, mesmo com separadores ("p.a.l.a.v.r.a", "xpalavrax") —
//                pega evasão, mas pode recusar palavras inocentes que a contenham: usar com cuidado.
// Palavrões comuns NÃO entram (segurança §10: "resenha" tem palavrão).

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' };

/** Minúsculas, sem acentos. */
const base = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const leet = (text: string): string => [...text].map((ch) => LEET[ch] ?? ch).join('');
/** Só letras, repetidas viram uma ("aaa" → "a"). */
const letters = (text: string): string => text.replace(/[^\p{L}]+/gu, '').replace(/(\p{L})\1+/gu, '$1');
/**
 * Formas de um trecho: sem "leet" e com "leet" desfeito. As duas contam, para "termo!" (pontuação)
 * não virar "termoi" e "t3rm0" ainda virar "termo".
 */
const forms = (chunk: string): string[] => [...new Set([letters(chunk), letters(leet(chunk))])].filter(Boolean);
/** Palavras: separadas por qualquer coisa que não seja letra nem símbolo de "leet". */
const words = (text: string): string[] => base(text).split(/[^\p{L}0-9@$!|+]+/u).flatMap(forms);
const compact = (text: string): string[] => forms(base(text));

interface Rule { kind: 'word' | 'prefix' | 'anywhere'; term: string }

export function parseTerms(config: string | undefined | null): Rule[] {
  if (!config) return [];
  const rules: Rule[] = [];
  for (const raw of config.split(/[,\n]/)) {
    const t = raw.trim();
    if (!t) continue;
    if (t.startsWith('~')) { const term = letters(base(t.slice(1))); if (term.length >= 3) rules.push({ kind: 'anywhere', term }); continue; }
    const prefix = t.endsWith('*');
    const term = letters(base(prefix ? t.slice(0, -1) : t));
    if (term.length >= 2) rules.push({ kind: prefix ? 'prefix' : 'word', term });
  }
  return rules;
}

/** Devolve um verificador: true = a mensagem contém termo grave (recusar). null se não há termos. */
export function makeChatFilter(config: string | undefined | null): ((text: string) => boolean) | null {
  const rules = parseTerms(config);
  if (!rules.length) return null;
  return (text: string) => {
    const ws = words(text);
    const all = compact(text);
    return rules.some((r) => (r.kind === 'word' ? ws.includes(r.term) : r.kind === 'prefix' ? ws.some((w) => w.startsWith(r.term)) : all.some((c) => c.includes(r.term))));
  };
}
