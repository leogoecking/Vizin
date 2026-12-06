// Carga com bots contra o runtime real local (wrangler dev / workerd) ou contra o staging.
//
//   npm run net:load                                  # 10 bots × 15 min, local
//   VZ_BOTS=30 VZ_MINUTES=15 npm run net:load         # 30 bots
//   VZ_LAT=150 VZ_JITTER=50 npm run net:load          # latência injetada (ms, cada sentido)
//   VZ_URL=wss://colai.vizin.workers.dev/ws/room VZ_ORIGIN=https://colai.vizin.workers.dev \
//     STAGING_ADMISSION_SECRET=... npm run net:load   # staging (segredo só no ambiente)
//   Com 30 bots, a sala precisa de ROOM_CAPACITY=30 (local: automático; staging: --var ROOM_CAPACITY:30 no deploy).
//
// Saída: docs/evidence/p1.0/load-<rótulo>.json e .md (sem tokens nem segredo).
import { test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mint } from './mint-token.mjs';
import { runFleet } from './bots';
import { startDevServer, type DevServer } from './devserver';

const env = process.env;
const BOTS = Number(env.VZ_BOTS ?? 10);
const MINUTES = Number(env.VZ_MINUTES ?? 15);
const LAT = Number(env.VZ_LAT ?? 0);
const JITTER = Number(env.VZ_JITTER ?? 0);
const SHARE = Number(env.VZ_MOVE_SHARE ?? 0.5);
const SEED = Number(env.VZ_SEED ?? 1);
const PATTERN = env.VZ_PATTERN === 'spam' ? 'spam' as const : 'normal' as const;
const SPAM_GAP = Number(env.VZ_SPAM_GAP ?? 120);
const UNTHROTTLED = env.VZ_UNTHROTTLED === '1';
const OUT = 'docs/evidence/p1.0';

