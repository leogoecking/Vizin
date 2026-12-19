// Cola do multiplayer no navegador (P1.0): liga NetSession + WsTransport ao World (avatares),
// à entrada (teclado/clique) e a um indicador de conexão. Ativado só com ?net=...; sem isso o
// protótipo continua offline, exatamente como antes.
import type { Vec2 } from '../core/iso';
import type { SeatPose, World } from '../core/world';
import { keyCodeFromVector, KEY_NONE } from '../core/motion';
import type { Look } from '../avatar/types';
import type { Action } from '../world/interact';
import type { InteractionPort } from '../world/pending';
import { sanitizeLook } from '../avatar/persistence';
import { CONTENT_HASH } from './content';
import './net.css';
import { NetSession, newClientSession } from './session';
import { WsTransport, type NetStatus } from './transport';
import { offlineHref } from './mode';
import { WorldSync } from './world-sync';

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
  nickname_taken: 'Nickname em uso — clique para escolher outro',
  full: 'Sala cheia — tentando de novo · clique para jogar offline',
  closed: 'Multiplayer fechado agora · clique para jogar offline',
};

const OFFLINE_LABEL = {
  chosen: 'Offline — explorando sozinho · clique para entrar na resenha',
  unavailable: 'Offline — servidor indisponível · clique para tentar de novo',
  closed: 'Offline — multiplayer fechado agora · clique para tentar de novo',
} as const;

/** Aviso de modo offline quando o multiplayer era o padrão (alpha): clicar tenta o online de novo. */
export function showOfflineNotice(reason: keyof typeof OFFLINE_LABEL): void {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'vz-net';
  b.dataset.state = 'offline';
  b.setAttribute('role', 'status');
  b.append(Object.assign(document.createElement('i'), { ariaHidden: 'true' }), document.createTextNode(OFFLINE_LABEL[reason]));
  b.addEventListener('click', () => {
    const u = new URL(location.href);
    u.searchParams.delete('net');
    location.assign(u.toString());
  });
  document.body.append(b);
}

export class Multiplayer {
  readonly session: NetSession;
  readonly transport: WsTransport;
  private readonly badge = document.createElement('div');
  readonly sync: WorldSync;

  /** `seats`: geometria dos assentos da sala (P1.5a), para desenhar quem está sentado. */
  constructor(private readonly world: World, private readonly playerId: string, url: string, token: string | null, look: Look, private readonly seats: (id: string) => SeatPose | undefined = () => undefined, onStatus?: (status: NetStatus) => void) {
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
      onStatus: (s) => { this.showStatus(s); onStatus?.(s); },
      probe: async () => {
        try {
          const r = await fetch(healthUrl(url), { cache: 'no-store' });
          if (!r.ok) return false;
          const h = (await r.json().catch(() => null)) as { mp?: unknown } | null;
          return h?.mp === false ? 'closed' : true;
        } catch { return false; }
      },
    });
    this.badge.className = 'vz-net';
    this.badge.setAttribute('role', 'status');
    this.badge.setAttribute('aria-live', 'polite');
    this.badge.addEventListener('click', () => {
      const st = this.transport.status;
      if (st === 'nickname_taken') {
        void fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' }).then((response) => {
          if (response.ok) location.reload();
          else this.badge.title = 'Não foi possível liberar a sessão. Clique para tentar novamente.';
        }, () => { this.badge.title = 'Não foi possível liberar a sessão. Clique para tentar novamente.'; });
      } else if (st === 'replaced' || st === 'denied') this.transport.reconnectNow();
      // sala cheia ou orçamento fechado: a alternativa é o modo offline (mesma página, ?net=off)
      else if (st === 'full' || st === 'closed') { this.transport.stop(); location.assign(offlineHref(location.href)); }
    });
    document.body.append(this.badge);
    this.sync = new WorldSync(world, this.session, playerId, seats);
    const me = world.get(playerId);
    me.external = { moving: false };
    // eco saneado da própria aparência: se o servidor a corrigiu, adota a versão dele (a não ser
    // que uma mais nova já esteja esperando para sair)
    const prev = this.session.onEvent;
    this.session.onEvent = (e) => {
      prev(e);
      if (e.kind !== 'look' || !e.self || this.session.lookWaiting) return;
      const look = sanitizeLook(this.session.selfLook).look;
      if (JSON.stringify(look) !== JSON.stringify(this.world.get(this.playerId).look)) this.onSelfLook(look);
    };
    this.transport.start();
  }

  dispose(): void {
    this.transport.stop();
    this.badge.remove();
    this.world.get(this.playerId).external = undefined;
  }

  private showStatus(s: NetStatus): void {
    this.badge.dataset.state = s;
    this.badge.replaceChildren(Object.assign(document.createElement('i'), { ariaHidden: 'true' }), document.createTextNode(LABEL[s]));
    this.badge.title = s === 'nickname_taken' ? 'Clique para escolher outro nickname' : s === 'replaced' || s === 'denied' ? 'Clique para tentar de novo'
      : s === 'full' || s === 'closed' ? 'Clique para jogar offline (sem os outros jogadores)' : '';
  }

  /** Aparência própria confirmada pelo servidor e diferente da local (aparência adulterada/antiga). */
  onSelfLook: (look: Look) => void = () => {};

  // ---- aparência (P1.1) ----
  /** O editor salvou/fechou: vale para a sala (e para o próximo `hello`). */
  setLook(look: Look): void { this.session.setLook(look); }

  // ---- interações da sala (N4) ----
  /** Ações encaminhadas pelo cliente de rede nesta carga de página (medição). */
  readonly interactionStats = { requested: 0 };
  /**
   * Ação da sala confirmada pelo jogador. P1.5a: sentar vira pedido `sit` (o avatar só senta com o
   * evento `seat` da sala). As demais interações ainda aplicam o efeito local ("em breve").
   */
  requestInteraction(a: Action, apply: (a: Action) => void): void {
    this.interactionStats.requested++;
    if (a.kind === 'sit' && a.seat) { this.session.sit(a.seat); return; }
    apply(a);
  }

  /** Porto de interações da RoomUI no multiplayer. */
  port(apply: (a: Action) => void): InteractionPort {
    return {
      request: (a) => this.requestInteraction(a, apply),
      stand: () => { this.session.stand(); },
      seated: () => this.session.selfSeat?.id ?? null,
      sitting: () => this.session.pendingSit?.seat ?? null,
    };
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
      const pose = this.session.selfSeat ? this.seats(this.session.selfSeat.id) : undefined;
      if (pose) {
        // P1.5a: sentado (confirmado). A predição continua parada no acesso.
        this.world.setSeat(this.playerId, pose);
        me.external = { moving: false };
      } else {
        if (me.seat) this.world.setSeat(this.playerId, undefined);
        const ev = self.predictor.eval(now);
        me.pos = self.predictor.drawPos(now);
        me.external = { moving: ev.moving };
        if (ev.moving) me.dir = this.session.selfDir(now);
      }
    }
    this.sync.update();
  }

  get peerCount(): number { return this.session.peers.size; }
}
