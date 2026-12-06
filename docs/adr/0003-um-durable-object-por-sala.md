# ADR-0003 — Uma instância de Durable Object por sala lógica, com WebSocket Hibernation

**Situação:** Proposta · **Data:** 2026-12-05 · **Fase:** P0.5

## Contexto

Uma sala precisa de um ponto único de ordenação: quem sentou primeiro, a ordem do chat, a posição válida. Um Durable Object é *single-threaded* e endereçável por nome. A API de hibernação mantém os WebSockets abertos enquanto o objeto sai da memória e deixa de ser cobrado.

## Decisão

- **Uma instância por sala lógica.** `env.ROOM.idFromName("a-resenha#1")`. Quando uma instância lota, abre-se `a-resenha#2`, a segunda "filial".
- **Admissão em cadeia, sem diretório central:**
  1. o Worker tenta a instância 1;
  2. se ela estiver cheia, responde `full` com a sugestão da próxima;
  3. o limite de instâncias vem da configuração ([orçamento §5](../infrastructure-budget.md#5-limites-iniciais)).

  Um DO "diretório" só entra se a cadeia se mostrar insuficiente.
- **Somente `ctx.acceptWebSocket`** (hibernável). **`ws.accept()` é proibido.**
- **Heartbeat** por `ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))`. Não acorda o objeto e não é cobrado.
- **Nenhum timer no objeto.** No máximo um alarme, e só para prazos reais (ex.: fim de silenciamento ou expiração da retenção de chat).
- **Estado efêmero de cada participante** no anexo do WebSocket (`serializeAttachment`, até 16 KB): identidade verificada, nome, aparência, posição, movimento em curso, assento e *buckets* de limite. O construtor reconstrói a sala a partir de `ctx.getWebSockets()`.
- **Tags** por conexão: `u:<userId>`. Permitem encontrar e substituir a conexão anterior do mesmo usuário.
- **O DO só é alcançável pelo binding do Worker.** A identidade chega num cabeçalho interno definido pelo Worker depois de validar a sessão. O cliente nunca fala direto com o DO.
- **Localização:** `locationHint: "sam"` (América do Sul), **se disponível**. Verificar na P1.0 a latência real de São Paulo, Rio e Recife.

## Alternativas

- **Um DO global para todas as salas:** gargalo e ponto único de falha; mistura o custo de todas as salas.
- **Um DO por usuário + pub/sub:** ordenação entre usuários fica difícil, e há mais requisições entre objetos (cobradas).
- **Sem hibernação (`ws.accept()`):** cobra a duração inteira da conexão. Uma sala acordada o dia todo gasta 83% da franquia.

## Consequências

- **A memória do objeto é volátil.** Após hibernar, o construtor roda de novo e precisa ser barato: só reconstrói a partir dos anexos, sem ler o SQLite inteiro.
- **O número de sequência dos eventos não pode ser persistido a cada evento,** porque cada gravação custa. Usa-se a **época** ([ADR-0005](0005-protocolo-versionado.md)).
- **Deploys e atualizações da plataforma derrubam as conexões sem aviso** (sem *hook*). O cliente reconecta e recebe um *snapshot* novo.
- **Uma sala é limitada pela CPU de um único *thread*.** A capacidade de 25–30 por instância é conservadora e deve ser confirmada no teste de carga.
