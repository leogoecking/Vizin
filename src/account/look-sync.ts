// Aparência na conta (P1.2a, revisão pré-merge). Local-first: o editor aplica e guarda no
// navegador na hora; este módulo leva a última alteração para a conta (D1) e só diz "salvo na
// conta" depois da confirmação do servidor. Sem DOM: fetch, relógio, timers e armazenamento são
// injetados (testes determinísticos em tests/look-sync.test.ts).
//
// - Revisão (`rev`): crescente por alteração, max(agora, última conhecida + 1). O servidor só grava
//   revisão maior que a salva, então uma resposta atrasada ou outra aba com versão antiga nunca
//   sobrescreve a mais nova.
// - Uma gravação em voo por vez; alterações durante o voo viram a próxima (vence a última).
// - Pendente guardada no navegador até a confirmação: sobrevive a recarregar/fechar a página e é
//   reenviada na volta (só se ainda for mais nova que a da conta). Ao esconder a página, um envio
//   `keepalive` tenta adiantar.
// - Armazenamento compartilhado entre abas: uma confirmação só apaga a pendente guardada se ela
//   não for mais nova que a revisão confirmada (outra aba pode ter gravado uma mais recente).
// - "Salvo na conta" exige 200 com corpo válido: `applied` booleano e `rev` inteiro (aplicada:
//   igual à enviada; recusada por antiga: ≥ à enviada). Corpo inválido conta como falha temporária.
// - Falhas: 429 respeita Retry-After por inteiro, mesmo acima de 60 s, inclusive para retryNow(),
//   novas alterações e o keepalive (cota diária → espera longa, sem insistir); rede/5xx/tempo
//   esgotado → espera crescente 2–60 s, no máximo MAX_ATTEMPTS seguidas, depois para até a próxima
//   alteração, a volta da página ou retryNow(); 401 → sessão perdida, para; 400 → descarta.
import type { Fetch } from './client';

export const LOOK_SYNC_KEY = 'vizin.account.look.pending';
export const DEBOUNCE_MS = 1500;
export const REQUEST_TIMEOUT_MS = 10_000;
export const RETRY_BASE_MS = 2000;
export const RETRY_MAX_MS = 60_000;
export const MAX_ATTEMPTS = 6;

export type LookSyncStatus =
  | { kind: 'idle' }
  | { kind: 'pending' }                        // salvo neste navegador; envio agendado
  | { kind: 'saving' }
  | { kind: 'saved' }                          // confirmado pelo servidor
  | { kind: 'retrying'; inMs: number; reason: 'network' | 'unavailable' | 'rate_limited' }
  | { kind: 'quota'; inMs: number }            // teto do dia (conta ou global)
  | { kind: 'failed' }                         // desistiu por ora; fica guardado para depois
  | { kind: 'signed_out' };

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
interface Pending { look: unknown; rev: number }

export interface LookSyncOptions {
  userId: string;
  /** Revisão da aparência na conta (GET /api/session → lookRev). */
  serverRev: number;
  fetch: Fetch;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
  storage: KV | null;
  onStatus?: (s: LookSyncStatus) => void;
}

export class AccountLookSync {
  private pending: Pending | null = null;
  private inFlight: Pending | null = null;
  private lastRev: number;
  private attempts = 0;
  private timer: unknown = null;
  private stopped = false;
  /** Retry-After do servidor: nenhum envio antes deste instante. */
  private notBefore = 0;
  status: LookSyncStatus = { kind: 'idle' };
  readonly stats = { sent: 0, applied: 0, stale: 0, retries: 0, keepalive: 0 };

  constructor(private readonly o: LookSyncOptions) {
    this.lastRev = o.serverRev;
    const stored = this.read();
    if (stored && stored.rev > o.serverRev) this.pending = stored; // alteração que não chegou à conta
    else this.clearStored();
  }

  /** Alteração recuperada do navegador, mais nova que a da conta (aplicar localmente e reenviar). */
  recovered(): unknown | null { return this.pending ? this.pending.look : null; }

