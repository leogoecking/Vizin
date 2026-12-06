// RoomCore (P1.0): contrato do protocolo, presença, épocas, duplicatas, reconexão,
// idempotência e testes negativos (roadmap §P1.0, ADR-0005 rev. 1.1). Local, em memória.
import { describe, expect, it } from 'vitest';
import { MemoryRoom, type MemoryConn } from '../server/src/room/memory';
import { CLOSE, encode, parseServer, PROTO, type ClientMsg, type ServerMsg } from '../src/net/protocol';
import { CONTENT_HASH, ROOM_CAPACITY } from '../src/net/content';
import { evaluate, keyCode, keyVector, KEY_NONE, segmentBlocked } from '../src/core/motion';
import { scene } from '../server/src/room/factory';
import { DEAD_AFTER_MS, LIMITS } from '../server/src/room/core';

class Client {
  inbox: ServerMsg[] = [];
  raw: string[] = [];
  closed: { code: number; reason: string } | null = null;
  conn: MemoryConn;
  constructor(readonly room: MemoryRoom, readonly id: string) {
    this.conn = room.connect(id, (t) => {
      this.raw.push(t);
      const p = parseServer(t);
      if (!p.ok) throw new Error(`servidor enviou mensagem inválida: ${t}`);
      this.inbox.push(p.msg);
    }, (code, reason) => { this.closed = { code, reason }; });
  }
  send(m: ClientMsg | string): void { this.room.message(this.conn, typeof m === 'string' ? m : encode(m)); }
  hello(extra: Partial<Extract<ClientMsg, { t: 'hello' }>> = {}): void {
    this.send({ t: 'hello', proto: PROTO, build: 'test', catalog: CONTENT_HASH, cs: `cs-${this.id}-0001`.slice(0, 32), ...extra });
  }
  of<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] { return this.inbox.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[]; }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined { const a = this.of(t); return a[a.length - 1]; }
  clear(): void { this.inbox = []; this.raw = []; }
}

function setup(opts: { capacity?: number; probes?: boolean } = {}) {
  let now = 1_000_000;
  const room = new MemoryRoom(() => now, { probes: opts.probes ?? true, capacity: opts.capacity });
  return { room, advance: (ms: number) => { now += ms; }, now: () => now };
}

describe('entrada, presença e contrato', () => {
  it('hello → welcome com o próprio avatar; os outros recebem join; todas as mensagens validam no cliente', () => {
    const { room } = setup();
    const a = new Client(room, 'ana');
    a.hello();
    const w = a.last('welcome')!;
    expect(w.you).toBe('ana');
    expect(w.avatars.map((x) => x.id)).toEqual(['ana']);
    expect(w.lastQ).toBeNull();
    expect(w.cap).toBe(ROOM_CAPACITY);
    const b = new Client(room, 'bia');
    b.hello();
    expect(b.last('welcome')!.avatars.map((x) => x.id).sort()).toEqual(['ana', 'bia']);
    const j = a.last('join')!;
    expect(j.avatar.id).toBe('bia');
    // primeiro evento de estado da época: snapshot rs 0 antes do join rs 1
    expect(a.inbox.map((m) => m.t)).toEqual(['welcome', 'snapshot', 'join', 'join']);
  });

  it('eventos de estado têm ep e rs consecutivo; diretos não têm rs', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const b = new Client(room, 'bia'); b.hello();
    a.send({ t: 'move.key', d: keyCode(1, 0), p: a.last('welcome')!.avatars[0].m.p });
    a.send({ t: 'time', c: 5 });
    const states = b.inbox.filter((m) => m.t === 'join' || m.t === 'move' || m.t === 'leave') as Array<{ ep: string; rs: number }>;
    const rs = states.map((m) => m.rs);
    for (let i = 1; i < rs.length; i++) expect(rs[i]).toBe(rs[i - 1] + 1);
    expect(new Set(states.map((m) => m.ep)).size).toBe(1);
    expect('rs' in a.last('time')!).toBe(false);
  });

  it('saída: leave para os outros; a sala esvazia sem duplicatas', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const b = new Client(room, 'bia'); b.hello();
    room.clientClose(b.conn);
    expect(a.last('leave')!.id).toBe('bia');
    expect(room.core.snapshotAvatars().map((x) => x.id)).toEqual(['ana']);
  });

  it('time {c} → time {c, s} com o relógio do servidor', () => {
    const { room, now } = setup();
    const a = new Client(room, 'ana'); a.hello();
    a.send({ t: 'time', c: 1234.5 });
    expect(a.last('time')).toEqual({ t: 'time', c: 1234.5, s: now() });
  });

  it('anexo de cada conexão fica bem abaixo de 16 KB', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    for (let i = 0; i < 20; i++) a.send({ t: 'move.to', to: [3 + (i % 5), 8] });
    expect(room.maxAttachment).toBeLessThan(4 * 1024);
  });
});