test(`carga: ${BOTS} bots × ${MINUTES} min`, async () => {
  let srv: DevServer | null = null;
  let url = env.VZ_URL;
  let origin = env.VZ_ORIGIN ?? 'http://localhost:5173';
  let secret = env.STAGING_ADMISSION_SECRET ?? '';
  const where = url ? 'staging' : 'local';
  if (!url) {
    srv = await startDevServer(8899, { capacity: Math.min(30, Math.max(25, BOTS)) });
    url = `ws://127.0.0.1:8899/ws/room`;
    origin = srv.origin;
    secret = srv.secret;
  }
  if (secret.length < 32) throw new Error('STAGING_ADMISSION_SECRET ausente (≥ 32 caracteres)');
  const statsUrl = srv ? `${srv.url}/api/room/stats` : null;
  const before = statsUrl ? await (await fetch(statsUrl)).json() : null;
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  let res: Awaited<ReturnType<typeof runFleet>>;
  let after: { ep: string; counters: { in: number; out: number; bytesOut: number }; maxAttachment: number; sockets: number } | null = null;
  try {
    res = await runFleet({
      url, origin, bots: BOTS, seconds: MINUTES * 60, moveShare: SHARE, latency: LAT, jitter: JITTER, seed: SEED,
      pattern: PATTERN, spamGapMs: SPAM_GAP, unthrottled: UNTHROTTLED,
      token: async (id) => mint(secret, id, Math.floor(Date.now() / 1000) + 86_400),
      log: (l) => console.log(l),
    });
    if (statsUrl) {
      const res2 = await fetch(statsUrl);
      const text = await res2.text();
      try { after = JSON.parse(text); } catch { throw new Error(`/api/room/stats ${res2.status}; log do wrangler:\n${srv?.log.filter((l) => /error|Error|exception|Uncaught/.test(l)).slice(-15).join('\n')}`); }
    }
  } finally {
    await srv?.stop(); // sempre: um servidor órfão contaminaria a próxima rodada
  }

  // Estimativas de cota do plano gratuito a partir do que o servidor recebeu (ver orçamento §1):
  // cada mensagem WebSocket recebida conta 1/20 de pedido ao DO; cada conexão, 1 pedido.
  const wallS = (performance.now() - t0) / 1000;
  const serverIn = after ? after.counters.in : res.clientOut.msgs;
  const doRequests = res.opens + serverIn / 20;
  const label = `${where}-${BOTS}bots-${MINUTES}min${LAT ? `-lat${LAT}j${JITTER}` : ''}${PATTERN === 'spam' ? `-spam${SPAM_GAP}` : ''}${UNTHROTTLED ? '-semcontrole' : ''}`;
  const report = {
    kind: where === 'local' ? 'LOCAL (wrangler dev/workerd; sem hibernação; CPU não medida)' : 'STAGING (Cloudflare)',
    startedAt, wallSeconds: Math.round(wallS), reconnects: res.opens - BOTS, clean: res.opens === BOTS, ...res,
    server: after ? {
      ep: after.ep, msgsIn: after.counters.in, msgsOut: after.counters.out, bytesOut: after.counters.bytesOut,
      maxAttachmentBytes: after.maxAttachment, sockets: after.sockets,
      epochChanged: before ? before.ep !== after.ep : null,
    } : null,
    quotaEstimate: {
      doRequests: Math.round(doRequests),
      doRequestsPerHourAtThisLoad: Math.round((doRequests / wallS) * 3600),
      doRequestsShareOfDaily100k_perHour: +(((doRequests / wallS) * 3600) / 100_000 * 100).toFixed(2),
      // duração cobrada pela premissa CONSERVADORA do modelo (orçamento §2.2): 10 ms por mensagem
      // + 0,05 ms por destinatário + 50 ms por conexão, a 128 MB (0,125 GB-s por segundo). Não medido.
      doGbSecondsModel: +((serverIn * (0.010 + 0.00005 * (BOTS - 1)) + res.opens * 0.05) * 0.125).toFixed(2),
      doGbSecondsModelShareOfDaily13k_perHour: +((((serverIn * (0.010 + 0.00005 * (BOTS - 1)) + res.opens * 0.05) * 0.125) / wallS * 3600) / 13_000 * 100).toFixed(2),
    },
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/load-${label}.json`, JSON.stringify(report, null, 2) + '\n');
  const f = res.fluidity;
  const md = `# Carga ${label}

- Tipo: **${report.kind}**
- Início: ${startedAt} · duração: ${report.wallSeconds} s · bots: ${BOTS} · fração andando: ${SHARE} · latência injetada: ${LAT} ± ${JITTER} ms
- Reconexões (conexões além de 1 por bot): ${res.opens - BOTS}${res.opens > BOTS ? ' — **rodada com quedas (reinício do servidor ou expulsões; ver fechamentos); não usar como medição limpa**' : ' (rodada limpa)'}
- Conexões abertas: ${res.opens} · welcomes: ${res.welcomes} · estados no fim: ${[...new Set(res.statuses)].join(', ')} · pares vistos no fim: ${res.peersSeenAtEnd.min}–${res.peersSeenAtEnd.max} (esperado ${BOTS - 1})
- Mensagens cliente→servidor: ${res.clientOut.msgs} (${res.clientOut.bytes} B) · servidor→clientes: ${res.clientIn.msgs} (${res.clientIn.bytes} B) · inválidas: ${res.clientIn.invalid}
- Por bot por minuto: ${res.perBotPerMin.out.toFixed(1)} enviadas, ${res.perBotPerMin.in.toFixed(1)} recebidas
- Entrada: ${PATTERN === 'spam' ? `rápida (ação a cada ~${SPAM_GAP} ms)` : 'normal'}${UNTHROTTLED ? ' · **sem controle de frequência (reprodução do achado)**' : ''} · fechamentos: ${res.closes.join(', ') || 'nenhum'} · rate_limited: ${res.rateLimited} · intenções adiadas/consolidadas: ${res.moveDeferred}/${res.moveCoalesced} · idade máx. da fila: ${Math.round(res.moveMaxQueueAge)} ms · latência efetiva input→tela p50/p95/p99/máx: ${res.moveLatency.p50}/${res.moveLatency.p95}/${res.moveLatency.p99}/${res.moveLatency.max} ms (imediatas ${(res.moveLatency.immediateShare * 100).toFixed(1)}%)
- Cortes: ${res.cuts} · recusas: ${res.rejects} · resyncs: ${res.resyncs} · lacunas de sequência: ${res.gaps}
- Latência origem→observador (movimento): p50 ${res.relayMs.p50?.toFixed(1)} ms · p95 ${res.relayMs.p95?.toFixed(1)} ms · p99 ${res.relayMs.p99?.toFixed(1)} ms · máx ${res.relayMs.max?.toFixed(1)} ms (n = ${res.relayMs.n})
- Eco do próprio movimento: p50 ${res.selfEchoMs.p50?.toFixed(1)} ms · p95 ${res.selfEchoMs.p95?.toFixed(1)} ms
${report.server ? `- Servidor (contadores do RoomCore): ${report.server.msgsIn} recebidas, ${report.server.msgsOut} enviadas (${report.server.bytesOut} B) · maior anexo ${report.server.maxAttachmentBytes} B · época trocou durante a rodada: ${report.server.epochChanged}` : ''}
${f ? `- Fluidez do par bot-01→bot-02: δ* ${f.delta} ms (dp ${f.deltaStd.toFixed(1)}) · erro p95 ${f.errP95.toFixed(3)} · máx ${f.errMax.toFixed(3)} tile · paradas falsas ${f.falseStops} · saltos/min ${f.jumpsPerMin.toFixed(2)}` : ''}
- Estimativa de cota (plano gratuito): ${report.quotaEstimate.doRequests} pedidos ao DO nesta rodada → ${report.quotaEstimate.doRequestsPerHourAtThisLoad}/h (${report.quotaEstimate.doRequestsShareOfDaily100k_perHour}% do diário por hora); duração pela premissa conservadora do modelo: ${report.quotaEstimate.doGbSecondsModel} GB-s (${report.quotaEstimate.doGbSecondsModelShareOfDaily13k_perHour}% do diário por hora)
`;
  writeFileSync(`${OUT}/load-${label}.md`, md);
  console.log(md);
}, (MINUTES * 60 + 180) * 1000);