  /** Nova aparência salva no editor. */
  queue(look: unknown): void {
    if (this.stopped) return;
    const rev = Math.max(Math.floor(this.o.now()), this.lastRev + 1, (this.pending?.rev ?? 0) + 1, (this.inFlight?.rev ?? 0) + 1);
    this.pending = { look, rev };
    this.write(this.pending);
    this.attempts = 0;
    if (!this.waiting()) this.set({ kind: 'pending' }); // durante o Retry-After o estado segue o da espera
    if (!this.inFlight) this.schedule(DEBOUNCE_MS);
  }

  /** Reenvia agora (ex.: a página voltou a ficar visível, ou a rede voltou). */
  retryNow(): void {
    if (this.stopped || !this.pending || this.inFlight) return;
    if (this.waiting()) return; // Retry-After do servidor (ritmo ou cota do dia): esperar
    this.attempts = 0;
    this.schedule(0);
  }

  /** Página escondida/fechando: adianta o envio com keepalive (a pendente segue guardada). */
  pagehide(): void {
    const p = this.pending ?? this.inFlight;
    if (!p || this.stopped || this.waiting()) return;
    this.stats.keepalive++;
    void this.o.fetch('/api/look', {
      method: 'PUT', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: p.look, rev: p.rev }),
    }).catch(() => {});
  }

  private waiting(): boolean { return this.o.now() < this.notBefore; }

  private schedule(ms: number): void {
    ms = Math.max(ms, this.notBefore - this.o.now());
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.timer = this.o.setTimer(() => { this.timer = null; void this.flush(); }, ms);
  }

  async flush(): Promise<void> {
    if (this.stopped || this.inFlight || !this.pending) return;
    const send = this.pending;
    this.inFlight = send;
    this.set({ kind: 'saving' });
    this.stats.sent++;
    let res: Response | null = null;
    try {
      res = await this.put(send);
    } catch {
      res = null;
    }
    await this.handle(send, res); // inFlight segue ocupado até decidir o que fazer com a resposta
    this.inFlight = null;
    if (this.pending && this.timer === null && this.status.kind === 'pending') this.schedule(0);
  }

  private put(p: Pending): Promise<Response> {
    return new Promise<Response>((resolve, reject) => {
      const t = this.o.setTimer(() => reject(new Error('timeout')), REQUEST_TIMEOUT_MS);
      this.o.fetch('/api/look', {
        method: 'PUT', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: p.look, rev: p.rev }),
      }).then((r) => { this.o.clearTimer(t); resolve(r); }, (e) => { this.o.clearTimer(t); reject(e); });
    });
  }

  private async handle(sent: Pending, res: Response | null): Promise<void> {
    if (res && res.status === 200) {
      const rev = confirmedRev(sent.rev, await res.json().catch(() => null));
      if (rev !== null) {
        this.lastRev = Math.max(this.lastRev, rev);
        this.attempts = 0;
        // confirmado (ou a conta já tem uma mais nova): a pendente sai se não houver outra depois
        if (this.pending && this.pending.rev <= this.lastRev) this.pending = null;
        this.clearStoredUpTo(this.lastRev);
        if (this.pending) { this.schedule(0); this.set({ kind: 'pending' }); } else this.set({ kind: 'saved' });
        return;
      }
      // 200 sem revisão confirmada (proxy, página de erro, corpo truncado): não é confirmação
    }
    if (res && res.status === 401) { this.stopped = true; this.pending = null; this.clearStored(); this.set({ kind: 'signed_out' }); return; }
    if (res && (res.status === 400 || res.status === 413 || res.status === 415)) {
      // recusa definitiva desta versão; uma alteração posterior ainda pode seguir
      if (this.pending && this.pending.rev === sent.rev) { this.pending = null; this.clearStoredIf((r) => r === sent.rev); }
      this.set(this.pending ? { kind: 'pending' } : { kind: 'failed' });
      if (this.pending) this.schedule(0);
      return;
    }
    if (res && res.status === 429) {
      const ra = retryAfterMs(res.headers.get('retry-after'), this.o.now());
      let quota = false;
      try { quota = (await res.json())?.error === 'look_quota'; } catch { /* sem corpo */ }
      // Retry-After do servidor vale por inteiro (sem teto); sem ele, espera crescente
      const wait = Math.max(1000, ra ?? this.backoff());
      this.notBefore = this.o.now() + wait;
      this.stats.retries++;
      if (quota) { this.set({ kind: 'quota', inMs: wait }); this.schedule(wait); return; }
      this.attempts++;
      if (this.attempts > MAX_ATTEMPTS) { this.set({ kind: 'failed' }); return; }
      this.set({ kind: 'retrying', inMs: wait, reason: 'rate_limited' });
      this.schedule(wait);
      return;
    }
    // rede, tempo esgotado ou indisponibilidade (5xx, 503 auth_unavailable)
    this.attempts++;
    this.stats.retries++;
    if (this.attempts > MAX_ATTEMPTS) { this.set({ kind: 'failed' }); return; }
    const inMs = this.backoff();
    this.set({ kind: 'retrying', inMs, reason: res ? 'unavailable' : 'network' });
    this.schedule(inMs);
  }

  private backoff(): number { return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, this.attempts - 1)); }

  private set(s: LookSyncStatus): void { this.status = s; this.o.onStatus?.(s); }

  private key(): string { return `${LOOK_SYNC_KEY}:${this.o.userId}`; }
  private read(): Pending | null {
    try {
      const raw = this.o.storage?.getItem(this.key());
      if (!raw) return null;
      const p = JSON.parse(raw) as Pending;
      return p && typeof p.rev === 'number' && Number.isSafeInteger(p.rev) && p.rev > 0 && typeof p.look === 'object' ? p : null;
    } catch { return null; }
  }
  private write(p: Pending): void { try { this.o.storage?.setItem(this.key(), JSON.stringify(p)); } catch { /* sem armazenamento: só em memória */ } }
  private clearStored(): void { try { this.o.storage?.removeItem(this.key()); } catch { /* */ } }
  /** Apaga a guardada só se a condição valer para a revisão que está lá AGORA (outra aba pode ter gravado). */
  private clearStoredIf(ok: (storedRev: number) => boolean): void {
    const cur = this.read();
    if (!cur || ok(cur.rev)) this.clearStored();
  }
  private clearStoredUpTo(rev: number): void { this.clearStoredIf((r) => r <= rev); }
}

