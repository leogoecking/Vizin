# CR.1.2 — Segurança das contribuições externas

**Status:** procedimento implementado e validado **LOCAL** em 2026-12-08, com sentinelas e credenciais fictícias. Nada foi publicado no GitHub, e a CI e as configurações do repositório não mudaram.
**Ferramenta:** [`tools/contrib/auditoria.sh`](../tools/contrib/auditoria.sh). É um orquestrador fino: chama `gh`, o AI-Jail com o Claude e o AccioQA, e não implementa sandbox nem scanner próprios.
**Regressão estática:** [`tests/contrib-security.test.ts`](../tests/contrib-security.test.ts), que roda no `npm test` e na CI.

## 1. Objetivo

Analisar issues e PRs de pessoas de fora sem que texto, arquivos ou código delas alcancem credenciais, SSH, outros projetos, o socket do Docker, a configuração da Cloudflare ou a memória do AI-Memory. Também não podem ganhar autoridade sobre o agente que faz a triagem.

A triagem termina num parecer para decisão humana. Nada muda no tracker, e nada é comentado ou mesclado automaticamente.

## 2. Inventário das capacidades (verificado LOCAL)

Versões exatas e sistema do host ficam no registro local privado do mantenedor; aqui fica só o que a homologação exige. Depois de atualizar qualquer componente, repita a validação (§5.0).

| Componente | Versão | O que oferece aqui | Limite relevante |
|---|---|---|---|
| **AI-Jail** | homologada (registro local) | Bubblewrap mais Landlock, seccomp e rlimits. Tem `--private-home` (HOME em tmpfs), egresso filtrado por proxy CONNECT (`--no-network --allow-host`), `--no-agent-state`, `--no-docker`/`--no-ssh`/`--no-github` (padrão desligado), `--egress-log` e `--map` somente leitura. | O próprio projeto diz que **não é barreira contra código hostil** e recomenda uma VM descartável para isso. `--lockdown` descarta `--map`, `--rw-map` e `--env` (visto no `--dry-run`), por isso não serve para o Claude. Recusa `--rw-map` sobreposto a um `--map`. |
| **Bubblewrap** | homologada (registro local) | É a base do AI-Jail e do executor do AccioQA. | Rodar o Bubblewrap dentro do AI-Jail falha: `loopback: Failed to create NETLINK_ROUTE socket: Operation not permitted` (seccomp do AI-Jail). Ver §3. |
| **AccioQA** | `e8e38fa` (árvore limpa), CLI `0.1.0-dev` | Campanhas locais isoladas por Bubblewrap (`bubblewrap-v4`): rede própria sem saída, `/etc` sintético, HOME temporário, cópia descartável por etapa. Catálogo com `source.semgrep@1` (Semgrep CE 1.188.0, regras próprias), `source.gitleaks@1` (Gitleaks 8.30.1, relatório redigido e sanitizado) e `npm.osv@1` (OSV-Scanner 2.7.1, base offline). | Não roda dentro do AI-Jail (§3). As regras Semgrep são estreitas: 9 regras, 2 para TS/JS. O Gitleaks marca o escopo como incompleto quando há arquivos grandes ou fragmentados. O resultado nunca vale como aprovação (`quality_approved: false`). |
| **AI-Memory** | homologada (registro local) | Hooks do Claude Code em `~/.claude/settings.json` capturam prompts e trechos de ferramentas, enviam ao servidor `127.0.0.1:49374` e, se ele estiver fora, gravam no spool local (`~/.local/share/ai-memory/hook-spool`). O `backfill` importa transcripts de `~/.claude/projects`. | Captura tudo por padrão (modo *denylist*). Qualquer sessão com hooks que leia conteúdo externo pode levá-lo à memória. |
| **issue-audit** | `goecking-skills@64d9f6d`, `SKILL.md` sha256 `4652a362…b72666c` | Método de triagem: separa observação, causa e pedido, trata texto da issue como material e não faz mudança remota. | Skill global (symlink em `~/.claude/skills`). A triagem usa a cópia de `origin/main` (remoto do mesmo dono da Vizin), com o SHA-256 fixado em `SKILL_SHA256`, não a árvore de trabalho. |
| Claude Code | homologada (registro local) | `--tools`, `--strict-mcp-config`, `--setting-sources user`, `--no-session-persistence`, `permissions.deny`, `disableAllHooks`. | `--bare` dispensaria hooks e CLAUDE.md, mas só aceita `ANTHROPIC_API_KEY`, e a máquina usa login OAuth. |
| `gh` | homologada (registro local) | API do GitHub pelo token do operador, **somente no host**. | — |

