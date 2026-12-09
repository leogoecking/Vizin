# CR.1.5 — Ambiente de homologação isolado (`test`)

**Status:** estrutura implementada e verificada **LOCAL**, em revisão no PR (sem merge, sem provisionamento remoto e sem deploy) · **Data:** 2026-12-09 · **Base:** `main` em `61e614c`

## 1. Escopo

Um ambiente Wrangler `test`, com o Worker `vizin-test`, para homologar versões antes da alpha pública (Worker `colai`, env `staging`). Ele tem a mesma arquitetura e as mesmas funcionalidades da alpha: Worker, RoomDO (SQLite), D1, Static Assets, sessão por cookie e multiplayer. O acesso é restrito pelo Cloudflare Access, e o cadastro fica fechado por padrão. Tudo cabe no plano gratuito.

**Fora do escopo:**
- criar recursos remotos (D1, aplicação do Access, secrets);
- fazer deploy;
- alterar o Worker `colai`, o `wrangler.jsonc`, a CI ou as migrations;
- usar dados de jogadores.

Os passos remotos estão no §3 e são do proprietário.

## 2. Decisões

| Decisão | Por quê |
|---|---|
| **Arquivo próprio, `wrangler.test.jsonc`**, com só o ambiente `test` | O `wrangler.jsonc` da alpha tem configuração privada local (D1 do staging, modo sessão, Turnstile) e não vai para o commit. Um ambiente dentro dele obrigaria a editar a cópia privada e criaria conflito a cada atualização. Separado, o arquivo novo não referencia nada da alpha, e um `wrangler deploy --env test` contra o `wrangler.jsonc` é recusado pelo próprio Wrangler ("No environment found… test"; LOCAL, `--dry-run`). |
| **Nível de cima igual ao `env.test`** | `bindings` e `vars` não são herdados pelos ambientes ([Environments](https://developers.cloudflare.com/workers/wrangler/environments/)). Com o nível de cima repetindo o `env.test`, um deploy sem `--env` publica o mesmo Worker isolado e fechado, nunca algo aberto. A trava e os testes conferem a igualdade. |
| **Access por *hostname*, nunca no nível do Worker** | A documentação da Cloudflare diz: *"Worker-level Access policies do not currently support WebSocket connections"*. Com essa proteção, o upgrade recebe 403, e o caminho indicado para quem usa WebSocket e Durable Objects é uma aplicação por *hostname* ([Cloudflare Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), "WebSocket limitation"). A aplicação *self-hosted* aceita o próprio hostname `*.workers.dev`, sem domínio próprio. |
| **Segunda barreira no Worker** (`ACCESS_REQUIRED=1`) | Um Access desligado ou mal configurado na borda não abre o ambiente. Todo pedido passa pelo código (`run_worker_first: true`), inclusive a página, e precisa de um `Cf-Access-Jwt-Assertion` válido. A validação segue [Validate JWTs](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/): RS256, chave pelo `kid` em `https://<equipe>.cloudflareaccess.com/cdn-cgi/access/certs`, `iss`, `aud`, `exp` e `nbf`. Foi implementada com WebCrypto, sem dependência. A falha é sempre fechada: sem equipe ou AUD válidos, 503 em tudo; sem token válido, 403. O `ctx.access` não serve aqui, porque o roteador de assets não o repassa ([Worker script](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)). |
| **Equipe e AUD como secrets** | Não são segredos criptográficos, mas identificam a conta. Como secrets, o arquivo versionado não precisa de edição privada além do id do D1. |
| **Cadastro fechado** (`SIGNUP_ENABLED: "0"`) | A trava só aceita `"1"` com `VZ_TEST_SIGNUP=autorizado` no comando, que é a decisão explícita do proprietário (§5). |
| **Trava de deploy** (`tools/deploy/test-guard.ts`) | Roda antes de `deploy:test`, `db:migrate:test` e `secret:test`. Exige `VZ_CONFIRM=vizin-test` e recusa um `CLOUDFLARE_ENV` de outro ambiente. Recusa também qualquer coincidência com a alpha: nome de Worker, nome ou id de D1 (comparados com o `wrangler.jsonc` local, inclusive a parte privada), `script_name` de DO, rotas, prévias, Access desligado, modo token, sondas, origens extras, segredo em `vars` e id-marcador do D1. Só lê os dois arquivos de configuração e nunca imprime ids. **Ela mesma executa o Wrangler com o alvo fixo** (`-c wrangler.test.jsonc --env test`). Os extras de `npm run … -- <extras>` passam por uma lista fechada: no deploy, só `--dry-run`, `--secrets-file` e `--outdir`; no secret, só o nome. Sem ela, um `-- --name colai` publicaria a configuração do `test` por cima do Worker da alpha. |

### Isolamento

| Recurso | Alpha pública | `test` |
|---|---|---|
| Worker | `colai` (`wrangler.jsonc`, env `staging`) | `vizin-test` (`wrangler.test.jsonc`, env `test`) |
| Durable Object | namespace do `colai` | namespace do `vizin-test` (mesmo binding `ROOM` → `RoomDO`, sem `script_name`) |
| D1 | `vizin-staging` (configuração privada) | `vizin-test`, exclusivo (as mesmas migrations, `server/migrations`) |
| Secrets | do `colai` | próprios: `AUTH_SECRET`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` (obrigatórios, `secrets.required`); `ADMIN_SECRET`, `TURNSTILE_SECRET` e `CHAT_FILTER_TERMS` opcionais. **Nunca reaproveitar os da alpha.** |
| URL | `colai.<subdomínio>.workers.dev` | `vizin-test.<subdomínio>.workers.dev`, sem prévias nem rotas |
| Acesso | público (alpha) | Access por hostname + JWT no Worker |
| Cadastro | decisão da A0 | fechado até autorização (§5) |
| Local | `.dev.vars` | `.dev.vars.test` (já coberto pelo `.gitignore`; com ele, o Wrangler não carrega o `.dev.vars`) |

## 3. Provisionamento (uma vez, no terminal do proprietário)

Pré-requisito: `npx wrangler login` na conta escolhida (§6). Nenhum passo abaixo toca o `colai`.

1. **D1.** Rode `npx wrangler d1 create vizin-test`. Troque o marcador `00000000-0000-4000-8000-00000000c815` pelo id retornado **nos dois lugares** de `wrangler.test.jsonc` (nível de cima e `env.test`). O id não é segredo: ele pode ir para o commit ou ficar como alteração local, a critério do proprietário. Confira com `npm run check:test-env`.
2. **Migrations.** Rode `VZ_CONFIRM=vizin-test npm run db:migrate:test`. São as mesmas da alpha, num banco vazio.
3. **Aplicação do Access** (Zero Trust › Access › Applications › *Self-hosted*):
   - domínio: `vizin-test.<subdomínio>.workers.dev`, o hostname inteiro, sem caminho;
   - política *Allow*: só os e-mails de quem homologa, por exemplo com PIN de uso único;
   - cookie: `SameSite` em *Lax*, porque *Strict* pode causar `ERR_TOO_MANY_REDIRECTS` (documentação do cookie de autorização);
   - **não** use "Protect this Worker" na aba Access do Worker, porque ela quebra o WebSocket (§2);
   - anote o **AUD** da aplicação e o domínio da equipe (`<equipe>.cloudflareaccess.com`).
4. **Secrets novos, gerados só para este ambiente.** Gere cada um com `openssl rand -base64 48` (≥ 32 caracteres), guarde no gerenciador de senhas e nunca reaproveite os da alpha. Na primeira publicação o Worker ainda não existe e o Wrangler confere a lista `secrets.required` no deploy. Por isso, os três obrigatórios vão junto com o primeiro deploy, num arquivo temporário fora do repositório:
   ```sh
   umask 077; F=$(mktemp --suffix=.json)   # fora do repositório, legível só pelo dono
   printf '{"AUTH_SECRET":"%s","ACCESS_TEAM_DOMAIN":"%s","ACCESS_AUD":"%s"}\n' "$(openssl rand -base64 48)" '<equipe>.cloudflareaccess.com' '<AUD>' > "$F"
   VZ_CONFIRM=vizin-test npm run deploy:test -- --secrets-file "$F"; rm -f "$F"
   ```
   O arquivo é JSON de propósito: no formato dotenv, o Wrangler 4.171 expande `$VAR`, e as variáveis do ambiente do processo sobrescrevem as do arquivo (`wrangler deploy --help`).
   Depois disso, troque cada secret com `VZ_CONFIRM=vizin-test npm run secret:test -- NOME`. O comando pede o valor sem mostrá-lo e publica uma nova versão na hora ([Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)). O `ADMIN_SECRET` é opcional e segue o mesmo caminho (A0 §5).
5. **Conferência sem login** (o Access tem que barrar antes do Worker): `curl -sI https://vizin-test.<subdomínio>.workers.dev/api/health` deve responder com redirecionamento para o login do Access ou 403, nunca 200. Se responder `503 access_unconfigured`, o Access está fora e a barreira do Worker segurou: corrija o passo 3 ou 4.

## 4. Homologação

1. **Mesma versão da `main`.** Faça o deploy de `test` a partir de um checkout limpo da `main` no SHA a homologar. Anote o SHA e o `content` de `/api/health`, aberto no navegador depois do login no Access.
2. **Cadastro** (§5). Sem cadastro não há sessão nem multiplayer para homologar.
3. **Roteiro mínimo**, com dois navegadores, de preferência em redes diferentes, e nicknames sintéticos (`teste_01`…):
   - entrada com sessão;
   - multiplayer pelo WebSocket através do Access (prova a compatibilidade);
   - movimento, chat, aparência, assentos, reconexão e saída offline;
   - moderação (`/api/admin`, se houver `ADMIN_SECRET`).
4. **Negativos:**
   - sem login no Access: redirecionamento ou 403, inclusive no `/ws/room`;
   - token de outra aplicação: 403;
   - `/api/health` do `colai` inalterado.
5. **Evidências** em `docs/evidence/cr.1.5/`, rotuladas STAGING-TEST, sem e-mails, ids de conta, AUD ou cookies (`~` e `<mantenedor>`, como no AGENTS.md).

**Dados:** só sintéticos. Nunca exportar, copiar ou importar dados do D1 ou do SQLite da alpha para o `test`, nem o contrário. Ao fim de um ciclo, as contas de teste podem ser apagadas (`/api/admin` `delete` ou SQL no `vizin-test`).

## 5. Cadastro (decisão do proprietário)

O padrão é `SIGNUP_ENABLED: "0"`. Para homologar com contas novas:
1. Mude para `"1"` nos dois escopos de `wrangler.test.jsonc`, como alteração local.
2. Publique com `VZ_CONFIRM=vizin-test VZ_TEST_SIGNUP=autorizado npm run deploy:test`. Sem a segunda variável, a trava recusa.
3. Ao terminar, volte a `"0"` e publique de novo. Os interruptores sem deploy (`signup-pause`/`signup-resume`) também valem aqui.

## 6. Plano gratuito e franquias

- **Sem custo novo:** Workers Free, DO com SQLite, D1 Free, Static Assets e Access (Zero Trust Free). Antes de convidar, confira no painel o limite de usuários do plano Zero Trust Free; as páginas consultadas em 2026-12-09 não traziam o número.
- **As franquias diárias são da conta:** pedidos ao Worker, pedidos e duração de DO, leituras e escritas de D1. Na mesma conta da alpha, o `test` consome a mesma cota.
  - Com `run_worker_first: true`, cada asset do `test` também conta como invocação. São poucos pedidos para uma homologação manual.
  - **Ensaios de carga não rodam no `test` da mesma conta.** Para eles, a recomendação continua sendo uma conta separada ([orçamento](infrastructure-budget.md)).
  - Se o proprietário preferir isolar também a cota, use outra conta. Basta o `wrangler login` nela (ou `account_id` local no `wrangler.test.jsonc`), e a trava funciona igual.

## 7. Promoção de versões

`PR → CI → merge na main → deploy:test (SHA X) → homologação (§4) → deploy:staging (mesmo SHA X) → conferência`

- **Mesma versão:** a alpha recebe exatamente o SHA homologado. Confira que o `content` e o `proto` de `/api/health` do `colai` são os mesmos do `test`.
- **Migrations:** primeiro no `test` (`db:migrate:test`), homologadas; depois na alpha, pelo procedimento dela, sempre do mesmo SHA.
- **Protocolo novo** (como o v3): no `test` se confere o aviso de versão desatualizada. Na alpha, quem estiver conectado precisa recarregar.
- **Reversão:** `npx wrangler rollback -c wrangler.test.jsonc --env test` no `test`; a alpha segue o roteiro dela. Migration não se desfaz com rollback: só promover migrations compatíveis com a versão anterior.

## 8. Testes e verificação

| Verificação | Resultado | Onde |
|---|---|---|
| `tests/test-env.test.ts`: configuração isolada, igualdade entre escopos, scripts, mutações da trava (inclusive contra a cópia privada simulada, ids nunca impressos, linha de comando) e alvo fixo com 16 argumentos proibidos (`--name colai`, `-c wrangler.jsonc`, `--env staging`…) | 20/20 | LOCAL |
| `tests/access.test.ts`: JWT válido e 12 inválidos, busca de chaves limitada, configuração fechada; 503/403 em todas as rotas sem tocar no DO; alpha sem mudança | 9/9 | LOCAL |
| `itests/test-env.int.test.ts` (workerd, `wrangler dev -c wrangler.test.jsonc --env test`, D1 local com as migrations): 503 sem equipe/AUD e 403 sem JWT em todas as rotas, **inclusive a página** (`run_worker_first`) e o upgrade do WebSocket; `secrets.required` do ambiente; nenhum valor nos logs | 3/3 | LOCAL |
| `wrangler deploy -c wrangler.test.jsonc --env test --dry-run`: bindings `ROOM`, `DB (vizin-test)`, `ASSETS` e as `vars` do `test` | ok | LOCAL |
| `wrangler deploy --env test --dry-run` com o `wrangler.jsonc`: recusado (ambiente inexistente) | ok | LOCAL |
| Trava contra a configuração **privada** real da alpha (só aprovado/recusado impresso) | aprovado | LOCAL |
| Bateria de regressão: typecheck, `npm test`, build e `npm run test:integration` | ver PR | LOCAL e CI |
| D1, Access, secrets e deploy remotos; WebSocket através do Access na borda | — | **PENDENTE** (§3–§4, proprietário) |

## 9. Segurança

- **Ativos:** o ambiente (versões não lançadas), as contas de teste e as cotas da conta.
- **Fronteiras:** a borda (Access por hostname) e o Worker (JWT).
  - A URL dos certificados só aceita hosts `*.cloudflareaccess.com`, o que evita SSRF por configuração.
  - Um `kid` desconhecido busca as chaves no máximo uma vez por minuto: um token forjado não amplifica pedidos.
  - Tokens com mais de 8 KB são recusados.
  - O DO nunca é acordado por um pedido recusado.
  - O JWT do Access, que traz o e-mail de quem homologa, não é repassado à sala (`tests/worker.test.ts`).
  - Os comandos remotos têm alvo fixo e argumentos em lista fechada (§2).
- **Não muda a alpha:** sem `ACCESS_REQUIRED`, o código segue o caminho de antes, sem busca de chaves (teste). O `colai` e o `wrangler.jsonc` não foram alterados.
- **Riscos residuais:**
  - quem passa pelo Access ainda precisa de sessão e cadastro; o Access não substitui a autorização do jogo;
  - na mesma conta, as cotas são compartilhadas (§6);
  - a lista de e-mails da política do Access é responsabilidade do proprietário.

## 10. Pendências (proprietário)

- Escolher a conta (mesma da alpha ou separada) e fazer o provisionamento do §3.
- Decidir se o id do D1 vai para o commit.
- Homologar o WebSocket através do Access na borda (§4.3) e registrar as evidências.
