// Proteção contra abuso na borda (P1.2a, ADR-0010). Em memória, POR ISOLATE do Worker: custa zero
// em D1 e em Durable Objects (o objetivo é que a proteção não consuma a franquia que protege).
// É best-effort e NÃO é garantia contra ataque distribuído: cada isolate (e cada localidade da
// Cloudflare) tem a própria contagem, e um atacante com muitos IPs divide a carga entre chaves.
// O que precisa valer de verdade fica no D1, atômico (store.ts): cadastros por dia e por
// rede/hora, interruptor e cotas de aparência. O teto absoluto do resto é a franquia diária de
// requisições do Worker (cada consulta ao D1 exige uma requisição) — ver o orçamento.
//
// Modelo:
// - Token bucket por (ação, chave). Chaves: rede (IPv4 inteiro / IPv6 /64, já em HMAC) e sessão.
// - Estourar um bucket gera um *strike* para a chave. Bloqueio temporário proporcional:
//   strikes 1–2 só recusam o pedido (o bucket já cuida); a partir do 3º, bloqueio de
//   BLOCK_BASE_MS · 2^(strikes−3), até BLOCK_MAX_MS. Strikes caem pela metade a cada
//   STRIKE_DECAY_MS sem violação — quem errou uma vez volta ao normal sozinho.
// - CGNAT/redes compartilhadas: os limites por rede são largos (uma operadora móvel põe centenas
//   de pessoas num IPv4) e os bloqueios por rede só valem para a ação abusada; o limite estreito é
//   por sessão, que identifica uma pessoa. A conexão de quem já tem sessão nunca é bloqueada por
//   abuso de cadastro da mesma rede.
// - Suspeita: falhas de cadastro (nickname em uso ou inválido) por rede somam pontos; acima do
//   limiar, o cadastro exige Turnstile (se configurado) ou é recusado temporariamente.

export interface Rule { rate: number; burst: number }

/** Limites por ação (por segundo / rajada). Números no doc da P1.2a §5 e no orçamento. */
export const RULES = {
  /** POST /api/session por rede (tentativas, válidas ou não): 10 em rajada, depois 1/min. */
  signupNet: { rate: 1 / 60, burst: 10 },
  /** Qualquer consulta de sessão ao D1 (GET/DELETE /api/session, PUT /api/look) por rede. */
  lookupNet: { rate: 2, burst: 120 },
  /** GET /api/session por sessão (cookie): recarregar a página algumas vezes é normal. */
  lookupSession: { rate: 1, burst: 30 },
  /** Upgrade do WebSocket por sessão: 10/min (segurança §9). */
  connectSession: { rate: 10 / 60, burst: 10 },
  /** Upgrade por rede (CGNAT: largo). */
  connectNet: { rate: 2, burst: 120 },
  /** PUT /api/look por sessão: o editor salva raramente (orçamento: ≤ 1,4% das gravações/dia por sessão abusiva). */
  lookSession: { rate: 1 / 60, burst: 5 },
  /** Logout por sessão. */
  logoutSession: { rate: 1 / 10, burst: 5 },
  /** A0: POST /api/admin por rede, antes de conferir o segredo (largo: o uso legítimo é manual). */
  adminNet: { rate: 1, burst: 60 },
  /** A0: segredo administrativo errado, por rede: 5 erros, depois 1/min; insistir bloqueia a rede. */
  adminFail: { rate: 1 / 60, burst: 5 },
} as const satisfies Record<string, Rule>;
export type Action = keyof typeof RULES;

export const BLOCK_BASE_MS = 60_000;
export const BLOCK_MAX_MS = 60 * 60_000;
export const STRIKE_DECAY_MS = 10 * 60_000;
/** Pontos de suspeita por rede que passam a exigir desafio no cadastro. */
export const SUSPECT_THRESHOLD = 5;
export const SUSPECT_DECAY_MS = 10 * 60_000;
/** Teto de chaves em memória por mapa (memória do isolate limitada; mais antigas saem primeiro). */
export const MAX_KEYS = 5000;
/** Cache negativo: hash de cookie que o D1 não reconheceu (ou revogado) não volta ao D1 por 5 min. */
export const MISS_TTL_MS = 5 * 60_000;

