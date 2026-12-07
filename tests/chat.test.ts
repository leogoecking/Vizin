// P1.3a — chat público: protocolo, sala autoritativa (identidade, limpeza, limites, modo lento,
// filtro, deduplicação, hibernação, contexto de denúncia, logs sem conteúdo) e a sessão do cliente
// (eco, erros, deduplicação visual e reconexão com e sem marco, ADR-0005).
import { describe, expect, it } from 'vitest';
import { CONTENT_HASH } from '../src/net/content';
import { encode, parseClient, parseServer, PROTO, type ServerMsg } from '../src/net/protocol';
import { CHAT_MAX, CHAT_WIRE_MAX, bubbleMs, cleanChatText } from '../src/net/chat-text';
import { NetSession, type SessionEvent } from '../src/net/session';
import { MemoryRoom, type MemoryConn } from '../server/src/room/memory';
import { scene } from '../server/src/room/factory';
import { CHAT_KEEP, LIMITS, SLOW } from '../server/src/room/core';
import { makeChatFilter } from '../server/src/room/chat-filter';

/** Sala real + clientes crus (mensagens escritas à mão). */
function rig(opts: { chatTerms?: string } = {}) {
  let t = 10_000;
  const room = new MemoryRoom(() => t, { probes: true, seed: 9, ...opts });
  const mk = (id: string, cs = `${id}xxxxxxxxxxxxxxxx`.slice(0, 16)) => {
    const inbox: ServerMsg[] = [];
    const closes: number[] = [];
    const c = room.connect(id, (text) => inbox.push(JSON.parse(text) as ServerMsg), (code) => closes.push(code));
    room.message(c, encode({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs }));
    const of = <K extends ServerMsg['t']>(k: K) => inbox.filter((m) => m.t === k) as Array<Extract<ServerMsg, { t: K }>>;
    return { c, inbox, closes, of, send: (m: object) => room.message(c, JSON.stringify(m)) };
  };
  return { room, mk, get t() { return t; }, set t(v) { t = v; } };
}

describe('texto do chat (compartilhado cliente/servidor)', () => {
  it('limpa controles, bidi, invisíveis e zalgo; preserva emojis compostos; recusa vazio e > 200 caracteres', () => {
    expect(cleanChatText('  oi\n\ttudo   bem?  ')).toEqual({ ok: true, text: 'oi tudo bem?' });
    expect(cleanChatText('‮evil⁦x​­')).toEqual({ ok: true, text: 'evilx' });
    const emoji = '👨‍👩‍👧‍👦 🏳️‍🌈 👍🏽 1️⃣ 🇧🇷 🏴󠁧󠁢󠁳󠁣󠁴󠁿';
    expect(cleanChatText(emoji)).toEqual({ ok: true, text: emoji });
    expect((cleanChatText('á̂̃̄̅̆') as { text: string }).text).toBe('á̂̃̄'.normalize('NFC'));
    for (const v of ['', '   ', '​ㅤ⠀', '\u0000\u0007']) expect(cleanChatText(v)).toEqual({ ok: false, code: 'chat_empty' });
    expect(cleanChatText('x'.repeat(CHAT_MAX)).ok).toBe(true);
    expect(cleanChatText('x'.repeat(CHAT_MAX + 1))).toEqual({ ok: false, code: 'chat_too_long' });
    expect(cleanChatText('😀'.repeat(CHAT_MAX)).ok).toBe(true); // 200 emojis = 200 caracteres
    expect(cleanChatText('x'.repeat(CHAT_WIRE_MAX + 1))).toEqual({ ok: false, code: 'chat_too_long' });
    expect(cleanChatText(42)).toEqual({ ok: false, code: 'chat_invalid' });
    // texto hostil continua texto: nada é interpretado nem "escapado" aqui (quem desenha usa textContent)
    expect(cleanChatText('<script>alert(1)</script> javascript:alert(1) <img src=x onerror=alert(1)>')).toEqual({ ok: true, text: '<script>alert(1)</script> javascript:alert(1) <img src=x onerror=alert(1)>' });
    const once = cleanChatText('a‮ b\n\n c') as { text: string };
    expect(cleanChatText(once.text)).toEqual({ ok: true, text: once.text }); // idempotente
  });

  it('balão proporcional ao tamanho, entre 4 e 10 s', () => {
    expect(bubbleMs('oi')).toBe(4000);
    expect(bubbleMs('x'.repeat(60))).toBeGreaterThan(bubbleMs('x'.repeat(20)));
    expect(bubbleMs('x'.repeat(200))).toBe(10_000);
  });
});