/**
 * Revisão confirmada por um 200 do PUT /api/look, ou null se a resposta não confirma nada:
 * aplicada → `rev` igual à enviada; recusada por antiga → a conta tem `rev` ≥ à enviada.
 */
export function confirmedRev(sentRev: number, body: unknown): number | null {
  const b = body as { applied?: unknown; rev?: unknown } | null;
  if (!b || typeof b !== 'object' || typeof b.applied !== 'boolean' || typeof b.rev !== 'number' || !Number.isSafeInteger(b.rev)) return null;
  if (b.applied) return b.rev === sentRev ? b.rev : null;
  return b.rev >= sentRev ? b.rev : null;
}

/** Retry-After em ms (segundos ou data HTTP), sem teto; null se ausente ou inválido. */
export function retryAfterMs(h: string | null, now: number): number | null {
  if (!h) return null;
  const t = h.trim();
  if (/^\d+$/.test(t)) return Number(t) * 1000;
  const at = Date.parse(t);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** Texto curto do estado da conta para a interface (nunca diz "salvo na conta" antes da confirmação). */
export function lookSyncLabel(s: LookSyncStatus): string {
  switch (s.kind) {
    case 'idle': case 'saved': return 'Salvo na conta';
    case 'pending': case 'saving': return 'Salvando na conta…';
    case 'retrying': return s.reason === 'network' ? 'Sem conexão — tentando salvar na conta' : 'Conta ocupada — tentando de novo';
    case 'quota': return 'Limite de salvamentos do dia — fica neste navegador';
    case 'failed': return 'Não salvo na conta — tentaremos de novo';
    case 'signed_out': return 'Sessão encerrada — salvo só neste navegador';
  }
}