describe('duplicatas e reconexão', () => {
  it('segunda conexão da mesma identidade substitui a primeira (4002), herda a posição, sem avatar duplicado nem leave', () => {
    const { room, advance } = setup();
    const obs = new Client(room, 'obs'); obs.hello();
    const a1 = new Client(room, 'ana'); a1.hello();
    a1.send({ t: 'move.key', d: keyCode(1, 0), p: a1.last('welcome')!.avatars.find((x) => x.id === 'ana')!.m.p });
    advance(500);
    obs.clear();
    const a2 = new Client(room, 'ana');
    a2.hello({ cs: 'cs-ana-0001' });
    expect(a1.closed?.code).toBe(CLOSE.replaced);
    expect(obs.of('leave')).toHaveLength(0);
    const ids = room.core.snapshotAvatars().map((x) => x.id);
    expect(ids.filter((x) => x === 'ana')).toHaveLength(1);
    // posição herdada (onde a1 estava agora), não o spawn
    const w = a2.last('welcome')!;
    const me = w.avatars.find((x) => x.id === 'ana')!;
    expect(me.m.p[0]).toBeGreaterThan(a1.last('welcome')!.avatars.find((x) => x.id === 'ana')!.m.p[0]);
  });

  it('reconexão em até 60 s retoma a posição (resume); depois disso, volta ao spawn', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const p0 = a.last('welcome')!.avatars[0].m.p;
    a.send({ t: 'move.key', d: keyCode(1, 0), p: p0 });
    advance(700);
    room.clientClose(a.conn);
    advance(5_000);
    const a2 = new Client(room, 'ana'); a2.hello({ resume: true });
    const p1 = a2.last('welcome')!.avatars[0].m.p;
    expect(p1[0]).toBeGreaterThan(p0[0] + 1);
    room.clientClose(a2.conn);
    advance(61_000);
    const a3 = new Client(room, 'ana'); a3.hello({ resume: true });
    expect(a3.last('welcome')!.avatars[0].m.p).toEqual(p0);
  });

  it('CA-09 (P1.1): objeto hiberna durante a queda; a retomada vem do marco e o avatar volta ao mesmo ponto', () => {
    const { room, advance } = setup();
    const obs = new Client(room, 'obs'); obs.hello(); // sala segue viva, mas ociosa (o ping não acorda o objeto)
    const a = new Client(room, 'ana'); a.hello();
    const p0 = a.last('welcome')!.avatars.find((x) => x.id === 'ana')!.m.p;
    a.send({ t: 'move.key', d: keyCode(1, 0), p: p0 });
    advance(700);
    a.send({ t: 'move.key', d: KEY_NONE, p: p0 });
    advance(1000);
    room.clientClose(a.conn);
    const left = room.marks.get('ana|cs-ana-0001')!.back!.p;
    expect(left.x).toBeGreaterThan(p0[0] + 1);
    advance(5_000);
    room.hibernate(); // memória de retomada perdida
    advance(15_000);
    const a2 = new Client(room, 'ana'); a2.hello({ resume: true });
    expect(a2.last('welcome')!.avatars.find((x) => x.id === 'ana')!.m.p).toEqual([left.x, left.y]);
    // outra página (cs nova) não herda o ponto: entra pelo spawn
    room.clientClose(a2.conn);
    room.hibernate();
    const a3 = new Client(room, 'ana'); a3.hello({ resume: true, cs: 'cs-ana-outra-pag' });
    expect(a3.last('welcome')!.avatars.find((x) => x.id === 'ana')!.m.p).toEqual(p0);
  });

  it('o cliente nunca escolhe a posição de entrada', () => {
    const { room } = setup();
    const a = new Client(room, 'ana');
    a.send(JSON.stringify({ t: 'hello', proto: PROTO, build: 'x', catalog: CONTENT_HASH, cs: 'abcdefgh1234', p: [1, 1] }));
    expect(a.last('welcome')).toBeUndefined();
    expect(a.last('error')!.code).toBe('bad_fields');
  });
});

