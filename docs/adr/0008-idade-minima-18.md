# ADR-0008 — Idade mínima de 18 anos na alpha e no MVP

**Situação:** Proposta · **Depende de:** aprovação do proprietário e avaliação jurídica · **Data:** 2026-12-05 · **Revisão 1.1:** 2026-12-06 (P1.2a)

> **P1.2a (implementado):** a declaração é uma **caixa de seleção** ("Declaro que tenho 18 anos ou mais.") obrigatória no cadastro por nickname, decisão do proprietário. Não se pede nem se guarda data de nascimento; fica gravada só a data da declaração (`users.adult_declared_at`). A pendência jurídica abaixo continua aberta: a autodeclaração pode não bastar.

## Contexto

A Vizin tem chat público com desconhecidos, amizades e presença em tempo real. No Brasil, o tratamento de dados de crianças e adolescentes tem regras próprias:
- **LGPD (Lei 13.709/2018), art. 14:** consentimento específico de um responsável para crianças e o princípio do melhor interesse.
- **Lei nº 15.211/2025 ("ECA Digital"):** obrigações para produtos e serviços de tecnologia **direcionados a crianças e adolescentes ou de acesso provável por eles**, como verificação de idade, supervisão parental e configurações protetivas por padrão.

Atender esse regime exige mecanismos, moderação e revisão jurídica que estão além da capacidade de uma alpha sem orçamento.

## Decisão proposta

- **Alpha fechada e MVP só para maiores de 18 anos.**
- **Declaração de idade no cadastro** (data de nascimento, só o ano e mês é suficiente). Quem declarar menos de 18 anos é recusado sem guardar a data.
- **Termos de uso e comunicação** sem apelo infantil. A identidade visual já tem o tom de jovens adultos (Art Bible).
- **Denúncia de "possível menor de idade"** como categoria, com suspensão preventiva da conta até verificação.
- **Rever antes de qualquer abertura para 13–17 anos.** Essa abertura é uma decisão de produto **e** jurídica, com parecer sobre:
  - a aplicabilidade do ECA Digital;
  - a verificação de idade exigida;
  - a supervisão parental;
  - o perfil de dados e a moderação.

## Pendências jurídicas

A autodeclaração pode não ser suficiente como mecanismo de verificação, a depender da interpretação e da regulamentação do ECA Digital para serviços de "acesso provável" por menores. **Isso precisa de avaliação jurídica antes do lançamento público.**

## Alternativas

- **13+ com controles:** amplia o público, mas exige verificação, controles parentais, moderação proativa e parecer jurídico. Inviável para a alpha.
- **Sem política de idade:** risco legal e de segurança inaceitável.
