# ADR-0009 — Modos de degradação por consumo de franquia e falha fechada

**Situação:** Proposta · **Data:** 2026-12-05 · **Fase:** P0.5

## Contexto

No plano gratuito, uma franquia esgotada interrompe o serviço até 00:00 UTC (21h de Brasília). Sem um plano, isso acontece de surpresa, possivelmente no horário de pico, e com comportamentos diferentes conforme a franquia:
- Worker: erro 1027;
- DO e D1: erros nas operações.

## Decisão

- **A Vizin mede o próprio consumo** (contadores por sala no D1) e opera em quatro modos: Normal, Econômico, Restrito e Fechado. Os limiares estão em [orçamento §7](../infrastructure-budget.md#7-comportamento-seguro-quando-as-franquias-acabam).
- **A degradação reduz primeiro o que custa mensagens recebidas:**
  1. frequência de teclado;
  2. indicador de digitação;
  3. novas instâncias de sala.

  Depois disso vem a admissão.
- **Falha fechada:** sem sessão validada, não há conexão, e o D1 indisponível nunca vira "deixa entrar".
- **Assets estáticos fora do Worker:** a página sempre carrega e explica o estado com o horário de reabertura.
- **Nenhuma ativação automática de plano pago.**

## Consequências

- **Há um custo fixo pequeno** (contadores, consultas na admissão), incluído no modelo.
- **A estimativa própria subestima o consumo real.** Os limiares têm margem, e a reconciliação via GraphQL Analytics é opcional e depende de aprovação.
- **O cliente precisa de telas de estado:** cheio, econômico, fechado com horário. Elas entram na P1.3.