describe('protocolo: chat (aditivo no v2)', () => {
  it('C→S só {t, text, q}: autor, nome e horário falsificados são recusados', () => {
    const ok = (m: object) => parseClient(JSON.stringify(m)).ok;
    expect(ok({ t: 'chat', text: 'oi', q: 1 })).toBe(true);
    for (const extra of [{ from: 'bia' }, { name: 'Bia' }, { ts: 1 }, { id: 'x' }]) expect(ok({ t: 'chat', text: 'oi', q: 1, ...extra })).toBe(false);
    expect(ok({ t: 'chat', text: 'oi' })).toBe(false);
    expect(ok({ t: 'chat', text: 'oi', q: 0 })).toBe(false);
    expect(ok({ t: 'chat', text: ['oi'], q: 1 })).toBe(false);
    expect(ok({ t: 'chat', text: 'x'.repeat(CHAT_WIRE_MAX + 1), q: 1 })).toBe(false);
  });
  it('S→C: efêmera com id/from/name/text/ts; q opcional; error.wait e notice.until opcionais', () => {
    const ok = (m: object) => parseServer(JSON.stringify(m)).ok;
    expect(ok({ t: 'chat', id: 'ep-1', from: 'ana', name: 'Ana', text: 'oi', ts: 5 })).toBe(true);
    expect(ok({ t: 'chat', id: 'ep-1', from: 'ana', name: 'Ana', text: 'oi', ts: 5, q: 3 })).toBe(true);
    expect(ok({ t: 'chat', id: 'ep-1', from: 'ana', text: 'oi', ts: 5 })).toBe(false);
    expect(ok({ t: 'error', code: 'slow_mode', re: 'chat', q: 2, wait: 4000 })).toBe(true);
    expect(ok({ t: 'error', code: 'slow_mode', wait: -1 })).toBe(false);
    expect(ok({ t: 'notice', code: 'slow_mode', until: 99 })).toBe(true);
  });
});