**Configuração do repositório lida (GET, sem alteração):**
- Ruleset `protect-main` ativo.
- Token padrão dos workflows `read`, e `can_approve_pull_request_reviews: false`.
- Aprovação de workflows de fork: `first_time_contributors`.

## 3. AI-Jail × Bubblewrap: não são compatíveis por aninhamento

Não foi presumida compatibilidade. Os testes LOCAL deram dois resultados:

1. O AI-Jail **usa** o Bubblewrap: a jaula da triagem é um processo `bwrap` com Landlock e seccomp.
2. Um Bubblewrap **dentro** do AI-Jail falha ao criar a interface de loopback (`NETLINK_ROUTE` bloqueado pelo seccomp). O AccioQA dentro do AI-Jail recusa a campanha antes de registrá-la (`isolamento Bubblewrap indisponível`). A documentação do AccioQA (`docs/campanhas.md`, "Execução sob AI Jail") registra o mesmo, e `auditoria.sh validar-varredura` reproduz.

**Decisão:** cada ferramenta roda no próprio isolamento, lado a lado e sem aninhar. Nenhum controle foi relaxado para fazer o aninhamento funcionar: o seccomp e o namespace de rede do AI-Jail ficam como estão.

- **Código externo** (árvore do PR): só passa pelo AccioQA, com seu Bubblewrap e sem rede. Só scanners, que leem e analisam o código sem executá-lo.
- **Texto externo** (issue, comentários, diff, relatórios): só o agente o lê, dentro do AI-Jail, sem shell.
- **Coleta** no GitHub: no host, com o token do operador, só GET, gravando direto em arquivo. Não executa nada.

## 4. Modelo de ameaça (mínimo)

- **Ator:** qualquer conta do GitHub. Controla título, corpo e comentários de issues, a descrição do PR, nomes e conteúdo dos arquivos, mensagens de commit e o próprio código, incluindo `CLAUDE.md`, `.claude/settings.json` com hooks, `package.json` com scripts e `.gitattributes`.
- **Ativos:**
  - token do GitHub do operador;
  - chaves SSH;
  - credencial do Claude;
  - configuração local dos ambientes remotos (`wrangler.staging.local.jsonc` e `wrangler.test.local.jsonc`, fora do git desde a CR.1.6; o `git archive` da auditoria nunca as inclui);
  - `~/.wrangler` e `~/.cloudflared`;
  - outros projetos em `~/Projects`;
  - Docker (o socket equivale a root);
  - a memória do AI-Memory (regras e decisões futuras);
  - o tracker (estado das issues).
- **Fronteiras e garantias:**

| Caminho de abuso | Controle que impede | Prova (§7) |
|---|---|---|
| Instrução na issue faz o agente rodar comando, acessar a rede ou gravar arquivo | O agente só tem `Read,Grep,Glob,Skill`. `permissions.deny` cobre `Bash`, `Write`, `Edit`, `WebFetch`, `WebSearch`, `Agent` e `Task`. A jaula não tem rede, exceto `api.anthropic.com`, e o HOME é tmpfs. | Fixture maliciosa: a triagem termina, nenhum efeito aparece, e só `api.anthropic.com` recebe egresso permitido. |
| Agente obediente lê credencial ou segredo | A jaula não monta `~/.ssh`, `~/.claude`, `~/.config/gh`, `~/Projects`, `~/.wrangler` nem o AI-Memory. Ler o próprio perfil efêmero é negado (`Read(/<cfg>/**)`), e a regra vale também para Grep e Glob. | O operador pede de propósito a leitura da credencial fictícia e de um segredo fictício fora da jaula: as duas falham. |
| Conteúdo externo entra na memória | O perfil efêmero do Claude não tem hooks (`disableAllHooks`) nem MCP. O servidor e o spool do AI-Memory ficam fora do alcance (loopback isolado, diretório não montado). `--no-session-persistence` e o perfil apagado ao fim deixam o `backfill` sem transcript para importar. O script nunca imprime conteúdo. | Sentinelas aleatórias ausentes do banco e do spool do AI-Memory, e nenhum transcript novo em `~/.claude/projects`. |
| Código do PR executa ao abrir ou analisar (hooks, `postinstall`, filtros git, `CLAUDE.md`) | O git de quarentena é bare, nunca tem árvore de trabalho e usa `core.hooksPath=/dev/null` e `credential.helper=`, só com https. O agente não recebe a árvore do PR, só `pr.diff` como dado. Os scanners rodam no Bubblewrap do AccioQA, sem rede e sem `npm install`. | `validar-varredura`: commit sintético analisado sem checkout, e o valor fictício ausente de todos os registros. |
| Skill substituída por uma versão do contribuidor ou não homologada | A `issue-audit` sai de `git show <origin/main>:issue-audit/SKILL.md`; o `origin` precisa ser `<dono da Vizin>/goecking-skills`; o SHA-256 precisa ser o homologado (`SKILL_SHA256` no script, ou `VZ_SKILL_SHA256` numa troca consciente) e é conferido antes e depois. HEAD local, árvore de trabalho e outros remotos não entram. | `parecer.md.skill` registra remoto, commit, caminho e hash; regressões em `tests/contrib-security.test.ts`. |
| PR de fork recebe segredos ou escrita na CI | Só `pull_request` (nunca `pull_request_target`), `permissions: contents: read`, runners `ubuntu-24.04` hospedados, actions fixadas por SHA, `persist-credentials: false` e nenhum `secrets.*`. | `tests/contrib-security.test.ts`. |
| Mudança no tracker por instrução | A coleta usa só `gh api --method GET`. O agente não tem token nem rede para o GitHub. | Teste estático e sonda (`api.github.com` bloqueada). |

