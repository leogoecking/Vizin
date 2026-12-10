# CR.1.5 — Ambiente de homologação isolado (`test`)

**Status:** estrutura implementada e verificada **LOCAL**, em revisão no PR #23 (sem merge, sem provisionamento remoto e sem deploy) · **Data:** 2026-12-09 · **Base:** `main` em `61e614c`
**Revisão 1 (2026-12-09):** a pedido do proprietário, Cloudflare Access e Zero Trust saíram. O acesso restrito agora reaproveita o convite por token da P1.0.
**Atualização (CR.1.6, 2026-12-10):** a configuração real fica numa cópia local fora do git (`wrangler.test.local.jsonc`), e `wrangler.test.jsonc` virou modelo. A trava passou a `tools/deploy/guard.ts`. Procedimento em [cr.1.6](cr.1.6-configuracao-local.md).

## 1. Escopo

Um ambiente Wrangler `test`, com o Worker `vizin-test`, para homologar versões antes da alpha pública (Worker `colai`). Ele tem a mesma arquitetura e as mesmas funcionalidades da alpha: Worker, RoomDO, D1, Static Assets, sessão por nickname e multiplayer. Recursos e secrets são próprios, o acesso é por convite, o cadastro fica fechado por padrão e tudo cabe no plano gratuito, sem serviço novo.

**Fora do escopo:**
- provisionamento remoto e deploy (§3, do proprietário);
- qualquer mudança no `colai` ou no `wrangler.jsonc`;
- dados de jogadores.

## 2. Como funciona

| Item | `test` | Alpha (`colai`), inalterada |
|---|---|---|
| Configuração | modelo `wrangler.test.jsonc` (só o env `test`) e cópia local `wrangler.test.local.jsonc` (CR.1.6) | modelo `wrangler.staging.jsonc` e cópia local `wrangler.staging.local.jsonc` |
| Worker / Durable Object | `vizin-test`, com namespace de DO próprio (`ROOM` → `RoomDO`, sem `script_name`) | `colai` |
| D1 | `vizin-test`, exclusivo, com as mesmas migrations | `vizin-staging` |
| Secrets | próprios: `AUTH_SECRET` e `STAGING_ADMISSION_SECRET` (obrigatórios); `ADMIN_SECRET` opcional. **Nunca os valores da alpha** | os da alpha |
| Acesso | **convite da P1.0** (abaixo) e depois a sessão do jogo | sessão do jogo |
| Cadastro | `SIGNUP_ENABLED: "0"` até autorização (§4) | decisão da A0 |

**Convite** (`server/src/test-gate.ts`, ativo só com `TEST_ACCESS: "1"`):
- **Reaproveitamento:** usa o mesmo token HMAC da P1.0 (`server/src/admission.ts`, `tools/net/mint-token.mjs`, segredo `STAGING_ADMISSION_SECRET`).
- **Sem cookie de acesso válido, nada passa:** a página mostra um formulário de convite (401); a API e o WebSocket respondem 403. Com `run_worker_first: true`, a própria página passa pelo Worker.
- **Como o token entra:** o link da ferramenta leva o token no fragmento (`#token=`), que não vai ao servidor. A página de convite o envia por `POST /api/access`, nunca na URL, e recebe o cookie `__Host-vz_access` (HttpOnly, Secure, SameSite=Lax), válido até o vencimento do token.
- **Depois:** o jogo segue igual à alpha, com nickname, sessão e multiplayer. **O convite não substitui a sessão:** sem ela, a sala recusa (401).
- **Falha fechada:** sem segredo de pelo menos 32 caracteres, tudo responde 503.
- **Revogação:** trocar o segredo, ou deixar o token vencer.

