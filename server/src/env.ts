// Interfaces estruturais mínimas (compatíveis com os tipos do runtime) para o handler ser
// testável fora do workerd, sem os tipos globais do Workers.
export interface RoomStub { fetch(input: Request | string): Promise<Response> }
export interface RoomNamespace { idFromName(name: string): unknown; get(id: never): RoomStub }
export interface AssetsFetcher { fetch(req: Request): Promise<Response> }

import type { D1Like } from './auth/store';

export interface Env {
  ROOM: RoomNamespace;
  ASSETS: AssetsFetcher;
  /** Origens permitidas, separadas por vírgula (ex.: "https://outro.exemplo"; a origem do próprio Worker, https://colai.vizin.workers.dev, já é aceita). */
  ALLOWED_ORIGINS: string;
  /** Worker Secret (staging) ou .dev.vars (local). Nunca no código nem no wrangler.jsonc. */
  STAGING_ADMISSION_SECRET?: string;
  /** "0" fecha o multiplayer (interruptor de orçamento): 503 antes de tocar no Durable Object. */
  MP_ENABLED?: string;
  /** "1" só em dev/teste: mensagem sintética `probe` e /api/room/stats. */
  DEV_PROBES?: string;
  /** Capacidade da sala: padrão 25 (PRD, MVP); aceito até 30 (PRD, máximo por instância). Usado no ensaio de 30 bots. */
  ROOM_CAPACITY?: string;
  /**
   * P1.3a: termos graves do filtro do chat (vírgula ou quebra de linha; formato em
   * server/src/room/chat-filter.ts). Ausente = sem filtro: a lista depende da aprovação do
   * proprietário. Recomendado como *secret* (`wrangler secret put CHAT_FILTER_TERMS`).
   */
  CHAT_FILTER_TERMS?: string;
  // ---- P1.2a: identidade (ADR-0010) ----
  /** "session" = admissão pela sessão (cookie __Host-vz_session) e API /api/session; qualquer outro valor = token manual da P1.0. */
  AUTH_MODE?: string;
  /** D1 da identidade (users, identities, sessions, looks). Obrigatório no modo sessão (sem ele: 503). */
  DB?: D1Like;
  /** Segredo (≥ 32 caracteres) do HMAC das chaves de rede. Worker Secret / .dev.vars. */
  AUTH_SECRET?: string;
  /** "1" abre o cadastro público. Padrão: fechado até homologação e aprovação do proprietário. */
  SIGNUP_ENABLED?: string;
  /** Teto global de cadastros por dia (UTC). Padrão 200. */
  SIGNUP_DAILY_CAP?: string;
  /** Teto de cadastros por rede (IPv4 / IPv6 /64) por hora. Padrão 30 (CGNAT). */
  SIGNUP_NET_HOURLY_CAP?: string;
  /** Aparência: salvamentos por conta por dia (padrão 50) e no total por dia (padrão 10.000). Atômicos no D1. */
  LOOK_ACCOUNT_DAILY_CAP?: string;
  LOOK_GLOBAL_DAILY_CAP?: string;
  /** Turnstile: chave pública (var) e secreta (Worker Secret). Sem as duas, a suspeita só adia o cadastro. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  /**
   * A0: Worker Secret (≥ 32 caracteres) da moderação manual em POST /api/admin (suspender,
   * expulsar, interruptores, titularidade). Ausente = rota desligada (404). Nunca em var.
   */
  ADMIN_SECRET?: string;
  // ---- CR.1.5: ambiente `test` atrás do Cloudflare Access ----
  /** "1" exige, em TODO pedido, um JWT válido do Access (server/src/access.ts). Sem equipe/AUD válidos: 503. */
  ACCESS_REQUIRED?: string;
  /** Equipe do Access (`<equipe>.cloudflareaccess.com`). Worker Secret: fica fora do repositório. */
  ACCESS_TEAM_DOMAIN?: string;
  /** AUD da aplicação do Access (64 hexadecimais). Worker Secret. */
  ACCESS_AUD?: string;
}
