// Cenários de entrada humana rápida contra RoomCore + NetSession reais (hardening P1.0 pós-staging).
// Reproduz o achado do staging (desconexão por movimentação repetitiva) e mede o controle de
// frequência do cliente. Resultado LOCAL (simulação determinística).
import { evaluate, keyCode, KEY_NONE } from '../../src/core/motion';
import { motionFromWire } from '../../src/net/protocol';
import { scene } from '../../server/src/room/factory';
import { latencySummary, Sim, SimClient, type LinkSpec } from './sim';

export const WASD = [keyCode(0, -1), keyCode(-1, 0), keyCode(0, 1), keyCode(1, 0)];
const DIAG = [keyCode(1, 1), keyCode(-1, -1), keyCode(1, -1), keyCode(-1, 1)];

export type InputKind = 'wasd' | 'clicks' | 'mixed' | 'taps';

export interface InputRun {
  kind: InputKind; gapMs: number; base: number; jitter: number; seconds: number;
  closes: Array<{ code: number; reason: string }>;
  out: number; movePerSec: number; serverMaxMovePerSec: number;
  rateLimited: number; rejects: number; cuts: number; invalidRejects: number;
  immediate: number; deferred: number; coalesced: number;
  /** Idade máxima da fila ao sair (desde a primeira intenção que esperou, mesmo já substituída). */
  maxQueueAgeMs: number;
  /** Latência efetiva input mais recente → aplicado na predição (= resposta visual), em faixas de 50 ms. */
  latency: ReturnType<typeof latencySummary>;
  latencyHist: number[];
  /** Pior latência de um "parar" (soltar → predição parada). */
  stopMaxLatencyMs: number;
  /** Inputs substituídos por um mais recente antes de sair (nunca aparecem na tela). */
  supersededShare: number;
  /** Depois de soltar tudo: posição local × autoritativa × vista pelo observador (tiles). */
  finalDesync: number; observerDesync: number;
  /** Servidor ainda andando 1 s depois do último "parar"? (movimento residual) */
  residualMoving: boolean;
  /** Paradas pedidas pelo jogador que não terminaram paradas no servidor. */
  lostStops: number;
  observerCloses: Array<{ code: number; reason: string }>;
  log?: string[];
  /** Do último soltar até parar (ms): servidor (inclui latência de subida) e predição local. */
  finalServerStopMs: number; finalLocalStopMs: number;
}

/**
 * `gapMs`: intervalo médio entre ações (±40%). `wasd`: troca de tecla (com soltar); `taps`: toque
 * curto (aperta e solta em 40–90 ms); `clicks`: destinos diferentes; `mixed`: tudo junto.
 */
