# Contribuindo com a Vizin

Obrigado pelo interesse! A Vizin é um protótipo em desenvolvimento, mantido por uma pessoa. Este guia explica como rodar o projeto, como relatar problemas e o que acontece com o seu PR.

> **Vulnerabilidade de segurança?** Não abra issue pública. Siga o [SECURITY.md](SECURITY.md).

## Antes de começar

- **Licença:** o projeto ainda **não tem licença definida** e todos os direitos estão reservados ([README](README.md#recursos-gráficos-e-licenciamento)). Enquanto o proprietário não decidir, PRs de código ou arte podem ficar esperando antes do merge. Issues e sugestões não dependem disso.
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
4. **Arte:** só arte original, desenhada para a Vizin, com origem e licença registradas no `ASSETS.json` correspondente (a CI confere). Nada de sprites, fontes, texturas ou áudio de terceiros. A direção está no [Art Bible](docs/art-bible.md).
5. **Não mexa** em `wrangler.jsonc`, nos fluxos de CI, em `tools/contrib/` (auditoria de contribuições) ou em configurações de segurança sem combinar antes. Esses PRs são recusados sem discussão prévia.
6. Preencha o modelo do PR: o que muda, por quê, como testou e o que ficou de fora.
7. Commits em português ou inglês, com mensagem que diga o que muda (`fix(chat): …`, `feat(avatar): …`).

### O que acontece depois

Por segurança, contribuições de fora passam por um processo de auditoria antes de qualquer decisão ([CR.1.2](docs/cr.1.2-contribuicoes-externas.md) e [CR.1.3](docs/cr.1.3-execucao-descartavel.md)):

- o texto, o diff e o código são analisados em quarentena, com varredura automática de segredos, dependências vulneráveis e padrões perigosos;
- quando é preciso executar o código (testes, build, script de reprodução), isso acontece só numa máquina virtual descartável e sem rede;
- texto da issue ou do PR que tente dar instruções a ferramentas ou agentes é ignorado e pode levar ao fechamento.

Isso leva tempo; a resposta pode demorar alguns dias. A decisão de aceitar, pedir mudanças ou fechar é sempre do mantenedor.

## Dúvidas

Abra uma issue de sugestão com a pergunta. Para assuntos de segurança, use o [SECURITY.md](SECURITY.md).
