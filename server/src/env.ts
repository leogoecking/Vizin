// Interfaces estruturais mínimas (compatíveis com os tipos do runtime) para o handler ser
// testável fora do workerd, sem os tipos globais do Workers.
export interface RoomStub { fetch(input: Request | string): Promise<Response> }
export interface RoomNamespace { idFromName(name: string): unknown; get(id: never): RoomStub }
export interface AssetsFetcher { fetch(req: Request): Promise<Response> }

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
}