describe('crédito de correção sobrevive a reconexões (hardening P1.0)', () => {
  // Antes: todo hello criava crédito cheio (0,75), inclusive ao herdar a posição de uma conexão
  // substituída ou retomada. Reconectar em sequência dava 0,75 tile de "teleporte" a cada vez.
  const me = (room: MemoryRoom, id = 'ana') => {
    const w = room.core.snapshotAvatars().find((x) => x.id === id)!;
    return w.m.p;
  };
  /** Livre na sala: direção (unitária) em que 0,7 tile a partir de p não esbarra em nada. */
  const freeDir = (p: [number, number]): [number, number] => {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (!segmentBlocked(scene.map, { x: p[0], y: p[1] }, { x: p[0] + dx * 0.8, y: p[1] + dy * 0.8 })) return [dx, dy];
    }
    throw new Error('spawn sem saída');
  };

  it('substituição (4002) herda o crédito gasto: a âncora seguinte é cortada, não aceita', () => {
    const { room } = setup();
    const a1 = new Client(room, 'ana'); a1.hello();
    const p0 = me(room); const [dx, dy] = freeDir(p0);
    a1.send({ t: 'move.key', d: KEY_NONE, p: [p0[0] + dx * 0.7, p0[1] + dy * 0.7] }); // gasta 0,7
    expect(a1.last('move.reject')).toBeUndefined();
    const spent = a1.conn.att.credit!.value;
    expect(spent).toBeLessThan(0.06);
    const a2 = new Client(room, 'ana'); a2.hello({ cs: 'cs-ana-0002' });
    expect(a1.closed?.code).toBe(CLOSE.replaced);
    expect(a2.conn.att.credit!.value).toBeLessThanOrEqual(spent + 1e-9);
    const p1 = me(room);
    a2.send({ t: 'move.key', d: KEY_NONE, p: [p1[0] - dx * 0.7, p1[1] - dy * 0.7] });
    expect(a2.last('move.reject')?.cut).toBe(true);
  });

  it('retomada (resume) em até 60 s herda o crédito; a reposição conta do instante do anexo antigo', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const p0 = me(room); const [dx, dy] = freeDir(p0);
    a.send({ t: 'move.key', d: KEY_NONE, p: [p0[0] + dx * 0.7, p0[1] + dy * 0.7] });
    const spent = a.conn.att.credit!;
    room.clientClose(a.conn);
    advance(1_000); // repõe 0,32
    const b = new Client(room, 'ana'); b.hello({ resume: true });
    const c = b.conn.att.credit!;
    expect(c.value + 0.32 * ((c.at - spent.at) / 1000)).toBeLessThanOrEqual(spent.value + 0.32 * 1 + 1e-6);
    const p1 = me(room);
    b.send({ t: 'move.key', d: KEY_NONE, p: [p1[0] - dx * 0.7, p1[1] - dy * 0.7] });
    expect(b.last('move.reject')?.cut).toBe(true);
    // sem resume, volta ao spawn: crédito novo não dá vantagem (posição fixa do servidor)
    room.clientClose(b.conn);
    const s = new Client(room, 'ana'); s.hello();
    expect(s.conn.att.credit!.value).toBe(0.75);
  });

  it('propriedade: reconexões e substituições sucessivas não somam crédito — D ≤ 0,75 + 0,32·T parado', () => {
    // Cliente adversário parado (só correções, nenhum deslocamento autoritativo): pede 0,7 tile
    // a cada mensagem e, entre elas, reconecta por substituição ou por close + resume, em
    // agendas aleatórias. Toda a distância aceita sai do crédito: D ≤ Cmax + r·T (+ ε do fio).
    for (let seed = 1; seed <= 40; seed++) {
      let x = seed * 2654435761 % 2 ** 32;
      const r = () => { x = (x * 1664525 + 1013904223) % 2 ** 32; return x / 2 ** 32; };
      const { room, advance } = setup();
      let c = new Client(room, 'ana'); c.hello();
      let n = 0, total = 0, T = 0, msgs = 0;
      let prev = me(room);
      for (let i = 0; i < 60; i++) {
        const dt = Math.floor(r() * 300);
        advance(dt); T += dt / 1000;
        const roll = r();
        if (roll < 0.35) { c = new Client(room, 'ana'); c.hello({ cs: `cs-ana-${String(++n).padStart(4, '0')}` }); }
        else if (roll < 0.6) { room.clientClose(c.conn); c = new Client(room, 'ana'); c.hello({ resume: true, cs: `cs-ana-${String(++n).padStart(4, '0')}` }); }
        const cur = me(room);
        total += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]); prev = cur;
        const ang = r() * Math.PI * 2;
        c.send({ t: 'move.key', d: KEY_NONE, p: [Math.round((cur[0] + Math.cos(ang) * 0.7) * 1000) / 1000, Math.round((cur[1] + Math.sin(ang) * 0.7) * 1000) / 1000] });
        msgs++;
        const nxt = me(room);
        total += Math.hypot(nxt[0] - prev[0], nxt[1] - prev[1]); prev = nxt;
        if (c.closed) break; // expulso por recusas: fim da agenda
      }
      // ε: no máximo 1,42e-3 de quantização por evento sem crédito
      expect({ seed, ok: total <= 0.75 + 0.32 * T + 1.5e-3 * (msgs + n) }).toEqual({ seed, ok: true });
    }
  });
});

