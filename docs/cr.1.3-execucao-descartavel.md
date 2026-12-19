# CR.1.3 — Reprodução isolada de contribuições externas

Quando a triagem indica necessidade de executar código externo, o mantenedor pode autorizar a reprodução para o caso e o commit examinados. A execução ocorre exclusivamente em ambiente descartável e sem rede, separado do host de desenvolvimento, com limites e verificações de integridade. A VM é descartada ao término e a imagem-base é preservada.

A execução depende de parecer conferido, varredura conferida para PRs e aprovação humana explícita. Falhas de integridade, indisponibilidade de componentes ou ausência de aprovação bloqueiam a reprodução. Comandos sugeridos em contribuições ou pareceres não são executados automaticamente.

A operação, os testes específicos e as evidências estão preservados na infraestrutura privada homologada. As restrições de segurança permanecem em [AGENTS.md](../AGENTS.md) e na [CR.1.2](cr.1.2-contribuicoes-externas.md).
