// Modelo de consumo das franquias gratuitas da Cloudflare (P0.5).
// Reproduz as tabelas de docs/infrastructure-budget.md:  npm run budget
// Arquivo único e sem dependências: roda direto no Node 26 (remoção de tipos nativa).
//
// Os números de franquia vêm da documentação oficial consultada em 2026-12-05 e revisada em 2026-12-06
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
  // MEDIDO na P1.0 (LOCAL, bots de carga em wrangler dev, 10 e 30 bots × 15 min): 30,6–31,4
  // mensagens por bot por minuto andando ~50% do tempo (âncora de teclado a cada 1 s + trocas,
  // cliques e sincronização de relógio). Ainda sem chat (fora do escopo da P1.0).
  { id: 'medido-p10', name: 'Medido P1.0 (bots, ~50% andando, sem chat)', msgsPerMin: 31, chatPerMin: 0 },
];

export const ASSUMPTIONS = {
  roomCapacity: 30,
  /** Sessão média, em minutos. */
  sessionMin: 40,
  /** Reconexões extras por usuário-hora (rede móvel, troca de aba, suspensão do notebook). */
  reconnectsPerUserHour: 2,
  /** Deploys por dia. Cada um derruba todas as conexões abertas naquele instante (sem hook). */
  deploysPerDay: 2,
  /** Tentativas de conexão que falham antes da admissão, por conexão bem-sucedida (backoff). Só custam Worker. */
  failedAttemptsPerConnection: 0.5,
  /** Chamadas HTTP à API por sessão (sessão, perfil, amigos, configuração). */
  apiCallsPerSession: 6,
  /** Requisições do fluxo de login OAuth por login. */
  authRequestsPerLogin: 4,
  /** Fração das sessões que exigem novo login (sessão expirada). */
  loginShare: 0.25,
  /** Sincronização de relógio: pedidos `time` no início de cada conexão e periódicos (ADR-0005). */
  clockSyncMsgsPerConnection: 3,
  clockSyncMsgsPerUserHour: 12,
  /** Pedidos de resync (buraco de sequência, inconsistência) por usuário-hora. */
  resyncPerUserHour: 0.2,
  /** Moderação, por usuário-hora: bloqueios, denúncias e ações de moderador. */
  blocksPerUserHour: 0.02,
  reportsPerUserHour: 0.01,
  modActionsPerUserHour: 0.005,
  /** Tempo cobrado por mensagem recebida: processamento + validação (s). Conservador. */
  secondsPerMsg: 0.010,
  /** Custo extra por destinatário no repasse (s). */
  secondsPerRecipient: 0.00005,
  /** Tempo cobrado por conexão (aceite, snapshot, presença), em s. */
  secondsPerConnection: 0.05,
  /** Construtor ao acordar (reconstrução pelos anexos) + snapshot da nova época para a sala (s). */
  secondsPerWake: 0.01,
  /** Hibernação após 10 s sem eventos: no máximo uma acordada a cada 10 s por sala. */
  idleSecondsBeforeHibernation: 10,
  /**
   * Linhas gravadas no SQLite do DO por conexão, antes de índices: o chat recente fica no anexo
   * do WebSocket e só vira linha quando a conexão fecha (1 gravação, com o marco de deduplicação
   * da ADR-0005) + 1 exclusão ao fim da retenção.
   */
  doRowsPerConnection: 2,
  /** Cada gravação toca em média a tabela + 1 índice (a exclusão também). */
  doIndexFactor: 2,
  /** Comparação: chat gravado em blocos por alarme, no máximo um bloco a cada N segundos por sala. */
  chatFlushSeconds: 5,
  /** D1 por sessão: leituras de perfil, amigos e bloqueios. */
  d1ReadsPerSession: 60,
  /** D1 por conexão (inclui reconexões): sessão, banimento e consumo do dia na admissão. */
  d1ReadsPerConnection: 5,
  /** D1 por conexão: usage_daily ao fechar (1) + presença na entrada e na saída (2). */
  d1WritesPerConnection: 3,
  /** D1 por sessão: último acesso (1) + registro de acesso (gravação + exclusão ao fim da retenção). */
  d1WritesPerSession: 3,
  d1WritesPerLogin: 2,
  /** Cada gravação no D1 toca em média a tabela + 1 índice. */
  d1IndexFactor: 2,
} as const;