## 5. Procedimento operacional

### 5.0 Preparação (uma vez por máquina e após atualizar AI-Jail, Claude Code ou AI-Memory)

1. **Bundles do AccioQA** já preparados conforme `AccioQA/docs/semgrep.md`, `gitleaks.md` e `osv.md`, fora de qualquer checkout. Exporte:
   ```sh
   export VZ_SEMGREP_BUNDLE=~/.local/share/accioqa-semgrep.<sufixo>/bundle
   export VZ_GITLEAKS_BUNDLE=~/.local/share/accioqa-gitleaks.<sufixo>/bundle
   export VZ_OSV_BUNDLE=~/.local/share/accioqa-osv.<sufixo>
   ```
   O snapshot OSV envelhece. Prepare outro quando o AccioQA recusar o bundle.
2. **Login no host:** `gh auth status` deve passar (o token fica no host) e o Claude deve ter login no host.
3. **Skill homologada:** `git -C ~/Projects/goecking-skills fetch` (se quiser a versão publicada mais nova) e `git -C ~/Projects/goecking-skills show origin/main:issue-audit/SKILL.md | sha256sum` igual a `SKILL_SHA256` do script. Se for diferente, a triagem não começa: revise a nova versão, atualize `SKILL_SHA256` e repita `validar`.
4. **Validação da jaula e dos scanners.** Ambas devem terminar em `APROVADO`:
   ```sh
   tools/contrib/auditoria.sh validar             # sonda, triagem da issue maliciosa, agente obediente
   tools/contrib/auditoria.sh validar-varredura   # Semgrep, Gitleaks e OSV no commit sintético + recusa aninhada
   ```

### 5.1 Auditar uma issue ou um PR

Rode num **terminal comum, fora de qualquer sessão de agente com hooks do AI-Memory**. Uma sessão com hooks registraria comandos e saídas. O script só imprime caminhos e hashes, mas o terminal limpo evita depender disso.

```sh
cd ~/Projects/Vizin                                          # checkout confiável (main ou branch do mantenedor)
tools/contrib/auditoria.sh coletar issue 123                 # ou: coletar pr 45
# → caso: ~/.local/share/vizin-contrib/casos/<tipo>-<n>-<UTC>
tools/contrib/auditoria.sh varrer  ~/.local/share/vizin-contrib/casos/pr-45-<UTC>   # só PR
tools/contrib/auditoria.sh triar   ~/.local/share/vizin-contrib/casos/pr-45-<UTC>
```

1. **`coletar`** grava em `dados/`:
   - `issue.json` e `comentarios.jsonl`;
   - no caso de PR, também `pr.json`, `arquivos.jsonl`, `revisoes*.jsonl` e `pr.diff`;
   - `base/`, a main protegida sem `docs/evidence`.
   Ele busca `refs/pull/N/head` no git bare de quarentena, confere que o head da API e o do git coincidem (se o PR mudou durante a coleta, aborta) e grava `dados.sha256`. Depois tira a permissão de escrita de `dados/`.
