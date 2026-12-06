# Registro de evidências da P1.0

Rótulos:
- **STAGING:** Cloudflare real, `colai.vizin.workers.dev`, plano Free.
- **LOCAL:** runtime local da Cloudflare (`wrangler dev`/workerd) ou navegador nesta máquina.
- **SIMULAÇÃO:** `RoomCore` + `NetSession` reais, com rede e relógio simulados.
- **ESTIMATIVA:** derivado de medições ou do modelo do orçamento.

Situação de cada critério: [p1.0-multiplayer-poc.md §4](../../p1.0-multiplayer-poc.md#4-critérios-de-saída-da-p10). Encerramento: [§10](../../p1.0-multiplayer-poc.md#10-encerramento-da-p10).

## Staging (homologação real, 2026-12-06)

| Arquivo | Conteúdo | Rótulo |
|---|---|---|
| `load-staging-10bots-15min.{md,json}` | 10 bots × 15 min: 0 reconexões, 0 recusas, 0 cortes, 0 `rate_limited`; repasse p95 178,8 ms; erro máx. 0,866 tile; 1 parada falsa | STAGING |
| `load-staging-30bots-15min.{md,json}` | 30 bots × 15 min (sala publicada com `ROOM_CAPACITY` 30 só para o ensaio): mesmo resultado limpo; repasse p95 176,6 ms; erro máx. 0,471 tile; 0 paradas falsas | STAGING |
| `staging-cloudflare.md` | CPU p50/p99, duração acumulada, `room_wake`, admissão negativa e jogabilidade, informados pelo proprietário | STAGING (relato do proprietário, sem captura) |

## Local e simulação

| Arquivo | Conteúdo | Rótulo |
|---|---|---|
| `browser-ana.png`, `browser-bia.png`, `browser-ana-replaced.png` | Dois navegadores na mesma máquina; janela substituída (4002) | LOCAL |
| `load-local-{10,30}bots-15min.*`, `load-local-30bots-3min.*` | Cargas no workerd | LOCAL |
| `pre-fix/` | Cargas anteriores à correção F6 | LOCAL (histórico) |
| `load-local-10bots-2min-spam120*.md/json` | Entrada rápida com e sem controle de frequência (§8, §9) | LOCAL |
| `fluidity-sim.json` | Fluidez: 180 cenários e picos | SIMULAÇÃO |
| `fleet-sim.json`, `fleet-sim-lat150.json` | Frota de 30 bots × 15 min × 4 sementes | SIMULAÇÃO |
| `input-sim.json` | Entrada humana rápida, antes × depois (§8) | SIMULAÇÃO |
| `movement-feel-antes.json`, `movement-feel.json` | Sensação offline × multiplayer, antes × depois do PR #9 (§9) | SIMULAÇÃO |
| `cpu-local.json` | CPU da lógica (Node) e tamanhos de mensagem | ESTIMATIVA |
