// Interface da sala (P0.4): rótulo do objeto sob o ponteiro, aviso "E" quando o
// avatar está no ponto de interação, nome da área ao entrar, e o mapa de áreas
// (tecla I). Só DOM + consultas: as regras ficam em src/world/interact.ts.
import './room-ui.css';
import type { World } from '../core/world';
import type { WorldRenderer } from '../render/types';
import type { RoomScene } from '../world/room';
import { actionAt, actionsOf, faceToward, nearestActionOf, seatPose, STAND_LABEL, type Action } from '../world/interact';
import { PendingInteraction, type CancelReason, type InteractionPort } from '../world/pending';

const el = (cls: string, parent: HTMLElement = document.body) => {
  const e = document.createElement('div');
  e.className = cls;
  parent.append(e);
  return e;
};

export class RoomUI {
  private readonly tip = el('vz-tip');
  private readonly prompt = el('vz-prompt');
  private readonly zone = el('vz-zone');
  private readonly toast = el('vz-toast');
  private readonly tags: HTMLElement[] = [];
  readonly pending: PendingInteraction;
  private here: Action | null = null;
  private zoneId: string | null = null;
  private zoneTimer = 0;
  private toastTimer = 0;
  private hoverId: string | null = null;
  showMap = false;
  /** Interface pausada (editor de avatar aberto). */
  paused = false;

  /**
   * `mover`: multiplayer — o clique vai para a sessão (o servidor calcula o caminho) em vez do World.
   * `port`: para onde vão as ações (N4); sem ele, aplica o efeito local na hora (offline).
   */
  constructor(private readonly scene: RoomScene, private readonly world: World, private readonly renderer: WorldRenderer, private readonly playerId: string, private readonly mover?: (tile: { x: number; y: number }) => boolean, port?: InteractionPort) {
    this.pending = new PendingInteraction(mover ? 0.25 : 0);
    this.port = port ?? this.offlinePort();
    this.tip.hidden = true;
    this.prompt.hidden = true;
    this.zone.setAttribute('role', 'status');
    this.toast.setAttribute('role', 'status');
    this.toast.setAttribute('aria-live', 'polite');
  }

  /** Hover: realça e rotula móveis interativos. */
  hover(clientX: number | undefined, clientY: number | undefined): void {
    const id = clientX === undefined || clientY === undefined || this.paused ? null : this.renderer.pickFurniture(clientX, clientY);
    const actions = id ? actionsOf(this.scene, id) : [];
    const on = actions.length > 0;
    this.hoverId = on ? id : null;
    this.renderer.setHighlight(this.hoverId);
    this.renderer.canvas.classList.toggle('vz-pointer', on);
    this.tip.hidden = !on;
    if (!on) return;
    const f = this.scene.furniture.find((o) => o.id === id)!;
    const labels = [...new Set(actions.map((a) => a.label))];
    this.tip.replaceChildren(document.createTextNode(f.def.name), Object.assign(document.createElement('small'), { textContent: `${labels.join(' · ')} — clique para ir` }));
    this.tip.style.left = `${clientX}px`;
    this.tip.style.top = `${clientY}px`;
  }

  /** Offline (P1.5a): só o próprio avatar senta; a regra de alcance é a do ponto de acesso. */
  private offlinePort(): InteractionPort {
    return {
      request: (a) => {
        const pose = a.kind === 'sit' && a.seat ? seatPose(this.scene, a.seat) : undefined;
        if (!pose) { this.apply(a); return; }
        this.world.setSeat(this.playerId, pose);
      },
      stand: () => this.world.setSeat(this.playerId, undefined),
      seated: () => this.world.get(this.playerId).seat?.id ?? null,
      sitting: () => null,
    };
  }

  /** Clique num móvel interativo: anda até o ponto de acesso. Devolve true se tratou. */
  click(clientX: number, clientY: number): boolean {
    if (this.paused) return false;
    const id = this.renderer.pickFurniture(clientX, clientY);
    if (!id) return false;
    const p = this.world.get(this.playerId);
    const a = nearestActionOf(this.scene, id, p.pos);
    if (!a) return false;
    if (a.kind === 'sit' && a.seat && (a.seat === this.port.seated() || a.seat === this.port.sitting())) return true; // já está nele
    const tile = { x: a.access[0], y: a.access[1] };
    const ok = this.mover ? this.mover(tile) : this.world.moveTo(this.playerId, tile) !== null;
    if (ok) this.pending.start(a);
    else this.pending.cancel('destination');
    this.tip.hidden = true; // a câmera vai seguir o avatar: o rótulo ficaria fora do lugar
    return true;
  }