export function inputRun(o: { kind: InputKind; gapMs: number; link: LinkSpec; seconds: number; seed: number; reconnectAt?: number; unthrottled?: boolean }): InputRun {
  const sim = new Sim(o.seed);
  const a = new SimClient(sim, 'alice', o.link, o.seed * 7 + 1, 0, o.unthrottled);
  const b = new SimClient(sim, 'bruno', o.link, o.seed * 7 + 2, 9_999);
  let x = o.seed * 2654435761 % 2147483647 || 1;
  const r = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const log: string[] = [];
  a.session.onEvent = (e) => { if (e.kind !== 'join' && e.kind !== 'leave') log.push(`${Math.round(sim.t)} ${JSON.stringify(e)}`); };
  sim.at(0, () => a.connect());
  sim.at(30, () => b.connect());
  const start = 4000, end = start + o.seconds * 1000;
  let next = start, tapOff = -1;
  // paradas: cada vez que o jogador solta tudo e fica solto ≥ 1,2 s, o servidor deve estar parado
  const stopChecks: number[] = [];
  let lastStopAt = -1;
  const arrivals: number[] = [];
  const room = sim.room;
  const origMsg = room.message.bind(room);
  room.message = (c, text) => { if (c.att.id === 'alice' && text.includes('"move.')) arrivals.push(sim.t); origMsg(c, text); };
  const stop = (t: number) => { a.session.key(KEY_NONE); lastStopAt = t; };
  for (let t = 0; t <= end + 3000; t += 1000 / 60) sim.at(t, () => {
    if (tapOff >= 0 && sim.t >= tapOff) { stop(sim.t); tapOff = -1; }
    if (sim.t >= next && sim.t < end - 400) {
      next = sim.t + o.gapMs * (0.6 + r() * 0.8);
      const k = o.kind === 'mixed' ? (['wasd', 'clicks', 'taps'] as const)[Math.floor(r() * 3)] : o.kind;
      if (k === 'clicks') a.session.click({ x: 2 + Math.floor(r() * (scene.map.width - 4)), y: 2 + Math.floor(r() * (scene.map.height - 4)) });
      else if (k === 'taps') { a.session.key((r() < 0.7 ? WASD : DIAG)[Math.floor(r() * 4)]); tapOff = sim.t + 40 + r() * 50; }
      else if (r() < 0.25) stop(sim.t);
      else a.session.key((r() < 0.8 ? WASD : DIAG)[Math.floor(r() * 4)]);
      if (lastStopAt >= 0 && sim.t - lastStopAt >= 1200) stopChecks.push(lastStopAt);
      if (k !== 'taps' && !(k === 'wasd' && lastStopAt === sim.t)) lastStopAt = -1;
    }
    if (o.reconnectAt !== undefined && Math.abs(sim.t - (start + o.reconnectAt)) < 8) a.disconnect();
    if (o.reconnectAt !== undefined && Math.abs(sim.t - (start + o.reconnectAt + 1500)) < 8) a.connect();
    // fim: segura uma tecla 400 ms (no meio da rajada) e solta — mede o "parar" do teclado
    if (sim.t >= end - 400 && sim.t < end - 400 + 17) a.session.key(WASD[0]);
    if (sim.t >= end && sim.t < end + 17) stop(sim.t);
    a.frame(); b.frame();
  });
  // heartbeat (auto-resposta ping/pong do transporte, fora do RoomCore): a cada 30 s
  for (let t = 0; t <= end + 3000; t += 30_000) sim.at(t, () => { for (const c of room.conns) if (!c.closed) c.ping = sim.t; });
  // conferência de paradas: amostra o anexo do servidor 1,2 s depois de cada parada mantida
  let lostStops = 0;
  const alice = () => room.conns.find((c) => !c.closed && c.att.id === 'alice' && c.att.hello);
  const checks = new Set<number>();
  for (let t = start; t <= end; t += 50) sim.at(t, () => {
    if (lastStopAt >= 0 && sim.t - lastStopAt >= 1200 && !checks.has(lastStopAt)) {
      checks.add(lastStopAt);
      const att = alice()?.att;
      if (att?.m && evaluate(scene.map, motionFromWire(att.m), sim.t).moving && a.session.self?.predictor.m.kind !== 'path') lostStops++;
    }
  });
  // parada final: instante em que o servidor e a predição local param depois de soltar tudo
  let serverStop = -1, localStop = -1;
  for (let t = end; t <= end + 3000; t += 5) sim.at(t, () => {
    const at = alice()?.att;
    if (serverStop < 0 && at?.m && !evaluate(scene.map, motionFromWire(at.m), sim.t).moving) serverStop = sim.t - end;
    if (serverStop >= 0 && at?.m && evaluate(scene.map, motionFromWire(at.m), sim.t).moving) serverStop = -1; // voltou a andar
    const ev = a.session.self?.predictor.eval(sim.t);
    if (localStop < 0 && ev && !ev.moving) localStop = sim.t - end;
  });
  sim.run(end + 1000);
  const att1 = alice()?.att;
  const residualMoving = !!(att1?.m && evaluate(scene.map, motionFromWire(att1.m), sim.t).moving);
  sim.run(end + 3000);
  const att = alice()?.att;
  const auth = att?.m ? evaluate(scene.map, motionFromWire(att.m), sim.t).p : null;
  const local = a.session.self?.predictor.eval(sim.t).p ?? null;
  const seen = b.session.peers.get('alice')?.remote.pos(b.session.renderT()) ?? null;
  const d = (p: { x: number; y: number } | null, q: { x: number; y: number } | null) => (p && q ? Math.hypot(p.x - q.x, p.y - q.y) : Infinity);
  // maior número de movimentos que chegaram ao servidor em qualquer janela de 1 s
  let maxWin = 0;
  for (let i = 0, j = 0; i < arrivals.length; i++) { while (arrivals[i] - arrivals[j] >= 1000) j++; maxWin = Math.max(maxWin, i - j + 1); }
  const st = a.session.stats;
  void stopChecks;
  return {
    kind: o.kind, gapMs: o.gapMs, base: o.link.base, jitter: o.link.jitter, seconds: o.seconds,
    closes: a.closes.filter((c) => c.code !== 1000), out: st.out, movePerSec: +(arrivals.length / o.seconds).toFixed(2), serverMaxMovePerSec: maxWin,
    rateLimited: st.rateLimited, rejects: st.rejects, cuts: st.cuts, invalidRejects: st.rejects - st.cuts,
    immediate: st.moveImmediate, deferred: st.moveDeferred, coalesced: st.moveCoalesced,
    maxQueueAgeMs: Math.round(st.moveMaxQueueAge), latency: latencySummary([st.moveLatencyHist], st.moveImmediate), latencyHist: [...st.moveLatencyHist],
    stopMaxLatencyMs: Math.round(st.stopMaxLatency),
    supersededShare: +(1 - st.moveLatencyHist.reduce((x, y) => x + y, 0) / Math.max(1, st.moveImmediate + st.moveDeferred + st.moveCoalesced)).toFixed(3),
    finalDesync: +d(local, auth).toFixed(4), observerDesync: +d(seen, auth).toFixed(4), residualMoving, lostStops,
    observerCloses: b.closes, finalServerStopMs: Math.round(serverStop), finalLocalStopMs: Math.round(localStop),
    log: log.slice(0, 40),
  };
}
