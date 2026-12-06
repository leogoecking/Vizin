// Aparência na conta (revisão pré-merge do PR #12, achado 3): sincronizador local-first com
// relógio, timers, fetch e armazenamento falsos — determinístico.
import { describe, expect, it } from 'vitest';
import { AccountLookSync, DEBOUNCE_MS, LOOK_SYNC_KEY, MAX_ATTEMPTS, REQUEST_TIMEOUT_MS, RETRY_MAX_MS, confirmedRev, lookSyncLabel, retryAfterMs, type LookSyncStatus } from '../src/account/look-sync';

type Reply = { status: number; body?: unknown; raw?: string; headers?: Record<string, string> } | 'network' | 'hang' | 'deferred';

function harness(opts: { serverRev?: number; stored?: string; replies?: Reply[] } = {}) {
  let t = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let nextId = 1;
  const store = new Map<string, string>();
  if (opts.stored) store.set(`${LOOK_SYNC_KEY}:u_x`, opts.stored);
  const replies = [...(opts.replies ?? [])];
  const sent: Array<{ look: unknown; rev: number; keepalive?: boolean }> = [];
  const statuses: LookSyncStatus[] = [];
  let server = { rev: opts.serverRev ?? 0 };
  const release: Array<() => void> = [];
  const sync = new AccountLookSync({
    userId: 'u_x', serverRev: opts.serverRev ?? 0,
    now: () => t,
    setTimer: (fn, ms) => { const id = nextId++; timers.push({ at: t + ms, fn, id }); return id; },
    clearTimer: (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    onStatus: (s) => statuses.push(s),
    fetch: (_u, init) => {
      const b = JSON.parse(String(init!.body)) as { look: unknown; rev: number };
      sent.push({ ...b, keepalive: (init as RequestInit).keepalive });
      if ((init as RequestInit).keepalive) return Promise.resolve(new Response('{}'));
      const r = replies.shift() ?? 'auto';
      if (r === 'network') return Promise.reject(new TypeError('fetch failed'));
      if (r === 'hang') return new Promise<Response>(() => {});
      if (r === 'deferred') return new Promise<Response>((res) => { release.push(() => { const applied = b.rev > server.rev; if (applied) server = { rev: b.rev }; res(Response.json({ ok: true, applied, rev: server.rev })); }); });
      if (r === 'auto') {
        // servidor de verdade: grava só revisão maior
        const applied = b.rev > server.rev;
        if (applied) server = { rev: b.rev };
        return Promise.resolve(Response.json({ ok: true, applied, rev: server.rev }));
      }
      return Promise.resolve(new Response(r.raw ?? JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers }));
    },
  });
  /** Avança o relógio rodando os timers no caminho (e as promessas pendentes). */
  async function advance(ms: number) {
    const end = t + ms;
    for (;;) {
      await new Promise((r) => setTimeout(r, 0));
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      t = next.at;
      next.fn();
      await new Promise((r) => setTimeout(r, 0));
    }
    t = end;
    await new Promise((r) => setTimeout(r, 0));
  }
  return { sync, sent, statuses, store, advance, release, server: () => server, pendingTimers: () => timers.length, now: () => t };
}

describe('aparência na conta: confirmação antes de "salvo na conta"', () => {
  it('só mostra "Salvo na conta" depois do 200; antes, "Salvando na conta…"', async () => {
    const h = harness({ replies: ['hang'] });
    h.sync.queue({ body: 'urban' });
    expect(lookSyncLabel(h.sync.status)).toBe('Salvando na conta…');
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status.kind).toBe('saving');
    expect(h.statuses.some((s) => s.kind === 'saved')).toBe(false);
  });

  it('alterações seguidas viram um envio só (a última); confirmação limpa o armazenamento', async () => {
    const h = harness();
    h.sync.queue({ v: 1 }); h.sync.queue({ v: 2 }); h.sync.queue({ v: 3 });
    expect(h.store.size).toBe(1);
    await h.advance(DEBOUNCE_MS + 10);
    expect(h.sent.map((s) => s.look)).toEqual([{ v: 3 }]);
    expect(h.sync.status.kind).toBe('saved');
    expect(h.store.size).toBe(0);
  });
});