describe('sala: chat autoritativo', () => {
  it('identidade, nickname e horário do servidor; texto limpo; eco com q só para o autor', () => {
    const r = rig();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    ana.send({ t: 'chat', text: '  oi‮ gente  ', q: 1 });
    const [toBia] = bia.of('chat');
    const [echo] = ana.of('chat');
    expect(toBia).toMatchObject({ from: 'ana', name: 'ana', text: 'oi gente', ts: r.t });
    expect(toBia.q).toBeUndefined();
    expect(echo).toMatchObject({ id: toBia.id, from: 'ana', text: 'oi gente', q: 1 });
    // falsificação: campos de identidade no pedido → recusado inteiro, nada difundido
    ana.send({ t: 'chat', text: 'sou a bia', q: 2, from: 'bia', name: 'bia' });
    expect(ana.of('error').at(-1)).toMatchObject({ code: 'bad_fields' });
    expect(bia.of('chat')).toHaveLength(1);
  });

  it('duplicata (q ≤ lastQ) não difunde de novo; texto vazio/longo/inválido é recusado com o q', () => {
    const r = rig();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    ana.send({ t: 'chat', text: 'uma vez', q: 5 });
    r.t += 2000;
    ana.send({ t: 'chat', text: 'uma vez', q: 5 });
    ana.send({ t: 'chat', text: 'antiga', q: 3 });
    expect(bia.of('chat').map((m) => m.text)).toEqual(['uma vez']);
    // 5 foi aceita (duplicate = entregue); 3 nunca foi aceita como chat: `chat_stale`, nunca "entregue"
    expect(ana.of('error').map((e) => [e.code, e.q])).toEqual([['duplicate', 5], ['chat_stale', 3]]);
    r.t += 2000;
    ana.send({ t: 'chat', text: ' ​ ', q: 6 });
    r.t += 2000;
    ana.send({ t: 'chat', text: 'y'.repeat(201), q: 7 });
    expect(ana.of('error').slice(-2).map((e) => [e.code, e.re, e.q])).toEqual([['chat_empty', 'chat', 6], ['chat_too_long', 'chat', 7]]);
    expect(bia.of('chat')).toHaveLength(1);
  });

  it('CA-07: flood de 50 mensagens/s é limitado na sala; os outros recebem no máximo a taxa permitida; o flooder cai (4008)', () => {
    const r = rig();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    let q = 0;
    const perSecond: number[] = [];
    for (let s = 0; s < 5 && !ana.closes.length; s++) {
      const before = bia.of('chat').length;
      for (let i = 0; i < 50 && !ana.closes.length; i++) { r.t += 20; ana.send({ t: 'chat', text: `spam ${q}`, q: ++q }); }
      perSecond.push(bia.of('chat').length - before);
    }
    // rajada 3 no primeiro segundo; depois, no máximo ~1 a cada 1,5 s
    expect(perSecond[0]).toBeLessThanOrEqual(LIMITS.chat.burst + 1);
    for (const n of perSecond.slice(1)) expect(n).toBeLessThanOrEqual(1);
    expect(ana.closes).toEqual([4008]);
    const got = bia.of('chat').length;
    expect(got).toBeLessThanOrEqual(LIMITS.chat.burst + Math.ceil((perSecond.length * 1000) / 1500));
    expect(ana.of('error').filter((e) => e.code === 'rate_limited').length).toBeGreaterThan(20);
  });

  it('teto sustentado de 20/min mesmo respeitando 1 a cada 1,5 s', () => {
    const r = rig();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    for (let q = 1; q <= 40; q++) { r.t += 1500; ana.send({ t: 'chat', text: `msg ${q}`, q }); } // 60 s
    expect(bia.of('chat').length).toBeLessThanOrEqual(LIMITS.chatMin.burst + 20 + 1); // folga + 20/min
    const before = bia.of('chat').length;
    for (let q = 41; q <= 120; q++) { r.t += 1500; ana.send({ t: 'chat', text: `msg ${q}`, q }); } // +120 s
    expect(bia.of('chat').length - before).toBeLessThanOrEqual(41); // sustentado: ~20/min
    expect(ana.closes).toEqual([]); // ritmo humano rápido: recusas, sem expulsão
  });

  it('modo lento automático: > 30 mensagens/min na sala → aviso a todos; depois, 1 a cada 10 s por pessoa (com espera)', () => {
    const r = rig();
    const people = Array.from({ length: 12 }, (_, i) => r.mk(`p${i}`));
    let q = 0;
    for (let round = 0; round < 3; round++) for (const p of people) { r.t += 100; p.send({ t: 'chat', text: `rodada ${round}`, q: ++q }); }
    const notices = people[0].of('notice').filter((n) => n.code === 'slow_mode');
    expect(notices).toHaveLength(1);
    expect(notices[0].until).toBeGreaterThan(r.t);
    expect(r.room.core.slowUntil).toBe(notices[0].until);
    const p0 = people[0];
    r.t += 1500;
    p0.send({ t: 'chat', text: 'de novo', q: ++q });
    const e = p0.of('error').at(-1)!;
    expect(e).toMatchObject({ code: 'slow_mode', re: 'chat' });
    expect(e.wait).toBeGreaterThan(0);
    expect(e.wait).toBeLessThanOrEqual(SLOW.gapMs);
    r.t += e.wait!;
    p0.send({ t: 'chat', text: 'agora sim', q: ++q });
    expect(people[1].of('chat').at(-1)).toMatchObject({ text: 'agora sim' });
    // sala acalma: depois do prazo, sem modo lento (conferido na próxima mensagem; sem timer)
    r.t += SLOW.holdMs + 1;
    p0.send({ t: 'chat', text: 'calmo', q: ++q });
    r.t += 1600;
    p0.send({ t: 'chat', text: 'calmo 2', q: ++q });
    expect(people[1].of('chat').slice(-2).map((m) => m.text)).toEqual(['calmo', 'calmo 2']);
  });

  it('filtro configurável (vazio por padrão): recusa termos com acento, leet, repetição e separadores; log sem conteúdo', () => {
    expect(makeChatFilter('')).toBeNull();
    expect(makeChatFilter(undefined)).toBeNull();
    const r = rig({ chatTerms: 'termograve, ruim*, ~evasao' });
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    let q = 0;
    const tries = ['isso é TÉRMOGRAVE!', 't3rmogr4ve', 'termograaaave', 'muito ruimzinho', 'e.v.a.s.a.o total', 'nada demais aqui', 'termogravex não é palavra inteira'];
    for (const text of tries) { r.t += 1600 * 2; ana.send({ t: 'chat', text, q: ++q }); }
    expect(bia.of('chat').map((m) => m.text)).toEqual(['nada demais aqui', 'termogravex não é palavra inteira']);
    expect(ana.of('error').filter((e) => e.code === 'chat_blocked')).toHaveLength(5);
    const logs = r.room.logs.join('\n');
    expect(logs).toContain('chat_blocked');
    for (const text of tries) expect(logs).not.toContain(text);
  });

  it('nenhum texto de chat vai para os logs da sala (mesmo em recusa por limite e expulsão)', () => {
    const r = rig();
    const ana = r.mk('ana');
    r.mk('bia');
    for (let q = 1; q <= 80 && !ana.closes.length; q++) { r.t += 10; ana.send({ t: 'chat', text: `segredo-${q}`, q }); }
    expect(r.room.logs.length).toBeGreaterThan(0);
    expect(r.room.logs.join('\n')).not.toContain('segredo');
  });

  it('hibernação: anexo guarda o chat recente; ids continuam únicos (época nova); contexto de denúncia junta anexos e SQLite', () => {
    const r = rig();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    ana.send({ t: 'chat', text: 'antes', q: 1 });
    r.t += 30_000;
    r.room.hibernate();
    ana.send({ t: 'chat', text: 'depois', q: 2 });
    const ids = bia.of('chat').map((m) => m.id);
    expect(new Set(ids).size).toBe(2);
    expect(ana.c.att.chat?.map((l) => l[1])).toEqual(['antes', 'depois']);
    r.t += 2000;
    bia.send({ t: 'chat', text: 'tchau', q: 1 });
    r.room.clientClose(bia.c); // a linha do marco leva o chat dela (sem gravação extra)
    expect([...r.room.marks.values()].find((m) => m.chat)?.chat).toMatchObject({ name: 'bia', lines: [[r.t, 'tchau']] });
    r.room.hibernate();
    expect(r.room.core.recentChat().map((l) => `${l.user}:${l.text}`)).toEqual(['ana:antes', 'ana:depois', 'bia:tchau']);
  });

  it('anexo < 16 KB no pior caso: 30 mensagens de 200 emojis compostos ficam limitadas (CHAT_KEEP)', () => {
    const r = rig();
    const ana = r.mk('ana');
    const heavy = '👨‍👩‍👧‍👦'.repeat(54); // 594 unidades UTF-16, 54 caracteres
    for (let q = 1; q <= 30; q++) { r.t += 10_000; ana.send({ t: 'chat', text: heavy, q }); }
    const units = (ana.c.att.chat ?? []).reduce((s, l) => s + l[1].length, 0);
    expect(units).toBeLessThanOrEqual(CHAT_KEEP.units);
    expect(JSON.stringify(ana.c.att).length).toBeLessThan(16 * 1024); // MemoryConn também falharia acima disso
    expect(r.room.maxAttachment).toBeLessThan(16 * 1024);
  });
});