describe('épocas e hibernação (simulada)', () => {
  it('ao reconstruir (hibernação/despejo), a sala volta pelos anexos com nova época; snapshot rs 0 antes do primeiro evento', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const b = new Client(room, 'bia'); b.hello();
    const ep1 = a.last('welcome')!.ep;
    room.hibernate();
    expect(room.core.ep).not.toBe(ep1);
    expect(room.core.snapshotAvatars().map((x) => x.id).sort()).toEqual(['ana', 'bia']);
    a.clear(); b.clear();
    a.send({ t: 'move.to', to: [5, 8] });
    const bm = b.inbox.map((m) => m.t);
    expect(bm[0]).toBe('snapshot');
    const snap = b.of('snapshot')[0];
    expect(snap.ep).toBe(room.core.ep);
    expect(snap.rs).toBe(0);
    expect(b.last('move')!.rs).toBe(1);
  });

  it('após hibernar, a mensagem seguinte vê posição, movimento em curso e crédito intactos (dos anexos)', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const p0 = a.last('welcome')!.avatars[0].m.p;
    a.send({ t: 'move.key', d: keyCode(1, -1), p: [p0[0] + 0.5, p0[1]] }); // gasta 0,5 de crédito
    const m1 = JSON.stringify(a.conn.att.m), c1 = a.conn.att.credit!.value;
    advance(300);
    room.hibernate();
    expect(JSON.stringify(a.conn.att.m)).toBe(m1);
    expect(a.conn.att.credit!.value).toBe(c1);
    // âncora honesta 300 ms depois: aceita sem correção (o movimento continuou "durante" a hibernação)
    // a avaliação depois de acordar continua o movimento a partir do anexo: parar onde o
    // servidor avalia não exige correção nem consome crédito além da reposição
    const ev = evaluate(scene.map, { kind: 'key', p: { x: a.conn.att.m!.p[0], y: a.conn.att.m!.p[1] }, t0: a.conn.att.m!.t0, d: keyCode(1, -1) }, a.conn.att.m!.t0 + 300);
    a.send({ t: 'move.key', d: KEY_NONE, p: [Math.round(ev.p.x * 1000) / 1000, Math.round(ev.p.y * 1000) / 1000] });
    expect(a.last('move.reject')).toBeUndefined();
    expect(a.conn.att.credit!.value).toBeGreaterThan(c1);
  });

  it('nada agenda timers: o núcleo não guarda estado entre eventos fora dos anexos (exceto retomada e contadores)', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const att = JSON.stringify(a.conn.att);
    room.hibernate();
    expect(JSON.stringify(a.conn.att)).toBe(att);
    a.send({ t: 'resync' });
    expect(a.last('snapshot')!.avatars.map((x) => x.id)).toEqual(['ana']);
  });
});

