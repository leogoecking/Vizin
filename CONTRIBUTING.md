# Contribuindo com a Vizin

Obrigado pelo interesse! A Vizin é um protótipo em desenvolvimento, mantido por uma pessoa. Este guia explica como rodar o projeto, como relatar problemas e o que acontece com o seu PR.

> **Vulnerabilidade de segurança?** Não abra issue pública. Siga o [SECURITY.md](SECURITY.md).

## Antes de começar

- **Licença:** o código é [AGPL-3.0-only](LICENSE); a arte e os recursos gráficos têm todos os direitos reservados; a marca e a identidade visual têm uso reservado. O recorte exato está em [Licenciamento](README.md#licenciamento). Você pode usar a arte existente para executar, testar e preparar contribuições, localmente ou na CI do seu fork.
- **DCO:** todo commit precisa de `Signed-off-by` (veja [abaixo](#certificado-de-origem-do-desenvolvedor-dco)). A CI confere.
- **Escopo:** o trabalho segue o [roadmap](docs/roadmap.md). Para mudanças grandes, novas funcionalidades ou novas dependências, abra uma issue de sugestão antes e espere a resposta. Assim ninguém perde trabalho.
- **Convivência:** trate todo mundo com respeito. Comentários ofensivos, assédio ou spam são removidos.

## Ambiente de desenvolvimento

Requer **Node.js 26** ou superior e npm.

```bash
npm ci                 # instala exatamente o package-lock.json
npm run dev            # cliente em http://localhost:5173 (modo offline)
```

Para o multiplayer local (Worker + sala + D1 no runtime local da Cloudflare, sem conta Cloudflare):

```bash
cp .dev.vars.example .dev.vars      # troque os segredos pelos gerados no próprio arquivo
npx wrangler d1 migrations apply DB --local
npm run dev:worker                  # http://127.0.0.1:8787
```

Detalhes: [P1.0 §2](docs/p1.0-multiplayer-poc.md#2-como-executar) e [P1.2a §9](docs/p1.2a-identidade-acesso.md#9-operação). Nunca use segredos reais em `.dev.vars` nem os envie em commits.

## Testes

São os mesmos passos da CI (`.github/workflows/ci.yml`). Rode antes de abrir o PR:

```bash
npm run typecheck          # cliente e server/
npm test                   # testes unitários (tests/)
npm run build              # build de produção
npm run test:integration   # Worker + sala + D1 no runtime local (itests/)
```

- Correção de bug vem com um teste que falha antes e passa depois.
- Mudança de comportamento atualiza os testes e a documentação da fase em `docs/`.
- Os testes E2E com navegador (`npm run net:e2e*`) e as medições (`npm run bench`, `net:*`) são opcionais para contribuidores; cite no PR se rodou.

## Relatando problemas (issues)

Use os modelos ao abrir uma issue:

- **Bug:** o que você fez, o que esperava, o que aconteceu, navegador e sistema, e como reproduzir. Captura de tela ajuda; vídeo e arquivos executáveis não são abertos.
- **Sugestão:** o problema ou desejo por trás da ideia, antes da solução.

Procure antes se já existe uma issue parecida. Não cole tokens, cookies, senhas, links de convite nem dados pessoais (seus ou de outras pessoas).

## Enviando um pull request

1. Faça um fork e crie um branch a partir da `main`.
2. Mantenha o PR **pequeno e focado** em um assunto. Refatorações amplas, mudanças de arte ou de infraestrutura precisam de issue aprovada antes.
3. **Sem novas dependências** sem discussão prévia: o `package-lock.json` não deve mudar à toa. PRs que mudam dependências não conseguem ser reproduzidos no ambiente de auditoria offline e demoram mais.
4. **Arte:** veja [Arte e identidade](#arte-e-identidade). PRs de arte sem combinação prévia são fechados.
5. **Não mexa** nos arquivos `wrangler*.jsonc`, nos fluxos de CI, em `tools/contrib/` (auditoria de contribuições) ou em configurações de segurança sem combinar antes. Esses PRs são recusados sem discussão prévia.
6. Preencha o modelo do PR: o que muda, por quê, como testou e o que ficou de fora.
7. Commits em português ou inglês, com mensagem que diga o que muda (`fix(chat): …`, `feat(avatar): …`), **assinados com `git commit -s`**.

### Certificado de Origem do Desenvolvedor (DCO)

Cada commit do PR precisa terminar com uma linha `Signed-off-by` com **o mesmo nome e e-mail do autor do commit**:

```
Signed-off-by: Seu Nome <seu-email@exemplo.com>
```

Ela é adicionada sozinha com `git commit -s`. Com ela, você declara que concorda com o texto abaixo para aquela contribuição, que entra no projeto sob a [AGPL-3.0-only](LICENSE). O e-mail fica público no histórico do git; se preferir, use o endereço `noreply` que o GitHub oferece em *Settings → Emails*.

A verificação **DCO (Signed-off-by)** da CI falha se algum commit do PR (exceto merges) não tiver a linha igual ao autor. Para corrigir os commits de um PR:

```bash
git rebase --signoff origin/main
git push --force-with-lease
```

Texto do DCO 1.1 (de <https://developercertificate.org/>, reproduzido sem alteração):

```
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

### Arte e identidade

A arte e os recursos gráficos ([lista exata](README.md#licenciamento)) têm todos os direitos reservados, e a marca e a identidade visual têm uso reservado. O DCO cobre código, não arte. Por isso:

- **Não** envie PR que mude ou acrescente imagens, paletas, salas ou os desenhos em código (`tools/art/urban/`, `tools/art/env/`, `src/render/art/` etc.) sem combinar antes numa issue. Os termos de uma contribuição de arte são definidos caso a caso, por escrito.
- Toda arte da Vizin é original, desenhada para o projeto, com origem e licença no `ASSETS.json` correspondente (a CI confere). Nada de sprites, fontes, texturas ou áudio de terceiros. A direção está no [Art Bible](docs/art-bible.md).
- Bugs de arte (pixel errado, camada fora do lugar) são bem-vindos como **issue**, com captura de tela.
- Usar a arte existente para executar e testar o projeto, no seu clone ou fork, é permitido.

### O que acontece depois

Por segurança, contribuições de fora passam por um processo de auditoria antes de qualquer decisão ([CR.1.2](docs/cr.1.2-contribuicoes-externas.md) e [CR.1.3](docs/cr.1.3-execucao-descartavel.md)):

- o texto, o diff e o código são analisados em quarentena, com varredura automática de segredos, dependências vulneráveis e padrões perigosos;
- quando é preciso executar o código (testes, build, script de reprodução), isso acontece só numa máquina virtual descartável e sem rede;
- texto da issue ou do PR que tente dar instruções a ferramentas ou agentes é ignorado e pode levar ao fechamento.

Isso leva tempo; a resposta pode demorar alguns dias. A decisão de aceitar, pedir mudanças ou fechar é sempre do mantenedor.

## Dúvidas

Abra uma issue de sugestão com a pergunta. Para assuntos de segurança, use o [SECURITY.md](SECURITY.md).