  /** Tecla de interação (E): sentado, levanta; senão, usa a ação do ponto em que o avatar está. */
  interact(): boolean {
    if (this.paused) return false;
    if (this.port.seated() !== null) { this.pending.cancel('destination'); this.port.stand(); return true; }
    if (!this.here || this.port.sitting() !== null) return false;
    this.perform(this.here);
    return true;
  }

  /** R1: o jogador mudou de destino (clique no chão, teclado) ou abriu o editor (R2). */
  cancelPending(reason: CancelReason): void { this.pending.cancel(reason); }

  private readonly port: InteractionPort;

  private perform(a: Action): void { this.port.request(a); }

  /** Efeito local de uma ação (virar para o objeto e avisar). O porto do multiplayer o reusa. */
  apply(a: Action): void {
    const p = this.world.get(this.playerId);
    this.world.face(this.playerId, faceToward(p.pos, a.target, p.dir));
    const name = this.scene.furniture.find((o) => o.id === a.furniture)?.def.name ?? '';
    this.say(`${name}: ${a.label}`);
  }

  say(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.add('on');
    this.toastTimer = 2.6;
  }

  update(dt: number): void {
    const p = this.world.get(this.playerId);
    if (this.paused && !this.tip.hidden) this.hover(undefined, undefined);
    // chegou ao objeto clicado (R2: com o editor aberto, cancela em vez de executar)
    // parado = não andando (P1.5b: sentado tem estado próprio, `sit`, e continua parado)
    const still = p.state !== 'walk';
    const due = this.pending.step({ pos: p.pos, idle: p.path.length === 0 && still, idleFor: still ? p.animTime : 0 }, this.paused);
    if (due) this.perform(due);
    // aviso de interação no ponto (sentado: levantar; pedido em voo: "sentando…")
    const seated = this.port.seated() !== null;
    const sitting = !seated && this.port.sitting() !== null;
    this.here = this.paused || seated || sitting ? null : actionAt(this.scene, p.pos);
    const label = this.paused ? null : seated ? STAND_LABEL : sitting ? 'Sentando…' : this.here?.label ?? null;
    this.prompt.hidden = label === null;
    if (label !== null) {
      const c = this.renderer.toClient(p.pos.x, p.pos.y, 70);
      this.prompt.replaceChildren(...(sitting ? [] : [Object.assign(document.createElement('kbd'), { textContent: 'E' })]), document.createTextNode(label));
      this.prompt.style.left = `${c.x}px`;
      this.prompt.style.top = `${c.y}px`;
    }
    // área atual
    const z = this.scene.zoneAt(p.pos.x, p.pos.y);
    if ((z?.id ?? null) !== this.zoneId) {
      this.zoneId = z?.id ?? null;
      if (z) {
        this.zone.replaceChildren(document.createTextNode(z.name), Object.assign(document.createElement('small'), { textContent: this.scene.def.name }));
        this.zone.classList.add('on');
        this.zoneTimer = 2.2;
      }
    }
    if (this.zoneTimer > 0 && (this.zoneTimer -= dt) <= 0) this.zone.classList.remove('on');
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) this.toast.classList.remove('on');
    this.updateMap();
  }

  get zoneName(): string | null {
    return this.zoneId ? this.scene.def.zones.find((z) => z.id === this.zoneId)!.name : null;
  }

  /** Mapa de áreas e objetos interativos (tecla I). */
  private updateMap(): void {
    const items: Array<{ text: string; cls: string; x: number; y: number; z: number }> = [];
    if (this.showMap && !this.paused) {
      for (const z of this.scene.def.zones) {
        const r = z.rects[0];
        items.push({ text: z.name, cls: 'zone', x: r[0] + r[2] / 2, y: r[1] + r[3] / 2, z: 0 });
      }
      for (const f of this.scene.furniture) {
        // só objetos com interação própria; assentos aparecem no hover (evita poluir o mapa)
        if (!this.scene.interactions.some((i) => i.furniture === f.id)) continue;
        items.push({ text: f.def.name, cls: 'obj', x: f.x + Math.max(f.w, 0) / 2, y: f.y + Math.max(f.h, 0) / 2, z: f.wall ? 60 : Math.min(f.def.height, 50) + 8 });
      }
    }
    while (this.tags.length < items.length) this.tags.push(el('vz-tag'));
    this.tags.forEach((t, i) => {
      const it = items[i];
      t.hidden = !it;
      if (!it) return;
      t.className = `vz-tag ${it.cls}`;
      t.textContent = it.text;
      const c = this.renderer.toClient(it.x, it.y, it.z);
      t.style.left = `${c.x}px`;
      t.style.top = `${c.y}px`;
    });
  }

  /** Para validação automatizada. */
  get state() {
    return { here: this.here?.label ?? null, seated: this.port.seated(), sitting: this.port.sitting(), zone: this.zoneName, hover: this.hoverId, pending: this.pending.current?.label ?? null, cancels: { ...this.pending.cancels } };
  }
}