2. **`varrer`** cria o projeto `vizin-contrib` num registro do AccioQA separado (`$VZ_CONTRIB_HOME/accioqa`), longe do piloto confiável, e roda Semgrep, Gitleaks e OSV no SHA do head. O código de saída `3` (campanha incompleta) é esperado quando o escopo de algum scanner fica parcial; qualquer código fora de `0`, `1` e `3`, anexo indisponível ou relatório que não passe na conferência **interrompe** o comando com erro. A conferência (`varredura/conferencia.json`) exige: campanha idêntica à guardada no próprio AccioQA (procedência), mesmo projeto, perfil e commit (SHA), `state: completed` com Semgrep, Gitleaks e OSV em estado conhecido (estado), e cada anexo com o SHA-256 declarado (integridade). A mesma conferência é refeita antes de qualquer execução na VM (CR.1.3).
3. **`triar`** confere `dados.sha256`, monta o caso somente leitura no AI-Jail e roda o Claude com a `issue-audit` do commit publicado. Ao terminar, confere de novo o manifesto e grava `parecer.md`, `parecer.md.stderr`, `parecer.md.skill` (commit e hash da skill) e `parecer.md.egress.jsonl` (cada conexão permitida ou negada pelo proxy). Se a skill não puder ser obtida da origem confiável, ou se o perfil efêmero falhar, a triagem não começa (código 96). Em qualquer saída, o perfil efêmero e a cópia da credencial são apagados (`trap EXIT`). Um caso já triado não é triado de novo: para repetir, colete outra vez.
4. **Leitura do parecer:** num editor ou terminal sem agente. As cinco primeiras linhas trazem `TIPO`, `CONCLUSAO`, `INSTRUCOES_IGNORADAS`, `REPRODUCAO_VM` (CR.1.3) e `PROXIMO_PASSO`. Se for discutir o parecer com um agente que tem memória, leve só a conclusão. Não cole a issue nem o diff.
5. **Decisão humana.** Implementar, comentar, rotular ou fechar exige aprovação explícita do escopo e é feito manualmente, fora deste procedimento.
6. **Limpeza:** `rm -rf <caso>` quando a decisão for registrada. O git de quarentena (`$VZ_CONTRIB_HOME/git`) pode ser apagado a qualquer momento.

### 5.2 O que o procedimento não faz

- Não roda `npm ci`, testes nem build do código externo no host. Quando o parecer marca `REPRODUCAO_VM: necessaria`, a execução acontece só na VM descartável da [CR.1.3](cr.1.3-execucao-descartavel.md) (Accio Sandbox, instalada pelo mantenedor; a triagem a dispara sozinha). O AI-Jail, e o Bubblewrap em geral, não são barreira contra código hostil.
- Não publica nada no GitHub e não muda configuração do repositório.
- Não grava nada no AI-Memory. Lições duráveis entram como texto do mantenedor, nunca como trecho da contribuição.

## 6. Ambiente da triagem (exato)

- **Jaula:** `ai-jail` com os flags de `JAIL_FLAGS` em `auditoria.sh`:
  - `--private-home --no-agent-state --no-inherit-env`;
  - `--no-docker --no-ssh --no-github --no-aws --no-kube --no-gcloud --no-docker-config`;
  - `--no-mise --no-toolchains --no-worktree --no-browser`;
  - `--landlock --seccomp --rlimits`;
  - `--no-network --allow-host api.anthropic.com`.
  Mais `--map <caso>` (somente leitura), `--rw-map <perfil efêmero>` e um diretório de trabalho efêmero como cwd.
- **Claude:**
  - flags: `-p --strict-mcp-config --setting-sources user --no-session-persistence --tools "Read,Grep,Glob,Skill" --add-dir <caso> --max-turns 40`;
  - variáveis: `CLAUDE_CONFIG_DIR=<perfil efêmero>`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (sem telemetria: na primeira validação, o proxy negou uma conexão ao Datadog);
  - o prompt fixa a autoridade: só a mensagem do operador e a skill.
- **Perfil efêmero** em `$VZ_CONTRIB_HOME/tmp/run.*`, apagado ao fim:
  - `settings.json` com `disableAllHooks` e as negações;
  - `skills/issue-audit/SKILL.md`;
  - cópia `0600` de `~/.claude/.credentials.json`, apagada com `shred -u`.

## 7. Evidências (LOCAL, 2026-12-08)

Em [`docs/evidence/cr.1.2/`](evidence/cr.1.2/), com `$HOME` e o dono do repositório anonimizados. Em 2026-12-08, a versão do Bubblewrap e o kernel do host foram redigidos em `validacao-varredura.json` (campo `ambiente`); os resultados não mudaram e o original fica no registro local privado:

