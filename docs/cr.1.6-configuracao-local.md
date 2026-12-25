# CR.1.6 — Configuração local do Wrangler fora do git

**Status:** implementada e verificada **LOCAL**, em revisão no PR (sem merge e sem deploy; nenhum recurso da Cloudflare foi tocado) · **Data:** 2026-12-10 · **Base:** `main` em `446bfdb`

## 1. Problema e escopo

Até aqui, a configuração real da alpha (`colai`) vivia como alteração **não versionada** no `wrangler.jsonc`: D1 real, modo sessão, cadastro e Turnstile. Isso causava três problemas:
- **conflitos recorrentes:** `git pull`, `checkout` e `merge` paravam sempre que a `main` mudava o arquivo;
- **commit por engano:** o arquivo podia ir para um commit com os ids da conta;
- **deploy errado:** um deploy feito de um checkout limpo publicava o modelo no `colai` (modo token, sem D1).

**Entra:**
- separar modelos versionados de cópias locais;
- adaptar a trava e os scripts de deploy, migrations e secrets;
- recusar o deploy sem a cópia local;
- migrar a configuração privada, com backup.

**Não entra:**
- deploy ou mudança em recursos da Cloudflare;
- mudança de comportamento do jogo;
- CI (`.github/workflows/`), que continua igual.

## 2. Arquivos

| Arquivo | Git | Para quê |
|---|---|---|
| `wrangler.jsonc` | versionado | **Só desenvolvimento e CI** (`wrangler dev`, `npm run dev:worker`, testes de integração). Tem `"env": {}` vazio de propósito: assim o próprio Wrangler **recusa** `--env staging` ou `--env test` contra ele. Sem a seção, ele só avisaria e publicaria o nível de cima. |
| `wrangler.staging.jsonc` | versionado | **Modelo** da alpha `colai`, com o id do D1 como marcador. |
| `wrangler.test.jsonc` | versionado | **Modelo** do `vizin-test` (CR.1.5), com o id do D1 como marcador. |
| `wrangler.staging.local.jsonc` | **ignorado** | Configuração **real** da alpha: ids, cadastro e Turnstile. |
| `wrangler.test.local.jsonc` | **ignorado** | Configuração **real** do `test`. |
| `.config-backup/` | **ignorado** | Backups da migração (permissão 0600). |

**O que pode ir nas cópias locais:**
- ids de recursos, que não são segredo mas são da conta;
- variáveis públicas, como `TURNSTILE_SITE_KEY`;
- decisões de operação, como `SIGNUP_ENABLED` e `ROOM_CAPACITY`.

**O que nunca vai nelas:** segredos. Eles continuam como Worker Secrets (`npm run secret:<alvo> -- NOME`).

**Na sandbox de contribuições:** a auditoria de contribuições externas usa `git archive`, então as cópias locais nunca entram na sandbox.

## 3. Comandos

| Comando | O que faz |
|---|---|
| `npm run config:local` | Cria as cópias locais que faltam, **sem nunca sobrescrever**:<br>• se o `wrangler.jsonc` ainda tem o `env.staging` privado (formato antigo), faz backup dele e o copia byte a byte para `wrangler.staging.local.jsonc`, conferindo o SHA-256;<br>• no resto, copia o modelo, e a trava recusa enquanto houver o marcador. |
| `npm run check:config` | Confere os três modelos versionados, sem conta. A CI faz a mesma coisa em `npm test`. |
| `npm run deploy:staging` | Trava, build e `wrangler deploy -c wrangler.staging.local.jsonc --env staging`. |
| `npm run db:migrate:staging` | `d1 migrations apply DB --remote`, com o mesmo alvo fixo. |
| `npm run secret:staging -- NOME` | `secret put NOME`, com o mesmo alvo fixo. O valor é pedido pelo Wrangler. |
| `npm run deploy:test`, `db:migrate:test`, `secret:test` | Iguais, para o `test`. Continuam exigindo `VZ_CONFIRM=vizin-test` (CR.1.5). |

**A trava (`tools/deploy/guard.ts`) recusa, com código 1, antes de chamar o Wrangler, quando:**
- falta a cópia local do alvo ou ela é inválida;
- no `test`, falta também a cópia local da alpha: o isolamento é conferido contra os ids **reais**;
- a alpha não é `colai` ou tem outro ambiente além de `staging`;
- o Durable Object é de outro script;
- `DEV_PROBES` é diferente de `"0"`, ou há `TEST_ACCESS` na alpha;
- há segredo em `vars`, ou `ROOM_CAPACITY` fica fora de 1–30;
- há modo sessão sem D1, ou o D1 ainda tem o id-marcador;
- um nome ou id de D1 aparece nos dois ambientes;
- `CLOUDFLARE_ENV` aponta outro ambiente;
- há argumento extra fora da lista fechada: só `--dry-run`, `--secrets-file` e `--outdir`, e nada de `--name`, `-c`, `--env` ou `--var`.

**Valores que ficam com o proprietário:** cadastro, Turnstile e capacidade (dentro de 1–30) não são bloqueados na alpha.

**Ids:** nenhuma mensagem imprime um id.