/** Sessão do cliente contra a sala, com controle manual do que chega em cada sentido. */
function wired() {
  let t = 50_000;
  const room = new MemoryRoom(() => t, { probes: true, seed: 3 });
  const events: SessionEvent[] = [];
  let conn: MemoryConn | null = null;
  let dropDown = false;
  let dropUp = false;
  const session = new NetSession({
    map: scene.map, now: () => t, build: 'x', contentHash: CONTENT_HASH, cs: 'cswiredxxxxxxxxx',
    send: (text) => { if (conn && !dropUp) room.message(conn, text); },
  });
  session.onEvent = (e) => events.push(e);
  const open = () => {
    const c = room.connect('ana', (text) => { if (!dropDown && conn === c) session.onText(text); }, () => {});
    conn = c;
    session.onOpen();
  };
  const bia = { inbox: [] as ServerMsg[] };
  const joinBia = () => {
    const bc = room.connect('bia', (text) => bia.inbox.push(JSON.parse(text) as ServerMsg));
    room.message(bc, encode({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs: 'csbiaxxxxxxxxxxx' }));
  };
  joinBia();
  const biaChats = () => bia.inbox.filter((m) => m.t === 'chat').map((m) => (m as { text: string }).text);
  const status = (local: number) => events.filter((e) => e.kind === 'chat_status' && e.local === local).map((e) => (e as { state: string; code?: string }).state + (('code' in e && e.code) ? `:${e.code}` : ''));
  return {
    room, session, events, open, biaChats, status,
    advance: (ms: number) => { t += ms; },
    close: () => { const c = conn!; conn = null; session.onClose(); room.clientClose(c); },
    deploy: () => { conn = null; session.onClose(); room.deploy(); joinBia(); }, // o deploy derruba todos
    set dropDown(v: boolean) { dropDown = v; }, set dropUp(v: boolean) { dropUp = v; },
  };
}