/** Premissas com valores livres (para variar nos testes e em análises de sensibilidade). */
export type Assumptions = { readonly [K in keyof typeof ASSUMPTIONS]: number };

/** O que o modelo NÃO cobre (documentado em docs/infrastructure-budget.md §2.3). */
export const NOT_MODELED = [
  'Tráfego hostil acima dos limites (negação de carteira)',
  'Novas tentativas da plataforma ou do cliente após erros e respostas "overloaded"',
  'Uso do painel administrativo e acessos diretos ao D1',
  'Cron de reconciliação via GraphQL Analytics (opcional) e cron diário de expurgo',
  'Ensaios de carga e testes E2E (staging, preferencialmente em conta separada)',
  'Workers Logs e outros produtos fora das franquias listadas',
] as const;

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

export function estimate({ users, hours, profile }: Scenario, a: Assumptions = ASSUMPTIONS): Usage {
  const rooms = Math.ceil(users / a.roomCapacity);
  const perRoom = users / rooms;
  const userHours = users * hours;
  const sessions = (userHours * 60) / a.sessionMin;
  // reconexões: rede/aba + deploys (probabilidade de o deploy cair dentro das horas ativas)
  const connections = sessions + userHours * a.reconnectsPerUserHour + users * a.deploysPerDay * Math.min(1, hours / 24);
  const logins = sessions * a.loginShare;
  const blocks = userHours * a.blocksPerUserHour;
  const reports = userHours * a.reportsPerUserHour;
  const modActions = userHours * a.modActionsPerUserHour;
  const moderation = blocks + reports + modActions;

  const gameMsgs = userHours * 60 * profile.msgsPerMin;
  const controlMsgs = connections * a.clockSyncMsgsPerConnection + userHours * (a.clockSyncMsgsPerUserHour + a.resyncPerUserHour);
  const incomingMsgs = gameMsgs + controlMsgs;

  const workerRequests = connections * (1 + a.failedAttemptsPerConnection) + sessions * a.apiCallsPerSession
    + logins * a.authRequestsPerLogin + moderation; // cada operação de moderação é uma chamada à API
  // cada operação de moderação notifica a sala por RPC (1 requisição de DO)
  const doRequests = connections + incomingMsgs / WS_RATIO + moderation;
  const wakes = Math.min(incomingMsgs + connections, rooms * hours * (3600 / a.idleSecondsBeforeHibernation));
  const activeSeconds = incomingMsgs * (a.secondsPerMsg + a.secondsPerRecipient * (perRoom - 1))
    + connections * a.secondsPerConnection + wakes * a.secondsPerWake + moderation * a.secondsPerMsg;
  const doGbSeconds = activeSeconds * GBS_PER_SECOND;

  const doRowsWritten = connections * a.doRowsPerConnection * a.doIndexFactor;

  const d1RowsRead = sessions * a.d1ReadsPerSession + connections * a.d1ReadsPerConnection;
  // bloqueio: 1 linha; denúncia: 1 + auditoria; ação de moderador: ação + auditoria
  const d1Raw = sessions * a.d1WritesPerSession + connections * a.d1WritesPerConnection + logins * a.d1WritesPerLogin
    + blocks + reports * 2 + modActions * 2;
  const d1RowsWritten = d1Raw * a.d1IndexFactor;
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
export function chunkedChatRows({ users, hours, profile }: Scenario, a: Assumptions = ASSUMPTIONS): number {
  const rooms = Math.ceil(users / a.roomCapacity);
  const chatMsgsPerRoomHour = (users / rooms) * 60 * profile.chatPerMin;
  return rooms * hours * Math.min(chatMsgsPerRoomHour, 3600 / a.chatFlushSeconds) * 3;
}

/** GB-s/dia de uma sala NÃO elegível à hibernação (timer, I/O pendente, ws.accept(), conexão de saída), por horas nesse estado. */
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

/**
 * Troca de aparência (P1.1). Tetos por jogador, em mensagens/min: cliente oficial (fusão + balde do
 * cliente) e servidor (balde `look`, o máximo válido de um cliente adulterado). "Antes" = 1ª versão
 * do PR da P1.1; "agora" = revisão. tests/budget.test.ts confere que batem com o código.
 */
export const LOOK_LIMITS = {
  antes: { clientPerMin: 30, serverPerMin: 60 },
  agora: { clientPerMin: 0.2 * 60, serverPerMin: 0.25 * 60 },
} as const;

/** Cenários de uso de aparência sobre o perfil medido (movimento simultâneo, ~50% andando). */
export function lookScenarios(limits: { clientPerMin: number; serverPerMin: number }) {
  return [
    { name: 'Sem trocas (base: perfil medido P1.0)', perMin: 0 },
    { name: 'Normal: 5 gravações por sessão de 40 min', perMin: 5 / ASSUMPTIONS.sessionMin },
    { name: 'Editor em uso a sessão toda: 1 gravação/min', perMin: 1 },
    { name: 'Saturação do cliente oficial (todos gravando sem parar)', perMin: limits.clientPerMin },
    { name: 'Teto do servidor (todos com cliente adulterado)', perMin: limits.serverPerMin },
  ];
}

/** Uso com `perMin` trocas de aparência por jogador somadas ao perfil medido. */
export function withLook(users: number, hours: number, perMin: number): Usage {
  const base = PROFILES.find((p) => p.id === 'medido-p10')!;
  return estimate({ users, hours, profile: { ...base, msgsPerMin: base.msgsPerMin + perMin } });
}

/**
 * Linhas extras no SQLite do DO pelo uso único do ponto de retomada: no máximo 1 por reconexão que
 * acontece até 60 s depois de uma queda (a coluna não tem índice). Teto: toda reconexão modelada.
 */
export function resumeClearRows(users: number, hours: number, a: Assumptions = ASSUMPTIONS): number {
  return users * hours * a.reconnectsPerUserHour + users * a.deploysPerDay * Math.min(1, hours / 24);
}

function lookReport(out: string[]): void {
  const users = 25;
  out.push(`\n#### Troca de aparência (P1.1): ${users} simultâneos, perfil medido (movimento) + trocas\n`);
  out.push('| Cenário | Trocas/min por jogador (antes → agora) | Msgs/min por jogador | DO req. 12 h | DO req. 24 h | DO GB-s 24 h | Máx. simultâneos 24 h (100%) |');
  out.push('|---|---:|---:|---:|---:|---:|---:|');
  const before = lookScenarios(LOOK_LIMITS.antes);
  lookScenarios(LOOK_LIMITS.agora).forEach((sc, i) => {
    const s12 = shares(withLook(users, 12, sc.perMin));
    const s24 = shares(withLook(users, 24, sc.perMin));
    const b24 = shares(withLook(users, 24, before[i].perMin));
    let lo = 0, hi = 5000;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (Math.max(...Object.values(shares(withLook(mid, 24, sc.perMin)))) <= 1) lo = mid; else hi = mid - 1; }
    const fmt = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(3).replace('.', ','));
    const was = before[i].perMin !== sc.perMin ? `${fmt(before[i].perMin)} → ${fmt(sc.perMin)}` : fmt(sc.perMin);
    const was24 = before[i].perMin !== sc.perMin ? ` (antes ${pct(b24['DO req.'])})` : '';
    out.push(`| ${sc.name} | ${was} | ${fmt(31 + sc.perMin)} | ${pct(s12['DO req.'])} | ${pct(s24['DO req.'])}${was24} | ${pct(s24['DO GB-s'])} | ${lo} |`);
  });
  const one = (perMin: number) => (perMin * 60 * 24) / WS_RATIO / FREE.doRequests;
  out.push(`\nUm único cliente adulterado no teto válido de \`look\` por 24 h: ${pct(one(LOOK_LIMITS.agora.serverPerMin))} das requisições de DO do dia (antes ${pct(one(LOOK_LIMITS.antes.serverPerMin))}).`);
  const rows = resumeClearRows(users, 24);
  out.push(`Uso único do ponto de retomada, ${users} simultâneos por 24 h: até ${n(rows)} linhas gravadas a mais (${pct(rows / FREE.doRowsWritten)} da franquia), contra ${n(estimate({ users, hours: 24, profile: PROFILES[3] }).doRowsWritten)} já modeladas.`);
}

