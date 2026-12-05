// Modelo de consumo das franquias gratuitas da Cloudflare (P0.5).
// Reproduz as tabelas de docs/infrastructure-budget.md:  npm run budget
// Arquivo único e sem dependências: roda direto no Node 26 (remoção de tipos nativa).
//
// Os números de franquia vêm da documentação oficial consultada em 2026-12-05
// (ver docs/infrastructure-budget.md, seção "Fontes"). As premissas de uso são
// ESTIMATIVAS a validar na prova de conceito multiplayer (P1.0), não medições.

/** Franquias diárias do plano Workers Free (zeram às 00:00 UTC). */
export const FREE = {
  workerRequests: 100_000,
  doRequests: 100_000,
  doGbSeconds: 13_000,
  doRowsWritten: 100_000,
  doRowsRead: 5_000_000,
  d1RowsWritten: 100_000,
  d1RowsRead: 5_000_000,
} as const;

/** 128 MB cobrados por objeto ativo: 1 s = 0,125 GB-s. */
const GBS_PER_SECOND = 0.125;
/** Mensagens WebSocket recebidas contam 1 requisição a cada 20. */
const WS_RATIO = 20;

export interface Profile {
  id: string;
  name: string;
  /** Mensagens enviadas ao servidor por usuário por minuto (movimento, chat, emotes, interações). */
  msgsPerMin: number;
  /** Mensagens de chat por usuário por minuto (subconjunto de msgsPerMin). */
  chatPerMin: number;
}

export const PROFILES: Profile[] = [
  { id: 'calmo', name: 'Calmo', msgsPerMin: 3, chatPerMin: 0.5 },
  { id: 'tipico', name: 'Típico', msgsPerMin: 10, chatPerMin: 1.5 },
  { id: 'intenso', name: 'Intenso', msgsPerMin: 40, chatPerMin: 3 },
];

export const ASSUMPTIONS = {
  roomCapacity: 30,
  /** Sessão média, em minutos. */
  sessionMin: 40,
  /** Reconexões extras por usuário-hora (rede móvel, deploy, troca de aba). */
  reconnectsPerUserHour: 2,
  /** Chamadas HTTP à API por sessão (sessão, perfil, amigos, configuração). */
  apiCallsPerSession: 6,
  /** Requisições do fluxo de login OAuth por login. */
  authRequestsPerLogin: 4,
  /** Fração das sessões que exigem novo login (sessão expirada). */
  loginShare: 0.25,
  /** Tempo cobrado por mensagem recebida: processamento + validação (s). Conservador. */
  secondsPerMsg: 0.010,
  /** Custo extra por destinatário no repasse (s). */
  secondsPerRecipient: 0.00005,
  /** Tempo cobrado por conexão (aceite, snapshot, presença), em s. */
  secondsPerConnection: 0.05,
  /**
   * Linhas gravadas no SQLite do DO por conexão. O chat recente fica no anexo do WebSocket
   * (sobrevive à hibernação) e só vira linha quando a conexão fecha: 1 gravação + 1 exclusão
   * ao fim da retenção, + 1 de margem (contadores de uso da sala).
   */
  doRowsPerConnection: 3,
  /** Comparação: chat gravado em blocos por alarme, no máximo um bloco a cada N segundos por sala. */
  chatFlushSeconds: 5,
  /** D1 por sessão: leituras (sessão, perfil, amigos, bloqueios) e escritas (último acesso, contadores). */
  d1ReadsPerSession: 60,
  /** último acesso, contador de uso, presença (entrada e saída), registro de acesso (gravação + exclusão ao fim da retenção). */
  d1WritesPerSession: 6,
  d1WritesPerLogin: 2,
} as const;

export interface Scenario { users: number; hours: number; profile: Profile }

export interface Usage {
  rooms: number;
  connections: number;
  incomingMsgs: number;
  workerRequests: number;
  doRequests: number;
  doGbSeconds: number;
  doRowsWritten: number;
  d1RowsRead: number;
  d1RowsWritten: number;
}

export function estimate({ users, hours, profile }: Scenario, a = ASSUMPTIONS): Usage {
  const rooms = Math.ceil(users / a.roomCapacity);
  const perRoom = users / rooms;
  const userHours = users * hours;
  const sessions = (userHours * 60) / a.sessionMin;
  const connections = sessions + userHours * a.reconnectsPerUserHour;
  const logins = sessions * a.loginShare;
  const incomingMsgs = userHours * 60 * profile.msgsPerMin;

  const workerRequests = connections + sessions * a.apiCallsPerSession + logins * a.authRequestsPerLogin;
  const doRequests = connections + incomingMsgs / WS_RATIO;
  const activeSeconds = incomingMsgs * (a.secondsPerMsg + a.secondsPerRecipient * (perRoom - 1)) + connections * a.secondsPerConnection;
  const doGbSeconds = activeSeconds * GBS_PER_SECOND;

  const doRowsWritten = connections * a.doRowsPerConnection;

  const d1RowsRead = sessions * a.d1ReadsPerSession;
  const d1RowsWritten = sessions * a.d1WritesPerSession + logins * a.d1WritesPerLogin;
  return { rooms, connections, incomingMsgs, workerRequests, doRequests, doGbSeconds, doRowsWritten, d1RowsRead, d1RowsWritten };
}