describe('sessão do cliente: eco, erros e reconexão (ADR-0005)', () => {
  it('"enviada" só com o eco; recusa do servidor vira "failed" com o código; duplicatas visuais ignoradas', () => {
    const w = wired();
    w.open();
    const r = w.session.chat('olá 👋') as { ok: true; local: number };
    expect(w.status(r.local)).toEqual(['sending', 'sent']);
    expect(w.biaChats()).toEqual(['olá 👋']);
    const mine = w.events.filter((e) => e.kind === 'chat');
    expect(mine).toHaveLength(1);
    expect((mine[0] as { msg: { self: boolean } }).msg.self).toBe(true);
    // mesmo evento entregue duas vezes (id igual): aparece uma vez
    const echo = JSON.stringify({ t: 'chat', id: (mine[0] as { msg: { id: string } }).msg.id, from: 'bia', name: 'bia', text: 'x', ts: 1 });
    w.session.onText(echo);
    expect(w.events.filter((e) => e.kind === 'chat')).toHaveLength(1);
    expect(w.session.chatStats.duplicatesIgnored).toBe(1);
    expect(w.session.chat('   ')).toEqual({ ok: false, code: 'chat_empty' }); // regra antecipada no cliente
  });

  it('eco perdido + queda: o marco (lastQ) prova que chegou — não reenvia (exatamente uma vez)', () => {
    const w = wired();
    w.open();
    w.dropDown = true; // a sala recebe, mas o eco não chega
    const r = w.session.chat('chegou?') as { ok: true; local: number };
    w.close();
    w.dropDown = false;
    w.advance(3000);
    w.open();
    expect(w.status(r.local)).toEqual(['sending', 'sent']);
    expect(w.biaChats()).toEqual(['chegou?']);
    expect(w.session.chatStats.resent).toBe(0);
  });

  it('mensagem que não chegou + queda: reenvia com a MESMA q após o welcome (exatamente uma vez)', () => {
    const w = wired();
    w.open();
    w.dropUp = true;
    const r = w.session.chat('perdida no caminho') as { ok: true; local: number };
    w.close();
    w.dropUp = false;
    w.advance(3000);
    w.open();
    expect(w.biaChats()).toEqual(['perdida no caminho']);
    expect(w.status(r.local)).toEqual(['sending', 'sending', 'sent']);
    expect(w.session.chatStats.resent).toBe(1);
  });

  it('sala derrubada sem hook (marco perdido): no máximo uma vez — fica "indeterminada", sem reenvio automático', () => {
    const w = wired();
    w.open();
    w.dropDown = true;
    w.dropUp = true;
    const r = w.session.chat('talvez') as { ok: true; local: number };
    w.deploy();
    w.dropDown = false;
    w.dropUp = false;
    w.advance(3000);
    w.open();
    expect(w.status(r.local)).toEqual(['sending', 'unknown:unconfirmed']); // pode ter chegado antes do deploy: sem prova, nem enviada nem recusada
    expect(w.biaChats()).toEqual([]);
    // a pessoa decide reenviar: q nova, entregue uma vez
    const again = w.session.chat('talvez') as { ok: true; local: number };
    expect(w.status(again.local)).toEqual(['sending', 'sent']);
    expect(w.biaChats()).toEqual(['talvez']);
  });

  it('digitada sem conexão: espera e sai depois do welcome', () => {
    const w = wired();
    const r = w.session.chat('cedo demais') as { ok: true; local: number };
    expect(w.session.chatPending).toBe(1);
    w.open();
    expect(w.biaChats()).toEqual(['cedo demais']);
    expect(w.status(r.local)).toEqual(['sending', 'sent']);
  });

  it('aparência e chat compartilham o q sem se atrapalhar (marco único por cs)', () => {
    const w = wired();
    w.open();
    w.session.setLook({ body: 'urban', skin: '#D9A07A', hairColor: '#1E1612', expression: 'happy', items: {} });
    const r = w.session.chat('depois do visual') as { ok: true; local: number };
    expect(w.status(r.local)).toEqual(['sending', 'sent']);
    expect(w.session.lookPending).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Revisão pré-merge (PR #14): reconexão não contorna limites, contexto de moderação preservado e
// entrega só com prova. Cada teste reproduz o defeito encontrado na revisão.
// ---------------------------------------------------------------------------------------------

const LOOK = { body: 'urban', skin: '#D9A07A', hairColor: '#1E1612', expression: 'happy', items: {} };

describe('pré-merge 1: reconexão e substituição não recarregam as fichas do chat', () => {
  const accepted = (who: { of: (k: 'chat') => Array<{ from: string }> }, id: string) => who.of('chat').filter((m) => m.from === id).length;

  it('reconexões sucessivas (mesma página e páginas novas) não dão rajada nova', () => {
    const r = rig();
    const bia = r.mk('bia');
    let ana = r.mk('ana', 'csanapagina00000');
    let q = 0;
    for (let i = 0; i < 3; i++) ana.send({ t: 'chat', text: `a${i}`, q: ++q });
    expect(accepted(bia, 'ana')).toBe(3);
    // 12 reconexões em 1,2 s, alternando mesma cs e cs nova, cada uma tentando a rajada inteira
    for (let i = 0; i < 12; i++) {
      r.t += 100;
      r.room.clientClose(ana.c);
      const cs = i % 2 ? 'csanapagina00000' : `csnova${String(i).padStart(10, '0')}`;
      ana = r.mk('ana', cs);
      const base = i % 2 ? q : 0;
      for (let k = 1; k <= 3; k++) ana.send({ t: 'chat', text: `r${i}-${k}`, q: base + k + 100 * i });
      q = Math.max(q, base + 3 + 100 * i);
    }
    // 1,2 s depois da rajada: no máximo 3 + 1,2/1,5 → 3 (sem a correção: 3 + 12×3 = 39)
    expect(accepted(bia, 'ana')).toBeLessThanOrEqual(LIMITS.chat.burst + 1);
  });

  it('sustentado: reconectar a cada 3 s não fura os 20/min (folga de 10)', () => {
    const r = rig();
    const bia = r.mk('bia');
    let ana = r.mk('ana');
    let q = 0;
    for (let s = 0; s < 60; s += 3) {
      for (let k = 0; k < 3; k++) ana.send({ t: 'chat', text: `s${s}-${k}`, q: ++q });
      r.t += 3000;
      r.room.clientClose(ana.c);
      ana = r.mk('ana');
    }
    expect(accepted(bia, 'ana')).toBeLessThanOrEqual(LIMITS.chatMin.burst + 20 + 1);
  });

  it('substituição (outra aba/conexão da mesma identidade) herda as fichas e a última aceita (modo lento)', () => {
    const r = rig();
    const bia = r.mk('bia');
    const ana1 = r.mk('ana', 'csanaaba10000000');
    for (let q = 1; q <= 3; q++) ana1.send({ t: 'chat', text: `x${q}`, q });
    const ana2 = r.mk('ana', 'csanaaba20000000'); // substitui (4002) sem passar pelo close gravado
    expect(ana1.closes).toEqual([4002]);
    ana2.send({ t: 'chat', text: 'furou?', q: 1 });
    expect(ana2.of('error').at(-1)).toMatchObject({ code: 'rate_limited', q: 1 });
    // modo lento individual: a última aceita segue a pessoa
    r.t += 11_000;
    r.room.core.slowUntil = r.t + 60_000;
    ana2.send({ t: 'chat', text: 'lenta 1', q: 2 });
    expect(bia.of('chat').at(-1)?.text).toBe('lenta 1');
    r.t += 2000;
    r.room.clientClose(ana2.c);
    const ana3 = r.mk('ana', 'csanaaba30000000');
    ana3.send({ t: 'chat', text: 'lenta 2', q: 1 });
    expect(ana3.of('error').at(-1)).toMatchObject({ code: 'slow_mode', q: 1 });
    expect(ana3.of('error').at(-1)?.wait).toBeGreaterThan(7000);
    expect(bia.of('chat').map((m) => m.text)).not.toContain('lenta 2');
  });

  it('hibernação entre as reconexões (memória perdida): as fichas vêm do SQLite/anexo', () => {
    const r = rig();
    const bia = r.mk('bia');
    let ana = r.mk('ana');
    for (let q = 1; q <= 3; q++) ana.send({ t: 'chat', text: `h${q}`, q });
    r.room.hibernate(); // conexões abertas: fichas no anexo
    ana.send({ t: 'chat', text: 'h4', q: 4 });
    expect(ana.of('error').at(-1)).toMatchObject({ code: 'rate_limited' });
    r.room.clientClose(ana.c);
    r.room.hibernate(); // fechada: fichas no marco gravado
    ana = r.mk('ana', 'csoutrapagina000');
    ana.send({ t: 'chat', text: 'h5', q: 1 });
    expect(ana.of('error').at(-1)).toMatchObject({ code: 'rate_limited' });
    expect(accepted(bia, 'ana')).toBe(3);
    r.t += 1500; // e a reposição continua contando normalmente
    ana.send({ t: 'chat', text: 'h6', q: 2 });
    expect(accepted(bia, 'ana')).toBe(4);
  });
});

describe('pré-merge 2: contexto de moderação sobrevive a reconexões e substituições', () => {
  const ctx = (r: ReturnType<typeof rig>) => r.room.core.recentChat(r.t, 72 * 3600_000, 500).map((l) => `${l.user}:${l.text}`);
  const chatRows = (r: ReturnType<typeof rig>, user: string) => [...r.room.marks].filter(([k, m]) => k.startsWith(`${user}|`) && m.chat);

  it('mesma cs reconectando: o INSERT OR REPLACE não apaga as mensagens anteriores', () => {
    const r = rig();
    let ana = r.mk('ana');
    ana.send({ t: 'chat', text: 'primeira', q: 1 });
    r.t += 2000;
    r.room.clientClose(ana.c);
    ana = r.mk('ana'); // mesma cs
    ana.send({ t: 'chat', text: 'segunda', q: 2 });
    r.t += 2000;
    r.room.clientClose(ana.c);
    expect(ctx(r)).toEqual(['ana:primeira', 'ana:segunda']);
    expect(chatRows(r, 'ana')).toHaveLength(1);
  });

  it('substituição: o chat da conexão substituída (que não grava ao fechar) não se perde', () => {
    const r = rig();
    const ana1 = r.mk('ana', 'csanaaba10000000');
    ana1.send({ t: 'chat', text: 'na aba 1', q: 1 });
    r.t += 2000;
    const ana2 = r.mk('ana', 'csanaaba20000000');
    expect(ctx(r)).toEqual(['ana:na aba 1']); // aberta: vem do anexo, sem repetir
    ana2.send({ t: 'chat', text: 'na aba 2', q: 1 });
    r.t += 2000;
    r.room.clientClose(ana2.c);
    r.room.hibernate();
    expect(ctx(r)).toEqual(['ana:na aba 1', 'ana:na aba 2']);
  });

  it('páginas novas: no máximo uma linha com chat por identidade, sem duplicar, com teto CHAT_KEEP', () => {
    const r = rig();
    for (let i = 0; i < 40; i++) {
      const ana = r.mk('ana', `cspagina${String(i).padStart(8, '0')}`);
      ana.send({ t: 'chat', text: `m${i}`, q: 1 });
      expect(new Set(ctx(r)).size).toBe(ctx(r).length); // aberta + gravada: nunca 2×
      r.t += 3100; // abaixo dos 20/min (as fichas seguem a pessoa entre as páginas)
      r.room.clientClose(ana.c);
      expect(chatRows(r, 'ana')).toHaveLength(1);
    }
    const lines = chatRows(r, 'ana')[0][1].chat!.lines;
    expect(lines).toHaveLength(CHAT_KEEP.lines);
    expect(lines.at(-1)![1]).toBe('m39');
    expect(ctx(r)).toEqual(lines.map((l) => `ana:${l[1]}`));
  });

  it('retenção: linhas com mais de 72 h não são regravadas; a linha expirada some na próxima gravação (expurgo preguiçoso)', () => {
    const r = rig();
    let ana = r.mk('ana');
    ana.send({ t: 'chat', text: 'velha', q: 1 });
    r.t += 2000;
    r.room.clientClose(ana.c);
    r.t += 72 * 3600_000 - 5000; // ainda dentro de 72 h
    ana = r.mk('ana', 'csnovapagina0000');
    expect(ana.c.att.chat?.map((l) => l[1])).toEqual(['velha']);
    r.t += 5000; // passou de 72 h desde a mensagem
    ana.send({ t: 'chat', text: 'nova', q: 1 });
    r.room.clientClose(ana.c);
    expect(chatRows(r, 'ana')[0][1].chat!.lines.map((l) => l[1])).toEqual(['nova']);
    // nenhuma outra gravação na sala por 72 h: a linha continua (preguiçoso); a 1ª gravação depois a apaga
    r.t += 72 * 3600_000 + 1;
    expect(chatRows(r, 'ana')).toHaveLength(1);
    const bia = r.mk('bia');
    r.room.clientClose(bia.c);
    expect(chatRows(r, 'ana')).toHaveLength(0);
  });

  it('custo: reconectar na mesma página grava 1 linha por desconexão; trocar de página com chat, +1', () => {
    const r = rig();
    let ana = r.mk('ana');
    ana.send({ t: 'chat', text: 'oi', q: 1 });
    r.room.clientClose(ana.c);
    expect(r.room.rowsWritten).toBe(1);
    ana = r.mk('ana');
    r.room.clientClose(ana.c);
    expect(r.room.rowsWritten).toBe(2);
    ana = r.mk('ana', 'csoutrapagina000');
    r.room.clientClose(ana.c);
    expect(r.room.rowsWritten).toBe(4); // a linha nova + limpar o chat da antiga
  });
});

describe('pré-merge 3: lastQ não prova entrega de chat', () => {
  it('sala: recusa + operação com q maior → reenvio da q recusada é `chat_stale`, nunca `duplicate`', () => {
    const r = rig();
    const ana = r.mk('ana');
    const bia = r.mk('bia');
    ana.send({ t: 'chat', text: 'aceita', q: 1 });
    ana.send({ t: 'chat', text: 'b', q: 2 });
    ana.send({ t: 'chat', text: 'c', q: 3 });
    ana.send({ t: 'chat', text: 'recusada', q: 4 }); // 4ª da rajada: rate_limited
    expect(ana.of('error').at(-1)).toMatchObject({ code: 'rate_limited', q: 4 });
    ana.send({ t: 'look', look: LOOK, q: 5 }); // lastQ = 5
    r.room.hibernate();
    ana.send({ t: 'chat', text: 'recusada', q: 4 });
    ana.send({ t: 'chat', text: 'aceita', q: 1 });
    expect(ana.of('error').slice(-2).map((e) => [e.code, e.q])).toEqual([['chat_stale', 4], ['duplicate', 1]]);
    // reconexão (marco gravado): o welcome diz quais foram aceitas
    r.room.clientClose(ana.c);
    const again = r.mk('ana');
    expect(again.of('welcome')[0]).toMatchObject({ lastQ: 5, chat: { qs: [1, 2, 3], from: 1 } });
    expect(bia.of('chat').map((m) => m.text)).toEqual(['aceita', 'b', 'c']);
  });

  it('sala: fora da janela lembrada (CHAT_QS) é `chat_unknown`', () => {
    const r = rig();
    const ana = r.mk('ana');
    for (let q = 1; q <= 20; q++) { r.t += 3100; ana.send({ t: 'chat', text: `n${q}`, q }); }
    expect(ana.c.att.chatQs).toHaveLength(16);
    ana.send({ t: 'chat', text: 'n1', q: 1 });
    ana.send({ t: 'chat', text: 'n10', q: 10 });
    expect(ana.of('error').slice(-2).map((e) => [e.code, e.q])).toEqual([['chat_unknown', 1], ['duplicate', 10]]);
  });

  it('sessão: recusa com resposta perdida + aparência (q maior) + reconexão → "recusada", não "enviada"', () => {
    const w = wired();
    w.open();
    const ok = [1, 2, 3].map((i) => (w.session.chat(`ok ${i}`) as { local: number }).local);
    w.dropDown = true; // a sala recusa a 4ª (rajada), mas a resposta se perde
    const lost = (w.session.chat('quarta') as { local: number }).local;
    w.session.setLook(LOOK as never); // q maior, aceita: lastQ passa a quarta
    w.close();
    w.dropDown = false;
    w.advance(3000);
    w.open();
    for (const l of ok) expect(w.status(l)).toEqual(['sending', 'sent']);
    expect(w.status(lost)).toEqual(['sending', 'failed:chat_stale']);
    expect(w.biaChats()).toEqual(['ok 1', 'ok 2', 'ok 3']);
    expect(w.session.chatStats.resent).toBe(0);
  });

  it('sessão: aceita com eco perdido + aparência + reconexão → "enviada" (a lista de aceitas prova)', () => {
    const w = wired();
    w.open();
    w.dropDown = true;
    const r = (w.session.chat('chegou mesmo') as { local: number }).local;
    w.session.setLook(LOOK as never);
    w.close();
    w.dropDown = false;
    w.advance(3000);
    w.open();
    expect(w.status(r)).toEqual(['sending', 'sent']);
    expect(w.biaChats()).toEqual(['chegou mesmo']);
  });

  it('sessão: welcome sem a lista (servidor antigo) e q ≤ lastQ → indeterminada, nunca "enviada"', () => {
    const events: SessionEvent[] = [];
    const sent: string[] = [];
    const s = new NetSession({ map: scene.map, now: () => 1000, build: 'x', contentHash: CONTENT_HASH, cs: 'csantigoxxxxxxxx', send: (t) => sent.push(t) });
    s.onEvent = (e) => events.push(e);
    s.onOpen();
    const welcome = (lastQ: number | null) => JSON.stringify({ t: 'welcome', you: 'ana', ep: 'e1', rs: 0, now: 1000, lastQ, room: { id: 'r', version: 1 }, avatars: [], cap: 25 });
    s.onText(welcome(0));
    const r = (s.chat('e aí?') as { local: number }).local;
    s.onClose();
    s.onOpen();
    s.onText(welcome(1));
    const st = events.filter((e) => e.kind === 'chat_status' && e.local === r).map((e) => (e as { state: string }).state);
    expect(st).toEqual(['sending', 'unknown']);
    expect(parseServer(JSON.stringify({ ...JSON.parse(welcome(1)), chat: { qs: [1], from: 1 } })).ok).toBe(true);
    expect(parseServer(JSON.stringify({ ...JSON.parse(welcome(1)), chat: { qs: ['x'], from: 1 } })).ok).toBe(false);
  });
});