describe('idempotência (cs + q)', () => {
  it('mensagem repetida após reconexão não é reaplicada; marcador vem do anexo antigo ou do SQLite por 5 min', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello({ cs: 'pageload-0001' });
    a.send({ t: 'probe', q: 1 });
    a.send({ t: 'probe', q: 2 });
    expect(a.of('ack').map((m) => m.q)).toEqual([1, 2]);
    a.send({ t: 'probe', q: 2 });
    expect(a.last('error')).toEqual({ t: 'error', code: 'duplicate', q: 2 });
    // substituição (4002): marcador copiado do anexo antigo
    const a2 = new Client(room, 'ana'); a2.hello({ cs: 'pageload-0001' });
    expect(a2.last('welcome')!.lastQ).toBe(2);
    a2.send({ t: 'probe', q: 2 });
    expect(a2.last('error')!.code).toBe('duplicate');
    // fecha e volta em 4 min: marcador do SQLite
    room.clientClose(a2.conn);
    advance(4 * 60_000);
    const a3 = new Client(room, 'ana'); a3.hello({ cs: 'pageload-0001' });
    expect(a3.last('welcome')!.lastQ).toBe(2);
    // outra carga de página (cs novo): marcador desconhecido
    room.clientClose(a3.conn);
    const a4 = new Client(room, 'ana'); a4.hello({ cs: 'pageload-0002' });
    expect(a4.last('welcome')!.lastQ).toBeNull();
    // depois de 5 min, o marcador expira
    room.clientClose(a4.conn);
    advance(6 * 60_000);
    const a5 = new Client(room, 'ana'); a5.hello({ cs: 'pageload-0001' });
    expect(a5.last('welcome')!.lastQ).toBeNull();
  });

  it('probe só existe com a opção ligada (fora de produção)', () => {
    const { room } = setup({ probes: false });
    const a = new Client(room, 'ana'); a.hello();
    a.send({ t: 'probe', q: 1 });
    expect(a.last('error')!.code).toBe('unknown_type');
  });
});