/** Fração de cada franquia usada; o maior valor é o gargalo. */
export function shares(u: Usage): Record<string, number> {
  return {
    'Workers req.': u.workerRequests / FREE.workerRequests,
    'DO req.': u.doRequests / FREE.doRequests,
    'DO GB-s': u.doGbSeconds / FREE.doGbSeconds,
    'DO linhas grav.': u.doRowsWritten / FREE.doRowsWritten,
    'D1 linhas lidas': u.d1RowsRead / FREE.d1RowsRead,
    'D1 linhas grav.': u.d1RowsWritten / FREE.d1RowsWritten,
  };
}

/** Alternativa descartada: chat gravado em blocos por alarme (bloco + setAlarm + exclusão = 3 linhas). */
export function chunkedChatRows({ users, hours, profile }: Scenario, a = ASSUMPTIONS): number {
  const rooms = Math.ceil(users / a.roomCapacity);
  const chatMsgsPerRoomHour = (users / rooms) * 60 * profile.chatPerMin;
  return rooms * hours * Math.min(chatMsgsPerRoomHour, 3600 / a.chatFlushSeconds) * 3;
}

/** GB-s/dia de uma sala que nunca hiberna (timer, I/O pendente ou bug), por horas acordada. */
export const alwaysOnGbSeconds = (rooms: number, hours: number) => rooms * hours * 3600 * GBS_PER_SECOND;

/** Maior concorrência sustentável por `hours` horas sem passar de `cap` de nenhuma franquia. */
export function maxUsers(profile: Profile, hours: number, cap = 1): number {
  let lo = 0, hi = 5000;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const s = shares(estimate({ users: mid, hours, profile }));
    if (Math.max(...Object.values(s)) <= cap) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0).replace(".", ",")}%`;
const n = (x: number) => Math.round(x).toLocaleString('pt-BR');

export function report(): string {
  const out: string[] = [];
  const users = [10, 20, 30, 50, 100];
  const hoursList = [2, 6, 12];
  for (const profile of PROFILES) {
    out.push(`\n#### Perfil ${profile.name}: ${profile.msgsPerMin} msg/min por usuário (${profile.chatPerMin} de chat)\n`);
    out.push('| Simultâneos | Horas/dia | Salas | Msgs recebidas | Workers req. | DO req. | DO GB-s | DO linhas grav. | D1 lidas | D1 grav. | Gargalo |');
    out.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
    for (const u of users) for (const h of hoursList) {
      const e = estimate({ users: u, hours: h, profile });
      const s = shares(e);
      const [k, v] = Object.entries(s).sort((x, y) => y[1] - x[1])[0];
      const flag = v > 1 ? ' ❌' : v > 0.8 ? ' ⚠️' : '';
      out.push(`| ${u} | ${h} | ${e.rooms} | ${n(e.incomingMsgs)} | ${pct(s['Workers req.'])} | ${pct(s['DO req.'])} | ${pct(s['DO GB-s'])} | ${pct(s['DO linhas grav.'])} | ${pct(s['D1 linhas lidas'])} | ${pct(s['D1 linhas grav.'])} | ${k} ${pct(v)}${flag} |`);
    }
  }
  out.push('\n#### Concorrência máxima sustentável (100% de alguma franquia) e com folga de 50%\n');
  out.push('| Perfil | 2 h/dia | 6 h/dia | 12 h/dia | 24 h/dia | 6 h/dia a 50% |');
  out.push('|---|---:|---:|---:|---:|---:|');
  for (const p of PROFILES) out.push(`| ${p.name} | ${maxUsers(p, 2)} | ${maxUsers(p, 6)} | ${maxUsers(p, 12)} | ${maxUsers(p, 24)} | ${maxUsers(p, 6, 0.5)} |`);
  out.push('\n#### Salas que nunca hibernam (pior caso de duração)\n');
  out.push('| Salas acordadas | 6 h/dia | 12 h/dia | 24 h/dia |');
  out.push('|---:|---:|---:|---:|');
  for (const r of [1, 2, 3]) out.push(`| ${r} | ${n(alwaysOnGbSeconds(r, 6))} GB-s (${pct(alwaysOnGbSeconds(r, 6) / FREE.doGbSeconds)}) | ${n(alwaysOnGbSeconds(r, 12))} GB-s (${pct(alwaysOnGbSeconds(r, 12) / FREE.doGbSeconds)}) | ${n(alwaysOnGbSeconds(r, 24))} GB-s (${pct(alwaysOnGbSeconds(r, 24) / FREE.doGbSeconds)}) |`);
  out.push('\n#### Alternativa descartada: chat gravado em blocos a cada 5 s (perfil Típico)\n');
  out.push('| Simultâneos, 12 h/dia | Linhas gravadas no DO | % da franquia |');
  out.push('|---:|---:|---:|');
  for (const u of users) {
    const r = chunkedChatRows({ users: u, hours: 12, profile: PROFILES[1] });
    out.push(`| ${u} | ${n(r)} | ${pct(r / FREE.doRowsWritten)} |`);
  }
  // heartbeat como mensagem de aplicação, em vez de auto-resposta
  const hbPerMin = 2;
  out.push(`\n#### Heartbeat como mensagem de aplicação (${hbPerMin}/min por usuário) em vez de auto-resposta\n`);
  out.push('| Simultâneos, 12 h/dia | Msgs extras/dia | DO req. extras | % da franquia |');
  out.push('|---:|---:|---:|---:|');
  for (const u of users) {
    const msgs = u * 12 * 60 * hbPerMin;
    out.push(`| ${u} | ${n(msgs)} | ${n(msgs / WS_RATIO)} | ${pct(msgs / WS_RATIO / FREE.doRequests)} |`);
  }
  return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(report());