**Proteções contra deploy acidental na alpha:**
- **`wrangler.jsonc` só de desenvolvimento, com `"env": {}`:** um `wrangler deploy --env test` (ou `staging`) contra ele é recusado pelo próprio Wrangler.
- **Nível de cima igual ao `env.test`:** um deploy sem `--env` publica o mesmo Worker isolado e fechado.
- **Trava `tools/deploy/guard.ts`,** que roda em `deploy:test`, `db:migrate:test` e `secret:test`:
  - recusa sem as cópias locais do `test` e da alpha;
  - exige `VZ_CONFIRM=vizin-test` e recusa um `CLOUDFLARE_ENV` de outro ambiente;
  - recusa qualquer coincidência com a alpha (comparando com a cópia local real da alpha): nome de Worker, nome ou id de D1, `script_name`, rotas, prévias, convite desligado, modo token, sondas, segredo em `vars` e o id-marcador do D1;
  - executa o Wrangler com o **alvo fixo** e aceita só uma lista fechada de argumentos extras (um `-- --name colai` é recusado);
  - nunca imprime ids.

## 3. Provisionamento (uma vez, no terminal do proprietário)

Pré-requisito: `npx wrangler login`. Nada abaixo toca o `colai`.

1. **D1:**
   - rode `npx wrangler d1 create vizin-test`;
   - crie as cópias locais com `npm run config:local` (não sobrescreve nada);
   - troque o marcador `00000000-0000-4000-8000-00000000c815` pelo id retornado, **nos dois lugares** de `wrangler.test.local.jsonc` (nunca no modelo);
   - confira com `VZ_CONFIRM=vizin-test node tools/deploy/guard.ts test`.
2. **Migrations:** `VZ_CONFIRM=vizin-test npm run db:migrate:test`.
3. **Primeiro deploy, com os secrets.** Gere segredos novos, que nunca são os da alpha, e guarde-os no gerenciador de senhas. O arquivo temporário fica fora do repositório e é JSON de propósito: no formato dotenv, o Wrangler expande `$VAR` e o ambiente do processo sobrescreve o arquivo.
   ```sh
   umask 077; F=$(mktemp --suffix=.json)
   printf '{"AUTH_SECRET":"%s","STAGING_ADMISSION_SECRET":"%s"}\n' "$(openssl rand -base64 48)" "$(openssl rand -base64 48)" > "$F"
   VZ_CONFIRM=vizin-test npm run deploy:test -- --secrets-file "$F"; rm -f "$F"
   ```
   Para trocar um secret depois: `VZ_CONFIRM=vizin-test npm run secret:test -- NOME`. O valor é pedido sem eco, e o Wrangler publica uma nova versão na hora.
4. **Convites** (um por pessoa, com validade em dias). O segredo vai só no ambiente do comando:
   ```sh
   read -rs STAGING_ADMISSION_SECRET; export STAGING_ADMISSION_SECRET   # o do test
   node tools/net/mint-token.mjs ana bia --convite --days 7 --base https://vizin-test.<subdomínio>.workers.dev
   ```
   Cada link vale como senha. Mande cada um por canal privado e nunca o cole em issues, PRs ou logs.
5. **Conferência:**
   - sem convite, `curl -s https://vizin-test.<subdomínio>.workers.dev/api/health` responde `403 access_required`;
   - `503 access_unconfigured` indica que falta o secret.

## 4. Homologação

1. Faça o deploy de `test` a partir de um checkout limpo da `main`, no SHA a homologar.
2. **Cadastro:**
   - mude `SIGNUP_ENABLED` para `"1"` nos dois escopos de `wrangler.test.local.jsonc`;
   - publique com `VZ_CONFIRM=vizin-test VZ_TEST_SIGNUP=autorizado npm run deploy:test`. Sem essa variável, a trava recusa;
   - ao terminar, volte a `"0"` e publique de novo. `signup-pause`/`signup-resume` (A0 §5) também valem aqui.
3. **Roteiro mínimo**, com dois navegadores, cada um com o próprio convite e um nickname sintético (`teste_01`…):
   - entrada;
   - multiplayer;
   - movimento, chat, aparência e assentos;
   - reconexão e saída offline.
4. **Negativos:**
   - sem convite, 403 na API e no WebSocket;
   - convite vencido ou de outro segredo, recusado;
   - o `/api/health` do `colai` não muda.
5. **Evidências** em `docs/evidence/cr.1.5/`, rotuladas STAGING-TEST, sem tokens, cookies ou ids de conta.