/**
 * Identidade (P1.2a, ADR-0010): custo real do código em server/src/auth (linhas por operação,
 * conferidas em tests/budget.test.ts contra os limites do código) e o custo da própria proteção.
 * Três naturezas de número, que o relatório separa:
 *  - GARANTIA GLOBAL: tetos conferidos na mesma transação do D1 (valem entre isolates e sob concorrência);
 *  - POR ISOLATE: limites em memória (best-effort; não seguram ataque distribuído);
 *  - ESTIMATIVA: uso legítimo modelado (premissas de sessão, salvamentos, contas novas).
 */
export const IDENTITY = {
  /** cadastro aceito: users 2 (linha + UNIQUE), sessions 2 (linha + índice user), looks 1, contadores 2, exclusão futura da janela 1 */
  signupWrites: 8,
  /** cadastro: subconsultas da transação (interruptor 1, contadores 2, existência do usuário 4) — a limpeza soma as janelas vivas */
  signupReadsBase: 7,
  /** cadastro recusado por cota: 0 gravações; a consulta que explica a recusa lê ≤ 3 linhas */
  signupRefusedReads: 3,
  /** consulta de sessão (GET /api/session no carregamento e a admissão de cada conexão): sessão + usuário + aparência */
  readsPerLookup: 3,
  /** renovação deslizante: no máximo 1 gravação por sessão por dia (colunas sem índice) */
  renewWritesPerDay: 1,
  /** aparência aplicada: looks 1 (PK sem índice extra) + contador global do dia 1 */
  lookWrites: 2,
  /** aparência: lê o contador global e a linha da conta */
  lookReads: 2,
  /** logout: 1 gravação + 1 requisição de DO (a sala fecha as conexões) */
  logoutWrites: 1,
  /** tetos globais do código (api.ts), atômicos no D1 */
  dailyCap: 200,
  netHourlyCap: 30,
  lookAccountDaily: 50,
  lookGlobalDaily: 10_000,
  /** limites por isolate (guard.ts) */
  lookupNetPerSec: 2,
  lookSessionBurst: 5,
  lookSessionPerSec: 1 / 60,
} as const;