describe('testes negativos (segurança)', () => {
  it('mensagens malformadas: JSON inválido, tipo desconhecido, campo extra, número não finito, grande demais', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const cases: Array<[string, string]> = [
      ['{nao json', 'bad_json'],
      ['[1,2]', 'bad_envelope'],
      ['{"t":"teleport","p":[1,1]}', 'unknown_type'],
      ['{"t":"move.key","d":1,"p":[1,1],"x":1}', 'bad_fields'],
      ['{"t":"move.key","d":9,"p":[1,1]}', 'bad_fields'],
      ['{"t":"move.key","d":1,"p":[1e999,1]}', 'bad_fields'],
      ['{"t":"move.to","to":[2.5,3]}', 'bad_fields'],
      [JSON.stringify({ t: 'time', c: 1, pad: 'x'.repeat(3000) }), 'too_large'],
    ];
    for (const [text, code] of cases) {
      a.send(text);
      expect({ text: text.slice(0, 40), code: a.last('error')!.code }).toEqual({ text: text.slice(0, 40), code });
    }
    expect(a.closed).toBeNull();
  });

  it('antes do hello, só hello: qualquer outra mensagem fecha (4000)', () => {
    const { room } = setup();
    const a = new Client(room, 'ana');
    a.send({ t: 'move.to', to: [3, 3] });
    expect(a.closed?.code).toBe(CLOSE.bad_request);
    expect(room.core.snapshotAvatars()).toHaveLength(0);
  });

  it('protocolo e conteúdo incompatíveis: 4001', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello({ proto: 99 });
    expect(a.closed?.code).toBe(CLOSE.proto_unsupported);
    const b = new Client(room, 'bia'); b.hello({ catalog: 'deadbeef' });
    expect(b.closed?.code).toBe(CLOSE.proto_unsupported);
    expect(b.last('notice')!.code).toBe('content_mismatch');
  });

  it('sala cheia: 4004 (capacidade configurável)', () => {
    const { room } = setup({ capacity: 2 });
    new Client(room, 'a').hello();
    new Client(room, 'b').hello();
    const c = new Client(room, 'c'); c.hello();
    expect(c.closed?.code).toBe(CLOSE.room_full);
  });

  it('aparência maliciosa é saneada pelo servidor; não vaza para os outros', () => {
    const { room } = setup();
    const obs = new Client(room, 'obs'); obs.hello();
    const a = new Client(room, 'ana');
    a.hello({ look: { schema: 'x', body: '<script>', items: { hair: { id: '../../etc' } } } as unknown as Record<string, unknown> });
    const look = obs.last('join')!.avatar.look as Record<string, unknown>;
    expect(JSON.stringify(look)).not.toContain('<script>');
    expect(JSON.stringify(look)).not.toContain('../');
  });

  it('teleporte e atravessar parede: recusados, sem deslocar; posição dentro de móvel: recusada', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const p = a.last('welcome')!.avatars[0].m.p;
    a.send({ t: 'move.key', d: keyCode(1, 0), p: [p[0] + 8, p[1]] });
    const r = a.last('move.reject')!;
    expect(r.cut).toBe(false);
    expect(r.reason).toBe('jump');
    expect(r.m.p).toEqual(p);
    a.send({ t: 'move.key', d: KEY_NONE, p: [0.1, 0.1] }); // canto: parede
    expect(a.last('move.reject')!.reason).toBe('invalid');
  });

  it('velocidade: cliente que pede 1 tile à frente a cada mensagem é cortado; distância aceita respeita 0,75 + 3,52·T', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    let p = a.last('welcome')!.avatars[0].m.p;
    const start = [...p];
    // corredor livre à direita do spawn? anda para +x pedindo +1,2 tile a cada 400 ms
    let total = 0;
    for (let i = 0; i < 10; i++) {
      advance(400);
      a.send({ t: 'move.key', d: keyCode(1, -1), p: [p[0] + 1.2, p[1]] });
      const m = a.last('move')!.m;
      total += Math.hypot(m.p[0] - p[0], m.p[1] - p[1]);
      p = m.p;
    }
    const T = 4;
    expect(total).toBeLessThanOrEqual(0.75 + 3.52 * T + 1e-6);
    expect(a.of('move.reject').length).toBeGreaterThan(0);
    void start;
  });

  it('velocidade 1,5×: âncoras a cada 0,5 s pedindo 4,8 tiles/s são cortadas (não recusadas)', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const start = a.last('welcome')!.avatars[0].m.p;
    // direção com espaço livre a partir do spawn
    const map = scene.map;
    const d = [0, 1, 2, 3, 5, 6, 7, 8].find((k) => {
      const v = keyVector(k);
      return !segmentBlocked(map, { x: start[0], y: start[1] }, { x: start[0] + v.x * 8, y: start[1] + v.y * 8 });
    });
    expect(d, 'precisa de um corredor livre de 8 tiles a partir do spawn').toBeDefined();
    const v = keyVector(d!);
    let p = start;
    a.send({ t: 'move.key', d: d!, p });
    for (let i = 0; i < 3; i++) {
      advance(500);
      const ask: [number, number] = [p[0] + v.x * 4.8 * 0.5, p[1] + v.y * 4.8 * 0.5];
      a.send({ t: 'move.key', d: d!, p: ask });
      p = a.last('move')!.m.p;
    }
    const rej = a.of('move.reject');
    expect(rej.filter((r) => r.cut).length).toBeGreaterThan(0);
    expect(rej.filter((r) => !r.cut)).toHaveLength(0);
  });

  it('instante do cliente (c) adulterado não muda a regra: só a origem de desenho, limitada a 300 ms', () => {
    const { room, now, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const p = a.last('welcome')!.avatars[0].m.p;
    advance(1000);
    a.send({ t: 'move.key', d: keyCode(1, -1), p, c: now() - 999_999 });
    const m = a.last('move')!.m;
    expect(m.t0).toBe(now());
    expect(m.ts).toBe(now() - 300);
    advance(1000);
    a.send({ t: 'move.key', d: keyCode(1, -1), p: a.conn.att.m!.p, c: now() + 999_999 });
    expect(a.last('move')!.m.ts).toBe(now());
  });

  it('resync acima do limite: rate_limited', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    a.send({ t: 'resync' });
    a.send({ t: 'resync' });
    expect(a.of('snapshot').length).toBeGreaterThanOrEqual(1);
    expect(a.last('error')).toMatchObject({ code: 'rate_limited', re: 'resync' });
  });

  it('mais de 30 recusas por minuto: desconexão (4008)', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    for (let i = 0; i < 40 && !a.closed; i++) {
      advance(400); // dentro do limite de taxa: 2,5 msg/s
      a.send({ t: 'move.key', d: KEY_NONE, p: [0.1, 0.1] });
    }
    expect(a.closed?.code).toBe(CLOSE.rate_limited);
    expect(a.of('move.reject').length).toBe(31);
  });

  it('limite de taxa: rajada de movimento acima de 3/s (rajada 6) recebe rate_limited; abuso contínuo desconecta (4008)', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    for (let i = 0; i < 10; i++) a.send({ t: 'move.to', to: [4 + (i % 3), 8] });
    const limited = a.of('error').filter((e) => e.code === 'rate_limited');
    expect(limited.length).toBe(10 - LIMITS.move.burst);
    expect(limited[0].re).toBe('move.to');
    for (let i = 0; i < 60 && !a.closed; i++) a.send({ t: 'time', c: i });
    expect(a.closed?.code).toBe(CLOSE.rate_limited);
    expect(room.core.snapshotAvatars().map((x) => x.id)).not.toContain('ana');
  });

  it('conexão morta (sem heartbeat nem mensagem por > 75 s) é removida no próximo evento, sem timer', () => {
    const { room, advance } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const b = new Client(room, 'bia'); b.hello();
    advance(DEAD_AFTER_MS - 1000);
    a.conn.ping = 1_000_000 + DEAD_AFTER_MS - 1000; // ana responde heartbeats
    advance(2000);
    a.send({ t: 'time', c: 1 });
    expect(b.closed?.code).toBe(1001);
    expect(a.last('leave')!.id).toBe('bia');
  });

  it('hello repetido não duplica o avatar', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello(); a.hello();
    expect(a.last('error')!.code).toBe('hello_repeated');
    expect(room.core.snapshotAvatars()).toHaveLength(1);
  });

  it('uma identidade não move o avatar de outra', () => {
    const { room } = setup();
    const a = new Client(room, 'ana'); a.hello();
    const b = new Client(room, 'bia'); b.hello();
    const before = JSON.stringify(b.conn.att.m);
    a.send({ t: 'move.to', to: [6, 8] });
    expect(JSON.stringify(b.conn.att.m)).toBe(before);
    // não existe campo de alvo no protocolo: tentar especificar outro id é campo extra
    a.send(JSON.stringify({ t: 'move.to', to: [6, 8], id: 'bia' }));
    expect(a.last('error')!.code).toBe('bad_fields');
  });
});

