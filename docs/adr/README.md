# Registros de decisão de arquitetura (ADRs)

Cada ADR registra uma decisão relevante, o contexto, as alternativas consideradas e as consequências. Formato curto, inspirado em Michael Nygard.

**Situação:** todas as ADRs da P0.5 estão como **Proposta**. Passam a **Aceita** quando o proprietário aprovar; a lista consolidada de decisões pendentes está em [`p0.5-product-architecture.md`](../p0.5-product-architecture.md#decisões-que-dependem-do-proprietário). Uma ADR aceita não é editada: se a decisão mudar, uma nova ADR a **substitui**. ADRs ainda em **Proposta** podem ser revisadas; cada revisão traz uma nota no topo e uma entrada no [registro da fase](../p0.5-product-architecture.md#revisão-11--contratos-de-arquitetura).

| ADR | Decisão | Situação |
|---|---|---|
| [0001](0001-manter-stack-e-reusar-nucleo-puro.md) | Manter PixiJS + TypeScript + Vite e reutilizar o núcleo puro no servidor | Proposta |
| [0002](0002-cloudflare-workers-do-d1.md) | Cloudflare Workers, Static Assets, Durable Objects (SQLite) e D1 no plano gratuito | Proposta (GO com ressalvas na P1.0) |
| [0003](0003-um-durable-object-por-sala.md) | Uma instância de Durable Object por sala lógica, com WebSocket Hibernation | Proposta |
| [0004](0004-movimento-orientado-a-eventos.md) | Movimento orientado a eventos com servidor autoritativo, sem *tick* contínuo; teclado por intenção com âncora; deslocamento autoritativo + crédito de correção | Proposta (rev. 1.3) |
| [0005](0005-protocolo-versionado.md) | Protocolo multiplayer versionado: classes de mensagem, *snapshot* + eventos, época, idempotência `cs`/`q`, relógio | Proposta (rev. 1.1) |
| [0006](0006-autenticacao-oauth-sem-senhas.md) | Autenticação por OAuth/OIDC, sem senhas próprias, sessão opaca em cookie | Parcialmente substituída pela 0010 (OIDC vira vinculação futura; sessão mantida) |
| [0007](0007-camadas-de-persistencia.md) | Camadas de persistência: D1, SQLite do DO, anexo do WebSocket e memória | Proposta histórica; persistência de visitante atualizada na P1.2b |
| [0008](0008-idade-minima-18.md) | Idade mínima de 18 anos na alpha e no MVP | Proposta (decisão do proprietário e jurídica) |
| [0009](0009-degradacao-e-falha-fechada.md) | Modos de degradação por consumo de franquia e falha fechada | Proposta |
| [0010](0010-identidade-por-nickname.md) | Identidade experimental por nickname, sessão opaca no D1 e Google OIDC como vinculação futura | Parcialmente substituída pelo acesso visitante P1.2b |