export interface IdentityUsage { d1RowsRead: number; d1RowsWritten: number; doRequests: number; workerRequests: number }

/** Uso diário legítimo (ESTIMATIVA) com `users` simultâneos por `hours`, `newShare` de contas novas por sessão e `saves` salvamentos de aparência por sessão. */
export function identityUsage(users: number, hours: number, opt: { newShare?: number; saves?: number; logoutShare?: number } = {}, a: Assumptions = ASSUMPTIONS): IdentityUsage {
  const { newShare = 0.1, saves = 2, logoutShare = 0.01 } = opt;
  const sessions = (users * hours * 60) / a.sessionMin;
  const connections = sessions + users * hours * a.reconnectsPerUserHour + users * a.deploysPerDay * Math.min(1, hours / 24);
  const signups = Math.min(IDENTITY.dailyCap, sessions * newShare);
  const liveWindows = Math.min(signups, IDENTITY.dailyCap) / 12 + 3; // janelas de rede das últimas 2 h + 2 dias globais
  const lookSaves = Math.min(IDENTITY.lookGlobalDaily, sessions * saves);
  const d1RowsRead = sessions * IDENTITY.readsPerLookup + connections * IDENTITY.readsPerLookup + signups * (IDENTITY.signupReadsBase + liveWindows)
    + lookSaves * (IDENTITY.readsPerLookup + IDENTITY.lookReads);
  const accounts = sessions; // teto: cada sessão de uma conta distinta renova 1×/dia
  const d1RowsWritten = signups * IDENTITY.signupWrites + accounts * IDENTITY.renewWritesPerDay + lookSaves * IDENTITY.lookWrites
    + sessions * logoutShare * IDENTITY.logoutWrites;
  const workerRequests = sessions * (1 + saves) + connections + signups + sessions * logoutShare;
  return { d1RowsRead, d1RowsWritten, doRequests: sessions * logoutShare, workerRequests };
}

