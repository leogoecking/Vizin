# Política de segurança

## Versões cobertas

A Vizin é um protótipo sem lançamento público. Só a branch `main` e o ambiente de staging que sai dela recebem correções. Não há versões antigas mantidas.

## Como relatar uma vulnerabilidade

**Não abra issue, PR ou discussão pública** com detalhes de uma vulnerabilidade.

1. Use o relato privado do GitHub: na aba **Security** do repositório, clique em **Report a vulnerability**. O relato fica visível só para você e para o mantenedor.
2. Se esse botão não aparecer, abra uma issue **sem nenhum detalhe técnico**, só com o título "Pedido de contato de segurança". O mantenedor responde com um canal privado. Não descreva o problema, o caminho afetado nem o impacto na issue.

Inclua no relato privado:

- o que é afetado (componente, rota, tela) e o impacto que você espera;
- passos mínimos para reproduzir, de preferência com dados fictícios;
- a versão (commit da `main` ou data do teste no staging);
- se você já contou a mais alguém.

Não inclua tokens, cookies, links de convite ou dados pessoais reais, seus ou de outras pessoas. Se encontrar uma credencial exposta, diga **onde** ela está, sem copiar o valor.

## O que esperar

- Confirmação de recebimento em até **7 dias**.
- Avaliação inicial (confirmado, precisa de mais dados ou fora do escopo) em até **14 dias**.
- Correção conforme a gravidade. Você é avisado antes da divulgação e, se quiser, recebe crédito no aviso.

Pedimos que aguarde a correção, ou **90 dias** do relato (o que vier antes), antes de divulgar publicamente.

## Escopo

Dentro do escopo:

- o código deste repositório (cliente, `server/`, ferramentas em `tools/`);
- o staging publicado a partir da `main`, testado só com a sua própria sessão.

Fora do escopo:

- negação de serviço, testes de carga e varreduras automatizadas contra o staging;
- engenharia social, acesso físico ou ataques à conta de outras pessoas;
- vulnerabilidades na Cloudflare, no GitHub ou em dependências que não sejam exploráveis através da Vizin (relate ao projeto de origem);
- relatos só de ferramentas automáticas, sem um caminho de exploração.

## Pesquisa de boa-fé

Teste só com as suas próprias contas e dados, não acesse nem altere dados de outras pessoas, pare assim que confirmar o problema e não mantenha acesso. Quem agir assim não será alvo de nenhuma ação por parte do projeto.

Os relatos recebidos são tratados como conteúdo não confiável e analisados pelo mesmo processo isolado das contribuições externas ([CR.1.2](docs/cr.1.2-contribuicoes-externas.md)).
