# CR.1.4 — Preparação da Vizin para contribuições da comunidade

**Status:** em revisão (PR exclusivo; sem merge nem deploy) · **Data:** 2026-12-08 · **Base:** `main` em `2e8d81f` (CR.1.2 e CR.1.3 homologadas e mergeadas)

## 1. Escopo

**Entra:** documentação para quem chega de fora e para agentes de IA.

| Arquivo | Conteúdo |
|---|---|
| [`README.md`](../README.md) | Estado real: P1.1, P1.2a, P1.3a, CR.1.2 e CR.1.3 na `main`; staging fechado por convite; cadastro público desligado; estrutura com `server/`, `src/net`, `src/account`, `itests/`; seção "Contribuir" |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Ambiente (Node 26, `npm ci`, Worker local), testes iguais à CI, issues, PRs, regras de dependências, arte e áreas protegidas, e o que acontece depois (auditoria isolada) |
| [`SECURITY.md`](../SECURITY.md) | Relato privado (GitHub *Report a vulnerability*; alternativa sem detalhes), prazos, escopo, pesquisa de boa-fé |
| [`.github/ISSUE_TEMPLATE/`](../.github/ISSUE_TEMPLATE/) | `bug.md` (rótulo `bug`), `sugestao.md` (rótulo `enhancement`), `config.yml` sem issue em branco |
| [`.github/pull_request_template.md`](../.github/pull_request_template.md) | O que muda, por quê, testes da CI, confirmações (dependências, arte, segredos, áreas protegidas) |
| [`AGENTS.md`](../AGENTS.md) | Uso **obrigatório** do workflow da CR.1.2/CR.1.3 para conteúdo externo; o que um agente comum não pode fazer; infraestrutura homologada; segredos; fluxo de trabalho |

**Não entra:** funcionalidades do jogo, infraestrutura homologada (`tools/contrib/`, executor, CI, `wrangler.jsonc`), cadastro público, dependências, configuração do repositório no GitHub e a escolha da licença (§4).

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

Sem licença, uma contribuição externa também não vem com permissão explícita do autor para o projeto usá-la. Por isso o `CONTRIBUTING.md` avisa que PRs de código ou arte podem esperar a decisão.

## 4. Licença: opções para decisão do proprietário

Nada foi aplicado. É uma comparação técnica, não aconselhamento jurídico. Código, arte e marca podem ter licenças diferentes; a decisão pode separar os três.

### 4.1 Código

| Opção | O que permite | Prós | Contras |
|---|---|---|---|
| **A. Manter todos os direitos reservados** | Ler (o repositório é público); nada mais | Nenhuma mudança; máxima reserva | Contribuir fica juridicamente ambíguo; forks e reuso não são permitidos; afasta contribuidores |
| **B. MIT** | Qualquer uso, inclusive fechado, mantendo o aviso | Simples, conhecida, mesma das dependências de runtime | Alguém pode publicar um clone comercial fechado do servidor |
| **C. Apache-2.0** | Como a MIT, com concessão explícita de patentes e arquivo `NOTICE` | Proteção de patentes para quem usa e contribui | Um pouco mais burocrática; mesmo risco de clone fechado |
| **D. AGPL-3.0** | Uso e modificação, mas quem roda uma versão modificada como serviço precisa publicar o código | Evita clones fechados de um jogo online; contribuições voltam ao projeto | Afasta parte de empresas e contribuidores; relicenciar depois exige permissão de todos os autores (ou CLA) |
| **E. MPL-2.0** | Copyleft por arquivo: arquivos modificados ficam abertos, o resto pode ser fechado | Meio-termo | Não cobre uso em rede como a AGPL; menos comum em jogos |

### 4.2 Arte (`assets/`) e identidade

| Opção | Efeito |
|---|---|
| **Manter `AllRightsReserved`** (atual) | A arte, a paleta e a identidade continuam exclusivas, mesmo com o código aberto. Nenhuma mudança nos validadores |
| **CC BY-NC-ND 4.0** | Permite compartilhar a arte com crédito, sem uso comercial e sem modificação |
| **CC BY-SA 4.0** ou **CC BY 4.0** | Permite remix e uso comercial; adequado se o objetivo for arte comunitária |

O **nome e a marca "Vizin"** não são cobertos por licenças de direito autoral. Uma licença aberta no código não autoriza usar o nome; isso pode ser dito no README.

### 4.3 Entrada de contribuições

| Opção | Efeito |
|---|---|
| **DCO** (`Signed-off-by` em cada commit) | O autor declara que pode contribuir sob a licença do projeto. Leve; exige só `git commit -s` |
| **CLA** | O autor concede ao projeto direitos amplos, inclusive de relicenciar. Útil com AGPL se houver plano de licença comercial; mais atrito |
| **Nenhum** (*inbound = outbound*) | A contribuição entra sob a mesma licença do projeto, por convenção do GitHub. Funciona melhor com licença permissiva |

### 4.4 Recomendação

Para um jogo online que quer receber contribuições sem permitir clones fechados do servidor: **código AGPL-3.0-only**, **arte mantida em `AllRightsReserved`** e **DCO** nos commits. Se a prioridade for o máximo de adoção e o mínimo de atrito: **MIT** no código, arte reservada e sem DCO. Nos dois casos, a arte continua reservada, e os validadores e testes não mudam.

### 4.5 O que muda quando a decisão for tomada (outra CR)

- `LICENSE` na raiz (e `NOTICE`, se Apache-2.0);
- `"license"` no `package.json` (ex.: `"AGPL-3.0-only"`), mantendo `"private": true` para não publicar no npm;
- README (seção de licenciamento), `CONTRIBUTING.md` (DCO ou CLA) e, se usar DCO, uma verificação de `Signed-off-by` no PR;
- só se a arte mudar de licença: `licenses` nos dois `ASSETS.json`, a lista aceita em `src/avatar/assets.ts` e `src/world/assets.ts`, e os testes correspondentes.

## 5. Verificação

- `tests/community-docs.test.ts`: os documentos da comunidade existem, os links relativos de README, CONTRIBUTING, SECURITY, AGENTS e templates apontam para arquivos e âncoras que existem, os comandos de teste citados existem no `package.json`, os subcomandos citados no AGENTS existem no `auditoria.sh`, e os templates não têm e-mail nem URL com dono.
- Os passos da CI (typecheck, testes, build, integração) rodam LOCAL e na CI do PR.