/** Teto absoluto (plataforma): cada consulta ao D1 exige 1 requisição de Worker, que tem franquia diária. */
export const lookupCeilingReads = () => FREE.workerRequests * IDENTITY.readsPerLookup;

function identityReport(out: string[]): void {
  out.push('\n#### Identidade (P1.2a): consumo do D1 e da proteção — custo real do código\n');
  out.push('Uso legítimo (ESTIMATIVA: 10% de contas novas por sessão, 2 salvamentos de aparência por sessão, 1% de logout).\n');
  out.push('| Simultâneos | Horas/dia | Sessões | D1 lidas | % | D1 grav. | % | Workers req. extras | % | DO req. extras |');
  out.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const [u, h] of [[25, 6], [25, 12], [25, 24], [50, 12], [100, 12]] as const) {
    const sessions = (u * h * 60) / ASSUMPTIONS.sessionMin;
    const i = identityUsage(u, h);
    out.push(`| ${u} | ${h} | ${n(sessions)} | ${n(i.d1RowsRead)} | ${pct(i.d1RowsRead / FREE.d1RowsRead)} | ${n(i.d1RowsWritten)} | ${pct(i.d1RowsWritten / FREE.d1RowsWritten)} | ${n(i.workerRequests)} | ${pct(i.workerRequests / FREE.workerRequests)} | ${n(i.doRequests)} |`);
  }
  const signupR = IDENTITY.dailyCap * (IDENTITY.signupReadsBase + IDENTITY.dailyCap / 12 + 3);
  const signupW = IDENTITY.dailyCap * IDENTITY.signupWrites;
  const lookW = IDENTITY.lookGlobalDaily * IDENTITY.lookWrites;
  const lookR = IDENTITY.lookGlobalDaily * (IDENTITY.readsPerLookup + IDENTITY.lookReads);
  const acctW = IDENTITY.lookAccountDaily * IDENTITY.lookWrites;
  const ceil = lookupCeilingReads();
  const isoR = IDENTITY.lookupNetPerSec * 86400;
  out.push('\n| Abuso | Natureza do limite | D1 lidas/dia (máx.) | D1 grav./dia (máx.) | Observação |');
  out.push('|---|---|---:|---:|---|');
  out.push(`| Cadastro em massa, qualquer número de IPs | **Garantia global** (D1, atômico): ${IDENTITY.dailyCap}/dia e ${IDENTITY.netHourlyCap}/h por rede | ${n(signupR)} (${pct(signupR / FREE.d1RowsRead)}) | ${n(signupW)} (${pct(signupW / FREE.d1RowsWritten)}) | Recusa por cota: 0 gravações e ${IDENTITY.signupRefusedReads} linhas lidas por tentativa que chega ao D1 |`);
  out.push(`| Aparência sem parar, qualquer número de contas | **Garantia global** (D1, atômico): ${n(IDENTITY.lookGlobalDaily)} salvamentos/dia; ${IDENTITY.lookAccountDaily} por conta | ${n(lookR)} (${pct(lookR / FREE.d1RowsRead)}) | ${n(lookW)} (${pct(lookW / FREE.d1RowsWritten)}) | Uma conta sozinha: ${n(acctW)} gravações (${pct(acctW / FREE.d1RowsWritten)}). Recusa por cota: 0 gravações |`);
  out.push(`| Cookies inventados, 1 rede, 24 h | **Por isolate** (memória): ${IDENTITY.lookupNetPerSec}/s por rede + cache negativo | ${n(isoR)} (${pct(isoR / FREE.d1RowsRead)}) por isolate | 0 | Best-effort: muitos IPs ou isolates somam |`);
  out.push(`| Cookies inventados, distribuído | **Teto da plataforma**: 1 requisição de Worker por consulta | ${n(ceil)} (${pct(ceil / FREE.d1RowsRead)}) | 0 | A franquia de requisições do Worker (100 mil/dia) esgota antes do D1 — vira negação de serviço do Worker, não do D1 (ADR-0009) |`);
  out.push('| Movimento, chat e presença | — | 0 | 0 | Nada do jogo em tempo real grava no D1 |');
  out.push(`\nPior caso somado das garantias globais (cadastro + aparência, ataque contínuo): ${n(signupW + lookW)} gravações/dia (${pct((signupW + lookW) / FREE.d1RowsWritten)} da franquia), além das renovações de sessões legítimas (≤ 1 por sessão por dia). Os limites em memória custam zero em D1 e DO; o Turnstile é gratuito e só é chamado com suspeita (1 subrequisição por tentativa desafiada).`);
}