describe('falhas temporárias: guarda a última e tenta de novo com limite', () => {
  it('rede fora: espera crescente, no máximo MAX_ATTEMPTS seguidas, e a pendente segue guardada', async () => {
    const h = harness({ replies: Array(20).fill('network') });
    h.sync.queue({ v: 1 });
    await h.advance(10 * 60_000);
    expect(h.sent).toHaveLength(MAX_ATTEMPTS + 1);
    expect(h.sync.status.kind).toBe('failed');
    expect(h.store.size).toBe(1); // recuperável na próxima visita
    expect(h.pendingTimers()).toBe(0); // parou: sem martelar o servidor
    // nova alteração reabre o ciclo
    h.sync.queue({ v: 2 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sent.at(-1)!.look).toEqual({ v: 2 });
  });

  it('503 (D1 indisponível) e depois volta: grava a última e diz "salvo"', async () => {
    const h = harness({ replies: [{ status: 503, body: { error: 'auth_unavailable' } }, { status: 503 }] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status).toMatchObject({ kind: 'retrying', reason: 'unavailable' });
    await h.advance(60_000);
    expect(h.sync.status.kind).toBe('saved');
    expect(h.server().rev).toBe(h.sent.at(-1)!.rev);
  });

  it('servidor que não responde: tempo esgotado conta como falha temporária', async () => {
    const h = harness({ replies: ['hang'] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS + REQUEST_TIMEOUT_MS + 10);
    expect(h.sync.status).toMatchObject({ kind: 'retrying', reason: 'network' });
    await h.advance(60_000);
    expect(h.sync.status.kind).toBe('saved');
  });

  it('429 de ritmo respeita Retry-After; 429 de cota do dia não insiste', async () => {
    const h = harness({ replies: [{ status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': '7' } }] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status).toMatchObject({ kind: 'retrying', inMs: 7000, reason: 'rate_limited' });
    await h.advance(6900);
    expect(h.sent).toHaveLength(1);
    await h.advance(200);
    expect(h.sync.status.kind).toBe('saved');

    const q = harness({ replies: [{ status: 429, body: { error: 'look_quota', scope: 'account' }, headers: { 'retry-after': '36000' } }] });
    q.sync.queue({ v: 1 });
    await q.advance(DEBOUNCE_MS);
    expect(q.sync.status).toMatchObject({ kind: 'quota', inMs: 36_000_000 });
    q.sync.retryNow();
    await q.advance(60 * 60_000);
    expect(q.sent).toHaveLength(1); // nada de martelar durante a cota
    expect(lookSyncLabel(q.sync.status)).toContain('Limite');
    expect(q.store.size).toBe(1);
  });

  it('401: sessão perdida, para e não guarda nada', async () => {
    const h = harness({ replies: [{ status: 401 }] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status.kind).toBe('signed_out');
    expect(h.store.size).toBe(0);
    h.sync.queue({ v: 2 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sent).toHaveLength(1);
  });
});

describe('concorrência e versões antigas', () => {
  it('alteração durante o voo vira o próximo envio com revisão maior; a antiga nunca sobrescreve', async () => {
    const h = harness({ replies: ['deferred'] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status.kind).toBe('saving'); // v1 em voo, sem resposta
    h.sync.queue({ v: 2 });
    await h.advance(DEBOUNCE_MS * 2);
    expect(h.sent).toHaveLength(1); // nada de segundo envio em paralelo
    h.release.shift()!(); // chega o ok de v1: não pode limpar v2
    await h.advance(10);
    expect(h.store.size).toBe(0);
    expect(h.sent.map((s) => s.look)).toEqual([{ v: 1 }, { v: 2 }]);
    expect(h.sent[1].rev).toBeGreaterThan(h.sent[0].rev);
    expect(h.server().rev).toBe(h.sent[1].rev);
    expect(h.sync.status.kind).toBe('saved');
  });

  it('outra aba já gravou uma versão mais nova: a resposta "applied: false" encerra sem reenviar', async () => {
    const h = harness({ replies: [{ status: 200, body: { ok: true, applied: false, rev: 9_999_999 } }] });
    h.sync.queue({ v: 'velha' });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status.kind).toBe('saved');
    expect(h.store.size).toBe(0);
    h.sync.queue({ v: 'nova' });
    await h.advance(DEBOUNCE_MS);
    expect(h.sent.at(-1)!.rev).toBeGreaterThan(9_999_999); // a próxima sai acima da conhecida
  });

  it('relógio do navegador atrás da revisão da conta: a revisão nova ainda é maior', async () => {
    const h = harness({ serverRev: 5_000_000_000_000 });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sent[0].rev).toBe(5_000_000_000_001);
  });
});

describe('fechamento da página e recuperação', () => {
  it('pagehide manda keepalive com a pendente, que continua guardada até a confirmação', () => {
    const h = harness();
    h.sync.queue({ v: 1 });
    h.sync.pagehide();
    expect(h.sent).toEqual([expect.objectContaining({ look: { v: 1 }, keepalive: true })]);
    expect(h.store.size).toBe(1);
  });

  it('na volta: pendente mais nova que a conta é recuperada e reenviada; mais velha é descartada', async () => {
    const stored = JSON.stringify({ look: { v: 'local' }, rev: 2_000 });
    const newer = harness({ serverRev: 1_000, stored });
    expect(newer.sync.recovered()).toEqual({ v: 'local' });
    await newer.sync.flush();
    expect(newer.sent[0]).toMatchObject({ look: { v: 'local' }, rev: 2_000 });
    expect(newer.sync.status.kind).toBe('saved');

    const older = harness({ serverRev: 3_000, stored });
    expect(older.sync.recovered()).toBeNull();
    expect(older.store.size).toBe(0);
    expect(harness({ stored: '{lixo' }).sync.recovered()).toBeNull();
  });
});

describe('ajuste pontual do PR #12: outra aba, resposta válida e Retry-After integral', () => {
  const KEY = `${LOOK_SYNC_KEY}:u_x`;

  it('confirmação de revisão antiga não apaga a pendente mais nova que outra aba gravou no localStorage', async () => {
    const h = harness({ replies: ['deferred'] });
    h.sync.queue({ tab: 1 });
    await h.advance(DEBOUNCE_MS);
    const mine = h.sent[0].rev;
    const other = JSON.stringify({ look: { tab: 2 }, rev: mine + 5000 }); // outra aba salvou depois
    h.store.set(KEY, other);
    h.release.shift()!();
    await h.advance(10);
    expect(h.sync.status.kind).toBe('saved');
    expect(h.store.get(KEY)).toBe(other); // continua lá para a outra aba (ou a próxima carga) enviar
    // a guardada mais velha ou igual à confirmada ainda é limpa
    const g = harness();
    g.sync.queue({ v: 1 });
    await g.advance(DEBOUNCE_MS + 10);
    expect(g.store.size).toBe(0);
  });

  it('recusa definitiva (400) da versão desta aba não apaga a pendente de outra aba', async () => {
    const h = harness({ replies: [{ status: 400, body: { error: 'bad_rev' } }] });
    h.sync.queue({ tab: 1 });
    const other = JSON.stringify({ look: { tab: 2 }, rev: 9_000_000 }); // outra aba salvou antes do envio
    h.store.set(KEY, other);
    await h.advance(DEBOUNCE_MS + 10);
    expect(h.sent).toHaveLength(1);
    expect(h.sync.status.kind).toBe('failed');
    expect(h.store.get(KEY)).toBe(other);
  });

  it.each([
    ['corpo vazio', { status: 200, raw: '' }],
    ['HTML de proxy', { status: 200, raw: '<html>ok</html>' }],
    ['JSON sem revisão', { status: 200, body: { ok: true } }],
    ['applied sem rev', { status: 200, body: { ok: true, applied: true } }],
    ['rev como texto', { status: 200, body: { ok: true, applied: true, rev: '1' } }],
    ['aplicada com outra revisão', { status: 200, body: { ok: true, applied: true, rev: 7 } }],
    ['recusada com revisão menor', { status: 200, body: { ok: true, applied: false, rev: 1 } }],
  ] as const)('200 sem revisão confirmada (%s) não vira "Salvo na conta": guarda e tenta de novo', async (_n, reply) => {
    const h = harness({ replies: [reply as Reply] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.statuses.some((s) => s.kind === 'saved')).toBe(false);
    expect(h.sync.status).toMatchObject({ kind: 'retrying', reason: 'unavailable' });
    expect(lookSyncLabel(h.sync.status)).not.toBe('Salvo na conta');
    expect(h.store.size).toBe(1);
    await h.advance(RETRY_MAX_MS); // próxima tentativa recebe uma confirmação de verdade
    expect(h.sync.status.kind).toBe('saved');
    expect(h.store.size).toBe(0);
  });

  it('Retry-After acima de 60 s é respeitado por inteiro: nem retryNow, nem nova alteração, nem keepalive adiantam', async () => {
    const h = harness({ replies: [{ status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': '300' } }] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status).toMatchObject({ kind: 'retrying', inMs: 300_000, reason: 'rate_limited' });
    await h.advance(RETRY_MAX_MS + 1000);
    h.sync.retryNow(); // "online" / página visível
    h.sync.queue({ v: 2 }); // nova alteração no editor
    h.sync.pagehide();
    await h.advance(300_000 - RETRY_MAX_MS - 1000 - 1); // 1 ms antes do fim
    expect(h.sent).toHaveLength(1); // nada antes do fim do Retry-After
    await h.advance(2);
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1].look).toEqual({ v: 2 });
    expect(h.sync.status.kind).toBe('saved');
  });

  it('Retry-After como data HTTP também vale por inteiro; o formato é lido sem teto', async () => {
    expect(retryAfterMs('3600', 0)).toBe(3_600_000);
    expect(retryAfterMs(new Date(1_000_000 + 90_000).toUTCString(), 1_000_000)).toBe(90_000);
    expect(retryAfterMs('depois', 0)).toBeNull();
    expect(retryAfterMs(null, 0)).toBeNull();
    const at = new Date(1_122_000).toUTCString(); // data HTTP tem resolução de segundos; o 429 chega em 1_001_500
    const h = harness({ replies: [{ status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': at } }] });
    h.sync.queue({ v: 1 });
    await h.advance(DEBOUNCE_MS);
    expect(h.sync.status).toMatchObject({ kind: 'retrying', inMs: 120_500 });
    await h.advance(120_499);
    expect(h.sent).toHaveLength(1);
    await h.advance(2);
    expect(h.sync.status.kind).toBe('saved');
  });

  it('confirmedRev: aplicada exige a revisão enviada; recusada exige revisão da conta ≥ enviada', () => {
    expect(confirmedRev(10, { applied: true, rev: 10 })).toBe(10);
    expect(confirmedRev(10, { applied: false, rev: 12 })).toBe(12);
    expect(confirmedRev(10, { applied: false, rev: 10 })).toBe(10);
    for (const b of [null, {}, 'x', { applied: true, rev: 11 }, { applied: false, rev: 9 }, { applied: 'yes', rev: 10 }, { applied: true, rev: 10.5 }]) expect(confirmedRev(10, b)).toBeNull();
  });
});

