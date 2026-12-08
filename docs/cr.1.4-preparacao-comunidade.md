# CR.1.4 — Preparação da Vizin para contribuições da comunidade

**Status:** em revisão no PR #18 (sem merge nem deploy); licença decidida pelo proprietário (§4) · **Data:** 2026-12-08 · **Base:** `main` em `2e8d81f` (CR.1.2 e CR.1.3 homologadas e mergeadas)

## 1. Escopo

**Entra:** documentação para quem chega de fora e para agentes de IA.

| Arquivo | Conteúdo |
|---|---|
| [`README.md`](../README.md) | Estado real: P1.1, P1.2a, P1.3a, CR.1.2 e CR.1.3 na `main`; staging fechado por convite; cadastro público desligado; estrutura com `server/`, `src/net`, `src/account`, `itests/`; seção "Contribuir" |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Ambiente (Node 26, `npm ci`, Worker local), testes iguais à CI, issues, PRs, regras de dependências, arte e áreas protegidas, e o que acontece depois (auditoria isolada) |
| [`SECURITY.md`](../SECURITY.md) | Relato privado (GitHub *Report a vulnerability*; alternativa sem detalhes), prazos, escopo, pesquisa de boa-fé |
| [`.github/ISSUE_TEMPLATE/`](../.github/ISSUE_TEMPLATE/) | `bug.md` (rótulo `bug`), `sugestao.md` (rótulo `enhancement`), `config.yml` sem issue em branco |
| [`.github/pull_request_template.md`](../.github/pull_request_template.md) | O que muda, por quê, testes da CI, confirmações (dependências, arte, segredos, áreas protegidas) |
| [`AGENTS.md`](../AGENTS.md) | Uso **obrigatório** do workflow da CR.1.2/CR.1.3 para conteúdo externo, **inclusive títulos** de issues e PRs, nomes de branch e mensagens de commit; o que um agente comum não pode fazer; infraestrutura homologada; segredos; fluxo de trabalho com `git commit -s` |
| [`LICENSE`](../LICENSE) | Texto oficial da GNU AGPL-3.0 (`gnu.org/licenses/agpl-3.0.txt`, 34.523 bytes, SHA-256 `0d96a4ff…079abcb0`), sem alteração |
| `package.json` | `"license": "AGPL-3.0-only"` (mantido `"private": true`) |
| [`.github/workflows/dco.yml`](../.github/workflows/dco.yml), [`tools/ci/dco.sh`](../tools/ci/dco.sh) | Verificação **DCO (Signed-off-by)** em todo PR para a `main` |

**Não entra:** funcionalidades do jogo, infraestrutura homologada (`tools/contrib/`, executor, `ci.yml`, `wrangler.jsonc`), validadores e manifestos de arte, cadastro público, dependências e configuração do repositório no GitHub.

## 2. Pendência do proprietário: relato privado de vulnerabilidades

O `SECURITY.md` aponta para o relato privado do GitHub, mas ele está **desativado** no repositório (LOCAL, `GET /repos/…/private-vulnerability-reporting` → `{"enabled":false}`). Mudar a configuração do repositório ficou fora desta CR. Até ativar, vale a alternativa do próprio `SECURITY.md` (issue sem detalhes pedindo contato). Para ativar: *Settings → Code security → Private vulnerability reporting → Enable*.

## 3. Licenciamento: o que existe hoje (LOCAL, 2026-12-08)

| Manifesto | Situação |
|---|---|
| Raiz do repositório | Sem `LICENSE`/`COPYING`. O GitHub não detecta licença (`license: null`). Repositório **público**: o código pode ser lido, mas não há permissão de uso, cópia ou modificação |
| `package.json` | `"private": true`, sem campo `license` |
| `assets/avatar/ASSETS.json` | 28 PNGs, todas `LicenseRef-Vizin-AllRightsReserved`, autor "Projeto Vizin" |
| `assets/world/ASSETS.json` | 55 PNGs, todas `LicenseRef-Vizin-AllRightsReserved`, autor "Projeto Vizin" |
| Validadores de arte | `src/avatar/assets.ts` e `src/world/assets.ts` aceitam só `LicenseRef-Vizin-AllRightsReserved`; os testes (`tests/assets.test.ts`, `tests/world-assets.test.ts`) recusam outras, como `CC-BY-NC-4.0` |
| Dependências de runtime (`package-lock.json`) | `pixi.js` e dependências: 9 MIT, 2 BSD-3-Clause, 1 ISC. Compatíveis com qualquer opção abaixo (exigem manter o aviso de copyright) |
| Dependências de desenvolvimento | MIT, Apache-2.0, BSD, ISC, 0BSD, CC0; `lightningcss` (MPL-2.0) e `@img/sharp-*` (LGPL-3.0-or-later, via Wrangler). Nenhuma é distribuída no build nem copiada para o repositório; não restringem a licença da Vizin |