/**
 * Chat público (P1.3a). Tetos por jogador, em mensagens/min, conferidos contra o código em
 * tests/budget.test.ts (src/net/chat-text.ts CHAT_LIMITS / CHAT_SLOW). O cliente oficial espelha os
 * baldes da sala, então o teto do cliente é o do servidor. Repasse (difusão) não é cobrado como
 * requisição: só a mensagem RECEBIDA conta (1 a cada 20); o repasse custa duração por destinatário.
 * Nada vai ao D1; o chat recente vive no anexo do WebSocket e entra na MESMA linha do marco ao
 * fechar a conexão (já modelada em doRowsPerConnection): 0 linhas extras no SQLite.
 */
export const CHAT = {
  /** 20/min sustentado (balde chatMin); a rajada 3 + folga 10 não muda a média diária. */
  serverPerMin: 20,
  /** Modo lento: 1 a cada 10 s por pessoa. */
  slowPerMin: 6,
  /** Modo lento liga com > 30 mensagens/min na sala. */
  slowTrigger: 30,
  /** Linhas extras por mensagem: D1 e SQLite do DO. */
  d1RowsPerMsg: 0,
  doRowsPerMsg: 0,
} as const;

/** Uso com movimento medido + aparência normal + `chatPerMin` mensagens de chat por jogador. */
export function withChat(users: number, hours: number, chatPerMin: number, lookPerMin = 5 / ASSUMPTIONS.sessionMin): Usage {
  const base = PROFILES.find((p) => p.id === 'medido-p10')!;
  return estimate({ users, hours, profile: { ...base, msgsPerMin: base.msgsPerMin + lookPerMin + chatPerMin, chatPerMin } });
}

export function chatScenarios(users: number) {
  // o modo lento segura a sala inteira em ~6/min por pessoa quando todos falam ao mesmo tempo
  const roomSlow = Math.min(CHAT.serverPerMin, Math.max(CHAT.slowTrigger / users, CHAT.slowPerMin));
  return [
    { name: 'Sem chat (movimento medido + aparência normal)', perMin: 0 },
    { name: 'Conversa típica', perMin: 1.5 },
    { name: 'Conversa intensa', perMin: 3 },
    { name: 'Todos falando sem parar, com modo lento', perMin: roomSlow },
    { name: 'Teto do servidor (todos no limite, sem modo lento)', perMin: CHAT.serverPerMin },
  ];
}