// ---------- P1.1 (revisão): segurança do ponto de retomada gravado ----------
describe('retomada: ponto gravado não pode ser reaproveitado', () => {
  const SPAWN = (() => { const s = scene.spawn(); return [s.tile[0] + 0.5, s.tile[1] + 0.5]; })();
  const posOf = (c: Client) => c.last('welcome')!.avatars.find((x) => x.id === c.id)!.m.p;
  /** anda pelo teclado `ms` e para; devolve a posição autoritativa ao parar */
  function walk(c: Client, advance: (ms: number) => void, d: number, ms: number): [number, number] {
    const p = c.last('move')?.m.p ?? posOf(c);
    c.send({ t: 'move.key', d, p: p as [number, number] });
    advance(ms);
    c.send({ t: 'move.key', d: KEY_NONE, p: p as [number, number] });
    const m = c.last('move')!; // parada: movimento ocioso na posição autoritativa
    expect(m.m.k).toBe('i');
    return [m.m.p[0], m.m.p[1]];
  }
  /** Invariante do orçamento (ADR-0004): da última posição conhecida até a retomada, em T segundos. */
  function withinBudget(from: number[], to: number[], seconds: number): boolean {
    if (to[0] === SPAWN[0] && to[1] === SPAWN[1]) return true; // entrada pelo spawn: posição do servidor
    return Math.hypot(to[0] - from[0], to[1] - from[1]) <= 0.75 + 3.52 * seconds + 1e-9;
  }

  it('várias páginas (cs) da mesma pessoa + hibernação: o ponto de uma página antiga não volta', () => {
    const { room, advance } = setup();
    new Client(room, 'obs').hello();
    const a1 = new Client(room, 'ana'); a1.hello({ cs: 'cs-pagina-1' });
    walk(a1, advance, keyCode(1, 0), 1200);
    advance(500);
    room.clientClose(a1.conn);
    const x = room.marks.get('ana|cs-pagina-1')!.back!.p;
    advance(100);
    const a2 = new Client(room, 'ana'); a2.hello({ cs: 'cs-pagina-2', resume: true });
    walk(a2, advance, keyCode(-1, 0), 1200);
    advance(500);
    room.clientClose(a2.conn);
    const y = room.marks.get('ana|cs-pagina-2')!.back!.p;
    expect(Math.hypot(x.x - y.x, x.y - y.y)).toBeGreaterThan(2); // pontos bem distintos
    advance(100);
    room.hibernate();
    const a3 = new Client(room, 'ana'); a3.hello({ cs: 'cs-pagina-1', resume: true }); // página 1 forjada
    const p = posOf(a3);
    expect(p).not.toEqual([x.x, x.y]);
    expect(withinBudget([y.x, y.y], p, 0.1)).toBe(true);
  });

  it('deploy sem hook depois de uma retomada: o mesmo ponto não serve duas vezes (nem o crédito)', () => {
    const { room, advance } = setup();
    new Client(room, 'obs').hello();
    const a1 = new Client(room, 'ana'); a1.hello();
    walk(a1, advance, keyCode(1, 0), 1200);
    advance(500);
    room.clientClose(a1.conn);
    const x = room.marks.get('ana|cs-ana-0001')!.back!.p;
    advance(100);
    room.hibernate();
    const a2 = new Client(room, 'ana'); a2.hello({ resume: true });
    expect(posOf(a2)).toEqual([x.x, x.y]); // a retomada legítima continua funcionando
    const y = walk(a2, advance, keyCode(-1, 0), 1200);
    advance(500);
    room.deploy(); // cai sem gravar nada: o servidor não sabe que ela está em y
    advance(100);
    const a3 = new Client(room, 'ana'); a3.hello({ resume: true });
    const p = posOf(a3);
    expect(p).not.toEqual([x.x, x.y]);
    expect(withinBudget(y, p, 0.6)).toBe(true);
  });

  it('registros antigos, corrompidos ou impossíveis: entra pelo spawn, com crédito novo limitado', () => {
    const wall = (() => { for (let y = 0; y < scene.map.height; y++) for (let x = 0; x < scene.map.width; x++) if (!scene.map.isWalkable(x, y)) return { x: x + 0.5, y: y + 0.5 }; throw new Error('sem parede'); })();
    const cases: Array<[string, (now: number) => { lastQ: number; at: number; back: unknown }]> = [
      ['linha da P1.0 (sem ponto)', (now) => ({ lastQ: 0, at: now - 1000, back: null })],
      ['ponto com mais de 60 s', (now) => ({ lastQ: 0, at: now - 61_000, back: { p: { x: 3.5, y: 8.5 }, at: now - 61_000, credit: { value: 0.75, at: now - 61_000 } } })],
      ['ponto no futuro', (now) => ({ lastQ: 0, at: now, back: { p: { x: 3.5, y: 8.5 }, at: now + 3_600_000, credit: { value: 0.75, at: now } } })],
      ['ponto dentro de parede', (now) => ({ lastQ: 0, at: now - 1000, back: { p: wall, at: now - 1000, credit: { value: 0.75, at: now - 1000 } } })],
      ['ponto fora do mapa', (now) => ({ lastQ: 0, at: now - 1000, back: { p: { x: -40, y: 900 }, at: now - 1000, credit: { value: 0.75, at: now - 1000 } } })],
      ['crédito acima do teto', (now) => ({ lastQ: 0, at: now - 1000, back: { p: { x: 3.5, y: 8.5 }, at: now - 1000, credit: { value: 99, at: now - 1000 } } })],
      ['crédito no futuro', (now) => ({ lastQ: 0, at: now - 1000, back: { p: { x: 3.5, y: 8.5 }, at: now - 1000, credit: { value: 0.75, at: now + 3_600_000 } } })],
    ];
    for (const [name, mk] of cases) {
      const { room, now } = setup();
      room.marks.set('ana|cs-ana-0001', mk(now()) as never);
      const a = new Client(room, 'ana'); a.hello({ resume: true });
      expect({ name, p: posOf(a) }).toEqual({ name, p: SPAWN });
      expect(a.conn.att.credit!.value).toBeLessThanOrEqual(0.75);
      expect(a.conn.att.credit!.at).toBeLessThanOrEqual(now());
    }
  });
});