**Dados:** só sintéticos. Nunca copiar dados entre o D1 da alpha e o `vizin-test`.

## 5. Promoção de versões

`PR → CI → merge na main → deploy:test (SHA X) → homologação (§4) → deploy:staging (mesmo SHA X)`

- Confira que `content` e `proto` de `/api/health` são iguais no `test` e no `colai`.
- Migrations: primeiro no `test`, depois na alpha, do mesmo SHA e só compatíveis com a versão anterior.
- Reversão no `test`: `npx wrangler rollback -c wrangler.test.local.jsonc --env test`.

## 6. Plano gratuito

- **Sem serviço novo:** Workers, DO com SQLite, D1 e Static Assets gratuitos.
- **As franquias diárias são da conta:** na mesma conta da alpha, o `test` consome a mesma cota. Com `run_worker_first`, cada asset conta como invocação; é pouco numa homologação manual.
- **Ensaios de carga ficam fora do `test`** da mesma conta ([orçamento](infrastructure-budget.md)).

## 7. Testes e verificação

| Verificação | Resultado | Onde |
|---|---|---|
| `tests/test-env.test.ts` (desde a CR.1.6, `tests/deploy-guard.test.ts`): configuração isolada, igualdade entre escopos, scripts, mutações da trava (inclusive contra a cópia privada simulada; ids nunca impressos) e alvo fixo com 16 argumentos proibidos | 20/20 | LOCAL |
| `tests/test-gate.test.ts`: falha fechada sem segredo; sem cookie, página de convite e 403 na API e no WebSocket, sem tocar no DO; POST válido grava o cookie sem ecoar o token; POST inválido, de outra origem ou de outro método é recusado; alpha sem mudança; link `--convite` | 7/7 | LOCAL |
| `itests/test-env.int.test.ts` (workerd, `wrangler dev -c wrangler.test.jsonc --env test`, D1 local): 503 sem segredo e 401/403 sem convite em todas as rotas, inclusive a página e o WebSocket; com convite, a página real, o health em modo sessão, o cadastro fechado e a sala exigindo a sessão; `secrets.required`; nenhum valor nos logs | 4/4 | LOCAL |
| Navegador real (agent-browser) contra o `wrangler dev` da configuração do `test`: o link `--convite` aberto numa aba nova e numa aba que já mostrava a página de convite (só o fragmento muda e a página não recarrega; achado corrigido com `hashchange`) leva à entrada normal do jogo, com o aviso de cadastro fechado; o cookie não é visível ao JavaScript; o token sai da barra de endereço | ok | LOCAL |
| `wrangler deploy … --dry-run` (`test`) e `--env test` contra o `wrangler.jsonc` (recusado) | ok | LOCAL |
| Trava contra a configuração privada real da alpha (só aprovado/recusado impresso) | aprovado | LOCAL |
| Bateria de regressão (typecheck, `npm test`, build, `npm run test:integration`) | ver PR | LOCAL e CI |
| D1, secrets e deploy remotos; homologação com dois navegadores | — | **PENDENTE** (§3–§4, proprietário) |

## 8. Segurança

- **Token HMAC:**
  - a verificação usa `crypto.subtle.verify`, em tempo constante (P1.0);
  - o token nunca vai na URL, nunca volta na resposta e fica num cookie HttpOnly `__Host-`;
  - o POST de acesso exige a mesma origem;
  - um pedido recusado nunca acorda o DO.
- **Convite e sessão são camadas separadas.** O cookie do convite não é repassado à sala (o Worker descarta `Cookie` ao encaminhar), e a sala continua exigindo a sessão do jogo.
- **Alpha:** sem `TEST_ACCESS`, o código segue o caminho de antes, e `/api/access` responde 404 (teste).
- **Riscos residuais:**
  - a revogação é global (trocar o segredo derruba todos os convites);
  - um link vazado vale até vencer: use validades curtas;
  - na mesma conta, as cotas são compartilhadas (§6).

## 9. Pendências (proprietário)

- Provisionamento (§3).
- Homologação com dois navegadores (§4) e registro das evidências.