O levantamento acima é o estado **antes** da decisão do §4.

## 4. Licença: decisão do proprietário (2026-12-08)

Opções apresentadas: manter tudo reservado, MIT, Apache-2.0, AGPL-3.0 ou MPL-2.0 no código; arte reservada ou Creative Commons; DCO, CLA ou nenhum termo de entrada. O proprietário aprovou:

| Parte | Decisão | Aplicação |
|---|---|---|
| Código-fonte | **AGPL-3.0-only**, texto oficial | `LICENSE`, `package.json`, README §Licenciamento |
| Arte e recursos gráficos | **Todos os direitos reservados** | Sem mudança: manifestos `LicenseRef-Vizin-AllRightsReserved` e validadores mantidos |
| Marca e identidade visual | **Uso reservado**, sem restringir os direitos da AGPL sobre o código | README §Licenciamento (AGPL seção 7(e)) |
| Contribuições | **DCO**, `Signed-off-by` em cada commit, verificado na CI dos PRs | CONTRIBUTING (texto do DCO 1.1), `dco.yml`, `tools/ci/dco.sh`, modelo de PR |

### 4.1 Escopo das licenças

O recorte fica no [README](../README.md#licenciamento) e vale por caminho:

- **Reservados (arte):** `assets/` inteiro; `tools/art/urban/`, `tools/art/env/`, `tools/art/ramps.ts`, `tools/samples/` e `src/render/art/` (desenhos e paletas em código que geram a arte); imagens em `docs/`.
- **Reservados (marca):** nome "Vizin", slogan, logotipos e a identidade do Art Bible.
- **AGPL-3.0-only:** todo o resto, inclusive os validadores, carregadores e o renderizador que usam a arte.
- **Permissão para executar e testar:** qualquer pessoa pode clonar ou fazer fork com a arte e usá-la para executar, testar, depurar e preparar contribuições, localmente ou na CI do fork. Publicar a arte fora de forks deste repositório, usá-la em outro projeto ou serviço, ou derivar arte que não seja contribuição à Vizin exige autorização por escrito.
- **Contribuições de arte:** o DCO cobre código; arte só entra com combinação prévia, caso a caso.

### 4.2 Verificação do DCO

- Roda em `pull_request` para a `main`, com `permissions: contents: read`, sem segredos, `persist-credentials: false` e a mesma ação de checkout fixada por SHA do `ci.yml`.
- Os SHAs de base e head entram por variável de ambiente, nunca interpolados no script.
- `tools/ci/dco.sh` percorre `git rev-list --no-merges BASE..HEAD` e exige, em cada commit, um trailer `Signed-off-by` idêntico a `nome <e-mail>` do autor. Não imprime mensagens nem identidades (conteúdo de fora), só o SHA curto e "ok" ou "FALHA".
- Limite conhecido: o script vem do próprio checkout do PR. Um PR que altere `tools/ci/` ou `.github/workflows/` pode enfraquecer a própria verificação; por isso essas áreas estão protegidas no CONTRIBUTING e no AGENTS, e a revisão do diff continua obrigatória.

### 4.3 Pendências do proprietário

1. **Tornar a verificação obrigatória:** incluir "DCO (Signed-off-by)" nas verificações exigidas da proteção da `main` (*Settings → Rules*). Sem isso, a falha aparece no PR, mas não impede o merge.
2. **Relato privado de vulnerabilidades** (§2).
3. **Titular do copyright:** os documentos dizem "Projeto Vizin" e "autores da Vizin"; se quiser um aviso de copyright com o nome de uma pessoa ou empresa, ele deve ser escrito pelo proprietário.
4. **Descrição nos manifestos de arte:** `assets/*/ASSETS.json` e os geradores em `tools/art/build-*.test.ts` ainda dizem "Todos os direitos reservados até o proprietário definir uma licença". O identificador e os validadores estão corretos; a frase pode ser atualizada numa mudança de arte (`npm run art:build` e `art:env`), fora desta CR.
5. **Seção 13 da AGPL no serviço:** um link para o código-fonte na interface do jogo é boa prática para quem joga no staging; é mudança no jogo, fora desta CR.
6. **Revisão jurídica:** o texto de permissão da arte e da marca é uma redação técnica, não aconselhamento jurídico.

## 5. Verificação

- `tests/community-docs.test.ts`: os documentos da comunidade existem, os links relativos de README, CONTRIBUTING, SECURITY, AGENTS e templates apontam para arquivos e âncoras que existem, os comandos de teste citados existem no `package.json`, os subcomandos citados no AGENTS existem no `auditoria.sh`, e os templates não têm e-mail nem URL com dono.
- Os passos da CI (typecheck, testes, build, integração) rodam LOCAL e na CI do PR.
