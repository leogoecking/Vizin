// Cola do multiplayer no navegador (P1.0): liga NetSession + WsTransport ao World (avatares),
// à entrada (teclado/clique) e a um indicador de conexão. Ativado só com ?net=...; sem isso o
// protótipo continua offline, exatamente como antes.
import type { Vec2 } from '../core/iso';
import type { World } from '../core/world';
import { keyCodeFromVector, KEY_NONE } from '../core/motion';
import type { Look } from '../avatar/types';
import { sanitizeLook } from '../avatar/persistence';
import { CONTENT_HASH } from './content';
import './net.css';
import { NetSession, newClientSession } from './session';
import { WsTransport, type NetStatus } from './transport';

const TOKEN_KEY = 'vizin.net.token';

/** Lê o token do fragmento (#token=...) e o tira da barra de endereço; guarda só nesta aba. */
export function takeToken(): string | null {
  const m = /(?:^|[#&])token=([A-Za-z0-9._-]+)/.exec(location.hash);
  if (m) {
    sessionStorage.setItem(TOKEN_KEY, m[1]);
    history.replaceState(null, '', location.pathname + location.search);
    return m[1];
  }
  return sessionStorage.getItem(TOKEN_KEY);
}

/** /api/health na mesma origem do WebSocket (ws→http, wss→https). */
export function healthUrl(ws: string): string {
  const u = new URL(ws);
  u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
  u.pathname = '/api/health';
  u.search = '';
  return u.toString();
}

export function wsUrl(mode: string): string | null {
  if (mode === 'staging') return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws/room`;
  if (mode === 'local') return 'ws://127.0.0.1:8787/ws/room';
  return null;
}

const LABEL: Record<NetStatus, string> = {
  connecting: 'Conectando…', online: 'Online', reconnecting: 'Reconectando…', offline: 'Offline',
  replaced: 'Aberto em outra aba', outdated: 'Versão desatualizada — recarregue', denied: 'Acesso negado',
  full: 'Sala cheia — tentando de novo', closed: 'Multiplayer fechado agora',
};

export class Multiplayer {
  readonly session: NetSession;
  readonly transport: WsTransport;
  private readonly badge = document.createElement('div');
  private readonly ids = new Set<string>();

  constructor(private readonly world: World, private readonly playerId: string, url: string, token: string, look: Look) {
    this.session = new NetSession({
      map: world.map, now: () => performance.now(), send: (t) => this.transport.send(t),
      build: import.meta.env.MODE, contentHash: CONTENT_HASH,
      cs: newClientSession((n) => crypto.getRandomValues(new Uint8Array(n))), look,
    });
    this.transport = new WsTransport({
      url, token, session: this.session,
      create: (u, p) => new WebSocket(u, p) as unknown as import('./transport').WsLike,
      now: () => performance.now(), random: Math.random,
      setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id as number),
      onStatus: (s) => this.showStatus(s),
      probe: async () => {
        try { return (await fetch(healthUrl(url), { cache: 'no-store' })).ok; } catch { return false; }
      },
    });
    this.badge.className = 'vz-net';
    this.badge.setAttribute('role', 'status');
    this.badge.setAttribute('aria-live', 'polite');
    this.badge.addEventListener('click', () => {
      if (this.transport.status === 'replaced' || this.transport.status === 'denied') this.transport.reconnectNow();
    });
    document.body.append(this.badge);
    const me = world.get(playerId);
    me.external = { moving: false };
    this.transport.start();
  }

  private showStatus(s: NetStatus): void {
    this.badge.dataset.state = s;
    this.badge.replaceChildren(Object.assign(document.createElement('i'), { ariaHidden: 'true' }), document.createTextNode(LABEL[s]));
    if (s === 'replaced' || s === 'denied') this.badge.title = 'Clique para tentar de novo';
  }

  // ---- entrada do jogador ----
  setIntent(v: Vec2): void { this.session.key(keyCodeFromVector(v) ?? KEY_NONE); }
  moveTo(tile: Vec2): boolean { return this.session.click(tile); }

  /** Quadro: sessão, posição própria e avatares remotos no World. */
  update(): void {
    this.session.tick();
    const now = performance.now();
    const me = this.world.get(this.playerId);
    const self = this.session.self;
    if (self) {
      const ev = self.predictor.eval(now);
      me.pos = self.predictor.drawPos(now);
      me.external = { moving: ev.moving };
      if (ev.moving) me.dir = this.session.selfDir(now);
    }
    const rt = this.session.renderT();
    const seen = new Set<string>();
    for (const peer of this.session.peers.values()) {
      const id = `net:${peer.id}`;
      seen.add(id);
      let a = this.world.avatars.get(id);
      if (!a) {
        const look = sanitizeLook(peer.look).look;
        a = { id, pos: peer.remote.pos(rt), dir: peer.remote.dir, state: 'idle', animTime: 0, intent: { x: 0, y: 0 }, path: [], look, external: { moving: false } };
        this.world.avatars.set(id, a);
        this.ids.add(id);
      }
      a.pos = peer.remote.pos(rt);
      a.dir = peer.remote.dir;
      a.external = { moving: peer.remote.moving(rt) };
    }
    // quem saiu (leave ou snapshot sem ele): some do mundo — nunca duplica
    for (const id of [...this.ids]) {
      if (!seen.has(id)) { this.world.avatars.delete(id); this.ids.delete(id); }
    }
  }

  get peerCount(): number { return this.session.peers.size; }
}
