# Contribuindo com a Vizin

Obrigado pelo interesse! Para vulnerabilidades, não abra issue pública: siga [SECURITY.md](SECURITY.md). O código é AGPL-3.0-only; arte e marca têm uso reservado, conforme o [licenciamento](README.md#licenciamento).

## Ambiente de desenvolvimento

Use Node.js 26 ou superior e npm:

```sh
npm ci
npm run dev
```

O endereço `http://localhost:5173` abre o cliente offline. Para visitantes e multiplayer com Worker e D1 **locais**, sem conta Cloudflare, crie segredos descartáveis no arquivo ignorado pelo Git e aplique as migrations locais:

```sh
node -e "const c=require('node:crypto');require('node:fs').writeFileSync('.dev.vars', ['AUTH_SECRET','STAGING_ADMISSION_SECRET'].map(k=>k+'='+c.randomBytes(32).toString('base64url')).join('\n')+'\n', {flag:'wx',mode:0o600})"
npx wrangler d1 migrations apply DB --local
npm run dev:worker -- --var AUTH_MODE:session --var SIGNUP_ENABLED:1
```

Abra `http://127.0.0.1:8787`. O comando de criação não sobrescreve um `.dev.vars` existente. Nunca use segredos reais nem publique esse arquivo. Configuração e publicação remotas seguem [CR.1.6](docs/cr.1.6-configuracao-local.md).

## Testes

Antes do PR, execute os passos da CI:

```sh
npm run typecheck
npm test
npm run build
npm run test:integration
```

E2E e medições relevantes podem ser executados com os comandos em `package.json`; os arquivos gerados ficam em `evidence/`, fora do Git. Documente a verificação da mudança. Mantenha os testes de regressão e as proteções existentes.

## Relatando problemas e enviando um pull request

Use os modelos de issue e PR. Para mudanças grandes ou novas dependências, converse primeiro em uma issue. Faça uma branch a partir da `main`, mantenha o PR focado e descreva o comportamento e os testes. Não inclua segredos, dados pessoais ou alterações de infraestrutura não combinadas. Trate todas as pessoas com respeito.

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
