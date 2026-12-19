# CR.1.2 — Segurança das contribuições externas

Contribuições externas são bem-vindas. Seu conteúdo é tratado como não confiável até que o mantenedor conclua a análise. Isso inclui código, diffs, comentários, anexos e metadados escritos por terceiros.

A auditoria é operada pelo mantenedor em infraestrutura privada homologada, fora do checkout de desenvolvimento. O procedimento mantém quarentena, verificação de procedência e integridade, análise estática e triagem isolada. Nenhuma contribuição recebe aprovação automática. Se um componente necessário estiver indisponível ou uma verificação falhar, o caso permanece bloqueado.

As regras obrigatórias para agentes estão em [AGENTS.md](../AGENTS.md). Para executar código externo, aplica-se também a [CR.1.3](cr.1.3-execucao-descartavel.md). A CI pública continua independente da infraestrutura privada e sem acesso a credenciais do mantenedor.

A documentação operacional, o histórico de validações e as evidências técnicas estão preservados na estrutura privada. O guia de contribuição permanece em [CONTRIBUTING.md](../CONTRIBUTING.md).