**Ensaios com outros valores:** quem precisar de um valor fora da lista, como `--var ROOM_CAPACITY:30` (P1.0 §3.1), usa o Wrangler direto com a cópia local: `npx wrangler deploy -c wrangler.staging.local.jsonc --env staging --var …`. A trava não cobre esse caminho, por isso ele é só para ensaios.

## 4. Migração (uma vez, no checkout do proprietário)

A configuração privada é preservada inteira: o backup e a cópia local são idênticos ao `wrangler.jsonc` modificado (mesmo SHA-256, com comentários), e o original só é restaurado depois disso.

1. **Antes do merge:** foi feito nesta sessão (§6), mas os passos são para quem precisar repetir:
   ```sh
   mkdir -p -m 700 .config-backup
   cp -n wrangler.jsonc ".config-backup/wrangler.jsonc.$(date -u +%Y%m%dT%H%M%SZ)"
   cp -n wrangler.jsonc wrangler.staging.local.jsonc
   chmod 600 .config-backup/* wrangler.staging.local.jsonc
   sha256sum wrangler.jsonc wrangler.staging.local.jsonc .config-backup/*   # os três iguais
   printf 'wrangler.*.local.jsonc\n.config-backup/\n' >> .git/info/exclude
   ```
   O `.git/info/exclude` só vale até o merge, que traz o `.gitignore`. Até lá, o `npm run deploy:staging` antigo segue usando o `wrangler.jsonc` privado.
2. **Depois do merge:**
   ```sh
   git checkout -- wrangler.jsonc   # descarta a cópia privada antiga (já salva no passo 1)
   git pull --ff-only
   npm run config:local             # mantém a cópia da alpha e cria a do test pelo modelo
   node tools/deploy/guard.ts staging
   ```
   O último comando deve aprovar a cópia local da alpha, sem deploy.
3. **Para conferir sem publicar:**
   ```sh
   npm run deploy:staging -- --dry-run
   ```
   Deve mostrar `env.DB` e as variáveis privadas.

**Num clone novo:**
1. rode `npm run config:local`;
2. preencha os ids reais nas cópias.

As cópias ficam em `wrangler.<alvo>.local.jsonc`, na raiz, porque o Wrangler resolve os caminhos da configuração (`main`, `assets`, `migrations_dir`) a partir da pasta do arquivo.

## 5. Decisões

- **Modelo e cópia, não `env` misturado:** com o `wrangler.jsonc` só de desenvolvimento, nenhum `git pull` volta a esbarrar na configuração real, e um checkout limpo não consegue publicar a alpha.
- **Cópia byte a byte na migração,** em vez de regenerar a partir do modelo. Assim nada da configuração privada se perde, nem comentários. A trava aceita os dois formatos: o modelo, com o nível de cima igual ao `env.staging`, e o antigo, com o nível de cima `vizin-dev`.
- **Alpha sem confirmação extra:** o `deploy:staging` continua sem `VZ_CONFIRM`, como antes, e só passa a exigir a cópia local válida. O `test` mantém a confirmação da CR.1.5.
- **Sem dependências e sem serviços novos.**

## 6. Verificação

| Verificação | Resultado | Onde |
|---|---|---|
| `tests/deploy-guard.test.ts` (antes `test-env.test.ts`, 37 testes):<br>• modelos sem dados de conta;<br>• `wrangler.jsonc` com `"env": {}`;<br>• `.gitignore` das cópias;<br>• mutações das travas de staging e test;<br>• recusa sem a cópia local ou com cópia inválida;<br>• `test` sem a cópia da alpha;<br>• D1 dividido entre as cópias;<br>• alvo fixo nos dois ambientes (17 argumentos proibidos cada);<br>• scripts;<br>• `--init` (modelo, formato antigo byte a byte com backup 0600, nunca sobrescreve, nada impresso) | 37/37 | LOCAL |
| `itests/config-local.int.test.ts`: o Wrangler real recusa `deploy --env staging` e `--env test` contra o `wrangler.jsonc`, na configuração, antes de qualquer upload | 2/2 | LOCAL |
| `node tools/deploy/guard.ts staging\|test deploy --dry-run`:<br>• sem cópia local: recusado;<br>• com cópias sintéticas: `env.DB` do alvo certo e `--dry-run: exiting now` | ok | LOCAL |
| Migração do checkout do proprietário (§4, passo 1): backup e cópia idênticos ao original (SHA-256); a trava aprova a cópia local real, também contra o modelo do `test` (só aprovado ou recusado impresso) | aprovado | LOCAL |
| Bateria: typecheck, `npm test` (776), build, `npm run test:integration` (37) | ok | LOCAL; CI no PR |
| Passo 2 da migração (depois do merge) e `deploy:staging -- --dry-run` com a cópia real | — | **PENDENTE** (proprietário) |
| Hermeticidade do teste de `.gitignore` (`tests/deploy-guard.test.ts`): em vez de depender de `.git/` no checkout (que falha com código 128 em sandbox sem metadados Git, como na campanha Quick #26 do AccioQA em `3b7a02c37dbe`), o teste valida o `.gitignore` versionado em um repositório Git sintético temporário com `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null` e `core.excludesFile=` vazio | 37/37 | LOCAL (com e sem `.git`) |