interface Bucket { tokens: number; at: number }
interface Strikes { n: number; at: number; until: number }

export type Verdict = { ok: true } | { ok: false; retryAfterMs: number; blocked: boolean };

export class Guard {
  private readonly buckets = new Map<string, Bucket>();
  private readonly strikes = new Map<string, Strikes>();
  private readonly suspect = new Map<string, { pts: number; at: number }>();
  private readonly misses = new Map<string, number>();
  /** Contadores para medição e testes (sem dados pessoais). */
  readonly stats = { allowed: 0, limited: 0, blocked: 0, strikes: 0 };

  private cap<V>(m: Map<string, V>): void {
    while (m.size > MAX_KEYS) m.delete(m.keys().next().value as string);
  }

  private strikesOf(key: string, now: number): Strikes {
    const s = this.strikes.get(key) ?? { n: 0, at: now, until: 0 };
    const halves = Math.floor((now - s.at) / STRIKE_DECAY_MS);
    if (halves > 0 && now >= s.until) { s.n = s.n >> Math.min(halves, 30); s.at = now; }
    return s;
  }

  /** Consome 1 ficha de `action` para `key` (ex.: "net:ab12…" ou "s:hash"). */
  take(action: Action, key: string, now: number): Verdict {
    const k = `${action}|${key}`;
    const s = this.strikesOf(k, now);
    if (s.until > now) { this.stats.blocked++; return { ok: false, retryAfterMs: s.until - now, blocked: true }; }
    const rule: Rule = RULES[action];
    const b = this.buckets.get(k) ?? { tokens: rule.burst, at: now };
    b.tokens = Math.min(rule.burst, b.tokens + ((now - b.at) / 1000) * rule.rate);
    b.at = now;
    this.buckets.delete(k); this.buckets.set(k, b); this.cap(this.buckets); // LRU simples
    if (b.tokens >= 1) { b.tokens -= 1; this.stats.allowed++; return { ok: true }; }
    // violação: strike e, a partir do 3º, bloqueio crescente
    s.n++; s.at = now; this.stats.strikes++;
    if (s.n >= 3) s.until = now + Math.min(BLOCK_MAX_MS, BLOCK_BASE_MS * 2 ** (s.n - 3));
    this.strikes.delete(k); this.strikes.set(k, s); this.cap(this.strikes);
    this.stats.limited++;
    const refill = Math.ceil(((1 - b.tokens) / rule.rate) * 1000);
    return { ok: false, retryAfterMs: Math.max(refill, s.until - now, 1000), blocked: s.until > now };
  }

  /** Bloqueio vigente de `action` para `key`, em ms (0 = livre), sem consumir ficha. */
  blockedFor(action: Action, key: string, now: number): number {
    const s = this.strikesOf(`${action}|${key}`, now);
    return Math.max(0, s.until - now);
  }

  /** Soma pontos de suspeita (falhas de cadastro) para uma rede. */
  flag(net: string, now: number, pts = 1): void {
    const v = this.suspect.get(net) ?? { pts: 0, at: now };
    const halves = Math.floor((now - v.at) / SUSPECT_DECAY_MS);
    if (halves > 0) { v.pts = v.pts >> Math.min(halves, 30); v.at = now; }
    v.pts += pts;
    this.suspect.delete(net); this.suspect.set(net, v); this.cap(this.suspect);
  }

  suspicious(net: string, now: number): boolean {
    const v = this.suspect.get(net);
    if (!v) return false;
    const halves = Math.floor((now - v.at) / SUSPECT_DECAY_MS);
    return (halves > 0 ? v.pts >> Math.min(halves, 30) : v.pts) >= SUSPECT_THRESHOLD;
  }

  /** Sessão desconhecida, expirada ou revogada: evita reconsultar o D1 com o mesmo cookie. */
  markMiss(idHash: string, now: number): void {
    this.misses.delete(idHash); this.misses.set(idHash, now + MISS_TTL_MS); this.cap(this.misses);
  }
  isMiss(idHash: string, now: number): boolean {
    const until = this.misses.get(idHash);
    if (until === undefined) return false;
    if (until <= now) { this.misses.delete(idHash); return false; }
    return true;
  }

  /** Desafio resolvido: zera a suspeita da rede. */
  clear(net: string): void { this.suspect.delete(net); }
}