function chatReport(out: string[]): void {
  const users = 25;
  out.push(`\n#### Chat público (P1.3a): ${users} simultâneos, movimento medido + aparência normal + chat\n`);
  out.push('| Cenário | Chat/min por jogador | Msgs/min por jogador | DO req. 12 h | DO req. 24 h | DO GB-s 24 h | D1 grav. extras | DO linhas extras | Máx. simultâneos 24 h (100%) |');
  out.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const sc of chatScenarios(users)) {
    const s12 = shares(withChat(users, 12, sc.perMin));
    const s24 = shares(withChat(users, 24, sc.perMin));
    let lo = 0, hi = 5000;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (Math.max(...Object.values(shares(withChat(mid, 24, sc.perMin)))) <= 1) lo = mid; else hi = mid - 1; }
    const fmt = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace('.', ','));
    out.push(`| ${sc.name} | ${fmt(sc.perMin)} | ${fmt(31 + 5 / ASSUMPTIONS.sessionMin + sc.perMin)} | ${pct(s12['DO req.'])} | ${pct(s24['DO req.'])} | ${pct(s24['DO GB-s'])} | 0 | 0 | ${lo} |`);
  }
  const one = (CHAT.serverPerMin * 60 * 24) / WS_RATIO / FREE.doRequests;
  out.push(`\nUm único cliente adulterado no teto do chat por 24 h: ${pct(one)} das requisições de DO do dia. Mensagens recusadas (acima do balde) também chegam e contam como requisição recebida; o balde total (8/s) e o fechamento por suspeita (4008, > 30 recusas em 60 s) limitam esse custo como no movimento.`);
  out.push('Histórico e contexto de denúncia: até 20 linhas/2.400 unidades por conexão no anexo (≤ 16 KB) e, ao fechar, na mesma linha do marco de deduplicação (retenção de 72 h, expurgo preguiçoso na próxima gravação, sem alarme). Nenhum timer ou heartbeat novo: a sala continua elegível à hibernação.');
}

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
  out.push('\n#### Salas não elegíveis à hibernação (pior caso de duração)\n');
  out.push('| Salas nesse estado | 6 h/dia | 12 h/dia | 24 h/dia |');
  out.push('|---:|---:|---:|---:|');
  for (const r of [1, 2, 3]) out.push(`| ${r} | ${n(alwaysOnGbSeconds(r, 6))} GB-s (${pct(alwaysOnGbSeconds(r, 6) / FREE.doGbSeconds)}) | ${n(alwaysOnGbSeconds(r, 12))} GB-s (${pct(alwaysOnGbSeconds(r, 12) / FREE.doGbSeconds)}) | ${n(alwaysOnGbSeconds(r, 24))} GB-s (${pct(alwaysOnGbSeconds(r, 24) / FREE.doGbSeconds)}) |`);
  out.push('\n#### Alternativa descartada: chat gravado em blocos a cada 5 s (perfil Típico)\n');
  out.push('| Simultâneos, 12 h/dia | Linhas gravadas no DO | % da franquia |');
  out.push('|---:|---:|---:|');
  for (const u of users) {
    const r = chunkedChatRows({ users: u, hours: 12, profile: PROFILES[1] });
    out.push(`| ${u} | ${n(r)} | ${pct(r / FREE.doRowsWritten)} |`);
  }
  // heartbeat como mensagem de aplicação, em vez de auto-resposta: custa requisições e um pouco de
  // duração (o tratamento de cada mensagem). O objeto continua elegível à hibernação entre elas,
  // e o estado ocioso elegível não é cobrado (docs oficiais, preços de Durable Objects).
  const hbPerMin = 2;
  out.push(`\n#### Heartbeat como mensagem de aplicação (${hbPerMin}/min por usuário) em vez de auto-resposta\n`);
  out.push('| Simultâneos, 12 h/dia | Msgs extras/dia | DO req. extras | % req. | GB-s extras | % GB-s |');
  out.push('|---:|---:|---:|---:|---:|---:|');
  for (const u of users) {
    const msgs = u * 12 * 60 * hbPerMin;
    const rooms = Math.ceil(u / ASSUMPTIONS.roomCapacity);
    const gbs = (msgs * (ASSUMPTIONS.secondsPerMsg) + Math.min(msgs, rooms * 12 * 360) * ASSUMPTIONS.secondsPerWake) * GBS_PER_SECOND;
    out.push(`| ${u} | ${n(msgs)} | ${n(msgs / WS_RATIO)} | ${pct(msgs / WS_RATIO / FREE.doRequests)} | ${n(gbs)} | ${pct(gbs / FREE.doGbSeconds)} |`);
  }
  lookReport(out);
  identityReport(out);
  chatReport(out);
  return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(report());
