// Escolha do modo de rede (alpha experimental): o multiplayer é o padrão na URL principal.
// Sem DOM: os parâmetros e o fetch são injetados (testável).
//
// - `?net=off`                      → offline (saída explícita; é o destino do "jogar offline");
// - `?net=staging` / `?net=local`   → como antes (P1.0), sem consultar nada;
// - `?room=…` ou `?scene=…`         → offline (bancadas e comparações continuam locais);
// - sem nada disso                  → consulta `/api/health` na mesma origem: multiplayer só se o
//   servidor anunciar `mp: true` e o modo sessão. Falha, tempo esgotado, resposta inesperada
//   (por exemplo, o `npm run dev` sem Worker devolve o index.html) ou `mp: false` → offline.

export type NetMode = 'staging' | 'local';
export interface NetChoice {
  /** modo de rede, ou null para offline */
  net: NetMode | null;
  /** modo de autenticação já lido no health (evita consultá-lo duas vezes) */
  auth?: 'session' | 'token';
  /** por que ficou offline (para o aviso na tela); ausente quando o offline foi pedido */
  reason?: 'unavailable' | 'closed';
}

export type HealthFetch = (input: string, init?: RequestInit) => Promise<Response>;

export const HEALTH_TIMEOUT_MS = 4000;

export async function chooseNet(params: URLSearchParams, f: HealthFetch, timeoutMs = HEALTH_TIMEOUT_MS): Promise<NetChoice> {
  const net = params.get('net');
  if (net === 'off') return { net: null };
  if (net === 'staging' || net === 'local') return { net };
  if (net !== null) return { net: null }; // valor desconhecido: offline, como antes
  if (params.has('room') || params.has('scene')) return { net: null };
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const r = await f('/api/health', { cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}) });
    if (!r.ok) return { net: null, reason: 'unavailable' };
    const h = (await r.json()) as { ok?: unknown; mp?: unknown; auth?: unknown };
    if (h?.ok !== true) return { net: null, reason: 'unavailable' };
    if (h.auth !== 'session') return { net: null }; // modo token: só com convite (#token=…) e ?net=staging
    if (h.mp !== true) return { net: null, reason: 'closed' };
    return { net: 'staging', auth: 'session' };
  } catch {
    return { net: null, reason: 'unavailable' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** URL da mesma página no modo offline (preserva o resto da query e o hash). */
export function offlineHref(href: string): string {
  const u = new URL(href);
  u.searchParams.set('net', 'off');
  return u.toString();
}
