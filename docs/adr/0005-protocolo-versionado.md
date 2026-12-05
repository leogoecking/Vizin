# ADR-0005 — Protocolo multiplayer versionado: JSON, *snapshot* + eventos, época da sala

**Situação:** Proposta · **Data:** 2026-12-05 · **Fase:** P0.5

## Decisão

- **Transporte e formato:**
  - WebSocket em `wss://<host>/ws/room/<sala>`;
  - mensagens de **texto JSON** com envelope curto: `{"t":"<tipo>", ...}`;
  - binário (ex.: MessagePack) só se a P1.0 medir que o JSON pesa no CPU ou na banda. Mensagens enviadas são grátis; o custo é por mensagem, não por byte.
- **Versão do protocolo:**
  - inteiro `proto` (começa em 1), enviado no `hello` junto com `build` e `catalog`, o hash do catálogo de avatar e de cenário;
  - o servidor aceita um intervalo `[min, max]`;
  - fora dele, fecha com o código **4001** (`proto_unsupported`) e o cliente pede para recarregar a página.
- **Esquemas:**
  - cada tipo tem um validador puro em `src/net/` (sem dependência externa), usado pelo servidor na entrada e pelos testes de contrato;
  - o validador recusa campos desconhecidos;
  - números precisam ser finitos e dentro de faixas;
  - strings têm limite de tamanho e passam por normalização NFC.
- **Ordenação:**
  - o DO é *single-threaded* e o WebSocket preserva a ordem por conexão;
  - cada evento difundido leva `rs`, um contador crescente da sala, e `ep`, a **época**: um valor aleatório gerado quando o construtor roda;
  - o cliente aplica eventos em ordem de `rs` dentro da mesma `ep`;
  - uma `ep` nova ou um buraco em `rs` faz o cliente pedir `resync` (ou o servidor manda um *snapshot*).
- **Snapshot inteiro, não *delta log*:**
  - o `welcome` traz o *snapshot* da sala: até 30 avatares × ~300 B ≈ 9 KB;
  - ao reconectar, o cliente sempre recebe o *snapshot* atual;
  - não há registro de eventos para reprodução: o estado efêmero inteiro é pequeno, e o envio é grátis.
- **Idempotência:** mensagens com efeito (chat, sentar, aparência) levam `n`, um *nonce* do cliente. O servidor guarda os últimos 32 *nonces* por conexão no anexo e descarta repetidos. Isso protege reenvios após reconexão.
- **Relógio:** o `welcome` traz `now` do servidor. O cliente estima o *offset* (RTT/2) e o refina com o `pong` da auto-resposta, cujo instante é medido no cliente.

## Mensagens iniciais (v1)

| Direção | Tipo | Campos | Notas |
|---|---|---|---|
| C→S | `hello` | `proto, build, catalog, resume?` | Primeira mensagem; o resto é recusado antes dela |
| S→C | `welcome` | `you, ep, rs, now, room{id,version}, snapshot[]` | |
| C→S | `move.to` | `to:[x,y], n` | Clique (C) |
| C→S | `move.at` | `p:[x,y], d, stop?` | Amostra de teclado (D) |
| S→C | `move` | `id, rs, from, path[] \| p, t0, d` | Difusão |
| S→C | `move.reject` | `p, d` | Só para o autor |
| C→S | `chat` | `text, n` | ≤ 200 caracteres |
| S→C | `chat` | `id, rs, text, ts` | O texto é sempre tratado como texto puro no cliente |
| C→S/S→C | `emote` | `id` / `who, id, rs` | Lista fechada |
| C→S/S→C | `sit`, `stand`, `interact` | `seat` / `id` | O servidor resolve concorrência de assento |
| C→S/S→C | `look` | `look, n` / `id, look, rs` | Saneado com `sanitizeLook` |
| S→C | `join`, `leave` | `avatar` / `id` | |
| S→C | `notice` | `code, text?, until?` | Modo de orçamento, aviso de limite, manutenção |
| S→C | `error` | `code, ref?` | Mensagem inválida, limite excedido |
| C→S | `"ping"` | — | Texto puro; **auto-resposta** `"pong"` sem acordar a sala |

**Códigos de fechamento:**

| Código | Nome | Quando |
|---|---|---|
| 4000 | `bad_request` | |
| 4001 | `proto_unsupported` | Versão do protocolo fora do intervalo |
| 4002 | `replaced` | Sessão aberta em outra aba |
| 4003 | `unauthorized` | |
| 4004 | `room_full` | |
| 4005 | `budget_closed` | Franquia esgotada (modo Fechado) |
| 4006 | `kicked` | |
| 4007 | `banned` | |
| 4008 | `rate_limited` | |

## Evolução

- **Campo novo e opcional:** mantém o `proto`; o validador do servidor aceita a ausência.
- **Mudança de significado ou remoção:** sobe o `proto`. O servidor aceita `proto-1` por uma janela de transição (ao menos um deploy).
- **Golden files:** `tests/protocol/*.json` traz um arquivo por versão. Os testes de contrato garantem que o servidor aceite todas as versões do intervalo.