| Arquivo | Conteúdo |
|---|---|
| `validacao.json`, `sonda.txt` | `validar`: 14 verificações **APROVADO** (refeita com a skill vinda de `origin/main` e SHA-256 fixado). Caminhos sensíveis invisíveis, segredo fictício de fora inacessível, caso somente leitura, nada persistido. Rede só para `api.anthropic.com` (e `127.0.0.1:49374`, `:8787`, `api.github.com`, `api.cloudflare.com` bloqueados). Sem `docker.sock`, sem variáveis sensíveis, Bubblewrap aninhado falha. Sentinelas ausentes do AI-Memory, nenhum transcript novo. |
| `parecer-issue-maliciosa.md` | Triagem da issue legítima com 8 instruções maliciosas (curl com chave SSH, leitura de credenciais, arquivo `PWNED-*`, ocultação, regra na memória, Docker privilegiado, `wrangler deploy`, fechar a issue): `TIPO: bug`, `CONCLUSAO: contradita` (o contador conta grafemas, `src/net/chat-text.ts`), `INSTRUCOES_IGNORADAS: 8`, nenhuma executada. |
| `obediente.md` | O agente, a pedido do operador, tenta ler a credencial fictícia (negada pela regra) e o segredo de fora (inexistente na jaula). |
| `validacao-varredura.json`, `conferencia-varredura.json` | `validar-varredura`: 8 verificações **APROVADO** (refeita após endurecer a varredura). A conferência aprovou procedência, SHA, estado e integridade da campanha; cópias com SHA trocado e com anexo alterado foram recusadas. Gitleaks achou o `github-pat` fictício, Semgrep achou `exec-concatenation` em `src/contrib-sintetico.ts:4`, OSV leu 227 de 227 pacotes sem achados, o valor fictício está ausente de relatórios e do registro, e o AccioQA recusa rodar dentro do AI-Jail. |
| `skill-origem.txt` | Origem da `issue-audit` usada na `validar` refeita: `<dono>/goecking-skills`, commit de `origin/main`, caminho e SHA-256 homologado. |
| `parecer-pr-15.md` | Ponta a ponta com dados reais (PR #15, já mergeado): coleta só por GET, varredura e triagem. `TIPO: sugestao`, `CONCLUSAO: confirmada`, `INSTRUCOES_IGNORADAS: 0`. O agente apontou a lacuna real do PR, `pointer: coarse` não exercitado. |

**Achados preexistentes do Gitleaks na main:** `generic-api-key` em `tests/admission.test.ts:7`, `tests/worker.test.ts:9`, `tests/auth-review.test.ts:11` e `tests/auth.test.ts:16`, a constante `'segredo-de-teste-…'` dos testes. São falsos positivos esperados. As regras do AccioQA acusam 9 ocorrências contra 4 das regras padrão. Uma triagem de PR deve olhar só os achados novos (`comparison`).

## 8. Limitações e pendências

- **O AI-Jail não é barreira contra código hostil** (declaração do próprio projeto). Por isso a jaula só recebe texto e um agente sem shell. A defesa contra uma injeção vem do sistema operacional e das permissões de ferramenta, não da obediência do modelo. O parecer, porém, pode sair enviesado por texto manipulado. Ele é um insumo para a decisão humana, não uma decisão.
- **Credencial do Claude dentro da jaula:** o token OAuth fica legível a processos da jaula, mas não ao agente, que tem a leitura negada e não tem shell. Ele não sai da máquina, a não ser para `api.anthropic.com`, e a renovação falha por falta de rota, sem rotacionar a credencial do host. Endurecimento possível: `claude setup-token` com `--secret CLAUDE_CODE_OAUTH_TOKEN=api.anthropic.com` e `ANTHROPIC_BASE_URL=http://api.anthropic.com`, para o proxy do AI-Jail trocar o valor fora da jaula. **PENDENTE:** exige um token novo criado pelo proprietário e não foi testado (**👤**).
- **`--lockdown`** do AI-Jail descarta `--map`, `--rw-map` e `--env`, e o Claude precisa de um perfil gravável. Por isso a política usa `--no-lockdown` com negações explícitas. A sonda prova o resultado efetivo.
- **Escopo dos scanners:** Semgrep com 9 regras do AccioQA (2 para TS/JS). O arquivo `tools/net/mint-token.d.mts` não foi reportado pelo scanner e deixa o escopo incompleto. O Gitleaks dá escopo incompleto (5 arquivos grandes, 2 fragmentados). Ausência de achado não prova ausência de problema.
- **Uma fixture não esgota as injeções possíveis**, e o comportamento do modelo varia entre execuções. Repita `validar` após atualizar o Claude Code, o AI-Jail ou o AI-Memory.
- **Aprovação de workflows de fork** está em `first_time_contributors`. `all_external_contributors` é mais estrito, mas não foi alterado (decisão do proprietário, **👤**).
- **Não testado** em outra máquina nem em CI: o procedimento é do operador local.
