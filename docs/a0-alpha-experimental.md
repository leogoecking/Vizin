# A0 — Alpha experimental (acesso aberto, identidade simplificada)

> **Estado atual:** a P1.2b usa sessão de visitante, nickname exclusivo na sala e aparência local. Afirmações antigas sobre conta persistente, cadastro fechado ou publicação pendente abaixo são históricas ou planos futuros. Veja [acesso como visitante](a0-alpha-experimental.md#acesso-temporário-como-visitante).

## Acesso temporário como visitante

A entrada cria uma sessão de visitante identificada pelo servidor. O nickname é exclusivo na sala enquanto a sessão está conectada e por 60 segundos após a desconexão. A saída explícita libera o nickname. Nickname e aparência ficam no navegador, e a aparência é enviada à sala ao conectar. A moderação autenticada consulta `active-users` para obter os identificadores e usa `suspend-guest` com `userId` para suspender uma sessão. Uma nova identidade pode contornar a suspensão de sessão.

A migration incremental `0002_visitantes.sql` remove as contas existentes e suas dependências, conforme autorização do proprietário para as contas de teste. A aplicação remota permanece **PENDENTE**. A estrutura de contas e as rotas legadas continuam disponíveis para evolução posterior. Os interruptores, cotas de entrada, Turnstile e validação de idade e termos continuam no fluxo de visitante. A versão dos termos é `2026-12-alpha2`.

**LOCAL:** testes focados em sessões e disputa de nicknames, integração com D1 local e E2E de dois Chromium. As capturas ficam em `docs/evidence/p1.2a-visitante/`. A prova anterior de hash e suas limitações permanecem no registro da P1.2a.

Na revisão de segurança foram examinados emissão e revogação da sessão, origem das requisições, cotas atômicas, colisões de nickname e a corrida entre logout e upgrade. A revogação do visitante bloqueia também um upgrade já admitido pelo Worker. Se a sala estiver indisponível, o logout pode ser repetido para confirmar a liberação. A suspensão de uma sessão não impede que a pessoa crie outra identidade.

O bloqueio temporário por colisões repetidas preserva a reconexão da identidade que já ocupa o nickname, inclusive durante a janela de retomada. **LOCAL:** teste reproduziu a recusa anterior e passou após a correção.

Na entrada, a sessão HTTP não basta para mostrar a sala: o formulário permanece aberto, com indicador de espera, até o `welcome` do RoomDO. Se o nome estiver ocupado, o formulário mantém o nome e os aceites, devolve o foco ao campo e permite nova tentativa. A sessão recusada é liberada antes de criar outra; se a liberação falhar, a interface permite repeti-la. Sala cheia ou indisponível mantém a escolha de explorar offline. A disputa continua decidida pela sala, sem consulta prévia de disponibilidade.

**LOCAL:** E2E com dois navegadores cobre espera, recusa, correção do nome, entrada e reutilização após saída; a captura `docs/evidence/p1.2a-visitante/nickname-ocupado.png` mostra a recusa. O teste da sala cobre conexões abertas antes dos pedidos de admissão. Revisão local: não há alteração das verificações de sessão, idade, termos ou antiautomação no servidor. **PENDENTE:** aprovação funcional e visual do proprietário e verificações de CI no PR.

**ESTIMATIVA de franquia:** a sessão de visitante acrescenta uma linha e dois índices no D1, além dos dois contadores de entrada já existentes. A sala grava reservas temporárias de nickname e revogações em SQLite do Durable Object. As limpezas usam índices para limitar leituras de sessões e revogações expiradas. O consumo real depende de entradas, reconexões e saídas e permanece **PENDENTE** de medição na infraestrutura real.

Registro da preparação da Vizin para uma alpha experimental com acesso online aberto. Muda o
cliente (multiplayer padrão e saídas offline), os textos e a versão dos termos e, depois da
revisão do PR #20 (§9), acrescenta a moderação manual restrita no Worker. **Nada foi publicado:**
sem deploy, sem alteração do D1 remoto e sem abrir o cadastro (`SIGNUP_ENABLED` segue `0` no
staging).

## 1. Decisão do proprietário

A A0 antecipa uma alpha de acesso aberto **antes** das entradas exigidas pela
[Alpha fechada 1](roadmap.md#alpha-fechada-1-a1), em particular a P1.4 (moderação no jogo) e a
lista de permissão prevista na [segurança §2](security-and-safety.md#2-autenticação). A compensação
é operacional: tetos de cadastro, Turnstile, suspensão, interruptores de emergência e moderação
manual (§5). A A1 continua valendo como está.

## 2. Escopo

| Pedido | Como ficou |
|---|---|
| Multiplayer como padrão na URL principal | `src/net/mode.ts`: sem `?net`, o cliente consulta `/api/health` da mesma origem e entra no multiplayer se vier `mp: true` e `auth: 'session'`. Falha, tempo esgotado (4 s), HTML no lugar de JSON (`npm run dev`), `mp: false` ou modo token → offline. `?net=off` força o offline; `?room=…` e `?scene=…` seguem offline; `?net=staging|local` sem mudança |
| Entrada como visitante só com nickname, com 18+ e termos | Reaproveita a tela da P1.2a, com o texto de visitante; o botão continua bloqueado sem nickname válido, declaração de 18+ e aceite |
| Reaproveitar identidade, sessão e D1 | Sem migração nova. Mesmas rotas `/api/session` e `/api/look`; o interruptor novo usa a tabela `flags` existente |
| Limite de 25 por sala | Inalterado (`ROOM_CAPACITY`, 1..30, padrão 25) |
| Antiabuso, Turnstile e suspensão | Inalterados: 200 cadastros/dia, 30 por rede/hora, Turnstile, `signup_paused`, `users.status = 'suspended'`. A suspensão agora também expulsa na hora (§5) |
| Vinculação futura a e-mail/Google | Preparada pelo esquema existente (§4); nada implementado |
| Offline como alternativa | "Explorar offline" na tela de entrada (inclusive com o cadastro fechado); sala cheia (4004) e multiplayer fechado (4005) mostram "clique para jogar offline" → mesma página com `?net=off`; servidor indisponível → offline com aviso clicável para tentar de novo |
| Textos mínimos | `public/alpha/termos.html`, `privacidade.html`, `regras.html` (estáticos, sem scripts nem terceiros, `noindex`), ligados na tela de entrada. Versão dos termos: `2026-12-alpha1` |
| Moderação manual e emergência | `POST /api/admin` restrito (§5): suspender/expulsar pela revogação da sala, interruptores de cadastro e de multiplayer sem deploy, titularidade antes de exportar/excluir |
| Configuração privada, contas existentes, franquia gratuita | `wrangler.jsonc` fora do commit; nenhum dado remoto tocado; sem dependência nem serviço novo |

## 3. Efeitos

- **Termos:** a versão mudou de `2026-12-p1.2a` para `2026-12-alpha1`. Novos cadastros exigem a nova versão; um navegador com a página antiga recebe `terms_required` e a mensagem pede para recarregar. As **3 contas existentes** do staging continuam válidas com a versão antiga registrada (o aceite só é conferido no cadastro). Pedir novo aceite a contas antigas fica para quando houver login por outro método.
- **Orçamento:** cada visita sem `?net` faz 1 requisição a `/api/health` (já era feita no modo sessão; agora o resultado é reaproveitado e não há segunda consulta). Os textos são assets estáticos: não contam como requisição de Worker.
- **Desenvolvimento local:** `npm run dev` continua offline (o Vite devolve o `index.html` para `/api/health`). `npm run dev:worker` passa a entrar no multiplayer sem `?net` quando o modo sessão estiver configurado.

## 4. Vinculação futura (e-mail ou Google), sem perder aparência

O esquema da P1.2a ([ADR-0010](adr/0010-identidade-por-nickname.md)) já separa a pessoa (`users.id`) dos métodos de entrada:

- `identities (provider, subject) → user_id`: hoje vazia; um e-mail confirmado ou um `sub` do Google entra como mais uma linha apontando para o **mesmo** `users.id`;
- `looks.user_id` e `sessions.user_id`: aparência e sessões pertencem ao usuário, não ao método;
- vincular = sessão de visitante válida + prova do provedor (callback OAuth ou link de e-mail) → `INSERT INTO identities`. Entrar depois por esse método cria uma sessão para o mesmo usuário. Progresso futuro deve seguir a mesma regra: chave em `users.id`.

O teste `tests/alpha.test.ts` trava essas relações no esquema. Ao implementar: um usuário pode ter no máximo uma identidade por provedor, a vinculação exige sessão ativa e o callback usa `state` ligado à sessão (contra CSRF).

## 5. Moderação manual e emergência (roteiro do proprietário)

Sem painel: a rota `POST /api/admin` do Worker, chamada do terminal do proprietário. O agente não a executa.

**Autorização:**
- só existe com o Worker Secret `ADMIN_SECRET` (≥ 32 caracteres; sem ele, 404). Nunca em `vars` nem no repositório;
- só `Authorization: Bearer <ADMIN_SECRET>`, comparado em tempo constante;
- pedidos com cabeçalho `Origin` (navegador) são recusados, mesmo com o segredo;
- erros de segredo por rede: 5, depois 1 por minuto; insistir bloqueia a rede (1 min, dobrando até 1 h), inclusive para o segredo certo. Há também um limite geral de 60 pedidos em rajada por rede;
- cada ação gera um log `{"event":"admin","action","ok","user"}` com o id interno, sem nickname nem segredo.

**Preparação (uma vez, no terminal do proprietário):** gerar um segredo aleatório (por exemplo, `openssl rand -base64 48`), guardá-lo no gerenciador de senhas e gravá-lo com `npm run secret:staging -- ADMIN_SECRET` (CR.1.6). O comando pede o valor sem mostrá-lo.

**Uso (o segredo não vai para o histórico nem para a linha de comando do `curl`):**

```sh
read -rs VZ_ADMIN   # cole o ADMIN_SECRET
vz() { curl -sS -X POST https://colai.vizin.workers.dev/api/admin \
  -H @<(printf 'Authorization: Bearer %s' "$VZ_ADMIN") -H 'Content-Type: application/json' -d "$1"; echo; }
vz '{"action":"status","nickname":"fulano"}'
```

| Situação | Ação (`vz '…'`) | Efeito |
|---|---|---|
| Consultar uma conta | `{"action":"status","nickname":"…"}` | id, situação, criação e número de sessões |
| Suspender e tirar da sala já | `{"action":"suspend","nickname":"…"}` | `users.status = 'suspended'` e, pela mesma rota interna do logout (`/revoke` do RoomDO), as conexões abertas fecham com **4007**. Toda sessão da conta deixa de valer (a consulta exige `status = 'active'`); a reconexão é recusada no Worker, sem acordar a sala. Sem deploy |
| Reativar | `{"action":"unsuspend","nickname":"…"}` | O mesmo navegador volta a entrar (a sessão não foi apagada; o cache negativo do cookie dura até 5 min) |
| Expulsar sem suspender | `{"action":"kick","nickname":"…"}` | Fecha com **4006** (o cliente não reconecta sozinho); a conta continua válida |
| Pausar / retomar cadastros | `{"action":"signup-pause"}` / `{"action":"signup-resume"}` | Flag `signup_paused` no D1, sem reiniciar o Worker; quem tem sessão segue |
| **Fechar o multiplayer já** (incidente, orçamento) | `{"action":"mp-close"}` | Flag `mp_closed` no D1 e, em seguida, a sala fecha **todas** as conexões abertas com **4005**. Os clientes mostram "Multiplayer fechado agora · clique para jogar offline" e tentam de novo a cada 5 min; novas admissões recebem `budget_closed`; `/api/health` anuncia `mp: false` (quem abre a página fica offline com aviso). Sem deploy |
| Reabrir o multiplayer | `{"action":"mp-open"}` | Remove a flag; as próximas tentativas entram |
| Pedido de acesso aos dados | `{"action":"export","nickname":"…","code":"XXXX-XXXX-XXXX"}` | Só com o código de titularidade certo (403 sem ele): nickname, situação, datas, versão dos termos, aparência e número de sessões |
| Pedido de exclusão | `{"action":"delete","nickname":"…","code":"XXXX-XXXX-XXXX"}` | Só com o código certo: tira da sala e apaga a conta. Sessões, identidades e aparência saem em cascata. O contexto de chat na sala segue a retenção de 72 h |
| Conferir um código sem agir | `{"action":"proof-check","nickname":"…","code":"…"}` | `valid: true` ou 403 |

**Resultado de cada ação que envolve a sala** (`suspend`, `unsuspend`, `kick`, `mp-close`, `mp-open`, `delete`):
- `200` com `ok: true` e `room: { ok: true, closed: N }`: a sala confirmou, e `N` é o número real de conexões fechadas;
- `502` com `ok: false, partial: true` e `room: { ok: false, error: "room_unreachable" | "room_error" }`: a sala não confirmou. O que já foi aplicado vem na resposta (por exemplo, `status: "suspended"`, `mpClosed: true`, `deleted: false`). **Repita a mesma ação**: é seguro (as operações são idempotentes). Falha nunca aparece como "0 conexões fechadas".

**Ordem e concorrência:**
- Para fechar (`suspend`, `delete`, `mp-close`), primeiro o D1, de modo que o Worker deixa de admitir. Depois a sala, que grava o bloqueio no próprio SQLite e fecha as conexões. Se a sala falhar, o bloqueio do D1 continua valendo.
- Para reabrir (`unsuspend`, `mp-open`), primeiro a sala e depois o D1. Uma falha no meio deixa tudo fechado.
- **Exclusão:** suspende no D1, bloqueia e fecha na sala e só então apaga. Se a sala falhar, a conta fica suspensa e não é apagada.
- **Corrida:** uma admissão que leu o D1 antes da moderação e chega à sala depois é recusada pelo portão da sala (`server/src/room/gate.ts`), conferido em cada upgrade. Antes da correção, a sala aceitava esse upgrade; isso foi comprovado no runtime local.

**Titularidade:** a conta de visitante não tem e-mail nem senha; a prova de posse é o navegador com a sessão. A pessoa abre `/api/account/proof` nesse navegador e recebe o código (HMAC do id e do dia com `AUTH_SECRET`, 48 bits, válido até o fim do dia seguinte em UTC). Ela manda o nickname e o código pelo canal de contato, e o proprietário só exporta ou apaga com o código conferido pela rota. O código não pode ser testado por terceiros (só `/api/admin` o confere). Sem código, o pedido não é atendido: a conta sem o navegador fica inutilizável e é apagada no fim da alpha. Nunca pedir documento, senha ou outros dados.

**Alternativas e redundância:**
- `MP_ENABLED: "0"` + deploy continua valendo **só para novas admissões**: o Worker recusa o upgrade e o health anuncia `mp: false`, e a sonda do cliente mostra "multiplayer fechado" com saída offline (não mais "acesso negado"). **O deploy não é garantia de desconexão:** conexões abertas podem sobreviver a ele. Para tirar quem já está conectado, use `mp-close`, que fecha as conexões e confirma quantas fechou;
- se o Worker estiver sem `ADMIN_SECRET`, os comandos SQL de sempre continuam disponíveis (`npx wrangler d1 execute DB -c wrangler.staging.local.jsonc --env staging --remote --command "…"`), mas a suspensão por SQL **não** derruba a conexão aberta (D24).

Acompanhamento diário: painel da Cloudflare (Workers, Durable Objects, D1) contra o [orçamento](infrastructure-budget.md); com mais de 70% de qualquer franquia, pausar cadastros; com mais de 90%, fechar o multiplayer.

## 6. Liberação (fora desta etapa; decisão e execução do proprietário)

1. ~~Preencher controlador e canal de contato nos três textos~~ — **feito** (§11): controlador o controlador identificado nos textos legais; contato pelo e-mail do mantenedor, como link `mailto:`.
2. Gravar o `ADMIN_SECRET` (§5) e testar `status` e `mp-close`/`mp-open` no staging antes de abrir o cadastro.
3. Merge desta branch e deploy a partir da cópia com a configuração privada (`AUTH_MODE=session`, D1 `vizin-staging`, chave do Turnstile). Conferir depois: `/api/health` com `auth: 'session'` e `content` igual ao da `main`.
4. Decidir os tetos (opcional, variáveis `SIGNUP_DAILY_CAP` e `SIGNUP_NET_HOURLY_CAP`; padrão 200/dia e 30/rede/hora) e então `SIGNUP_ENABLED: "1"` + deploy.
5. Homologação curta com 2–3 pessoas: entrar como visitante, ver o outro, trocar aparência, conversar, emojis, sala cheia → offline.

## 7. Verificações

| Verificação | Resultado | Onde |
|---|---|---|
| `npm run typecheck` | ok | LOCAL |
| `npm test`: inclui `tests/alpha.test.ts` (escolha de rede, saídas offline, textos contra as constantes de retenção, campos a preencher, esquema) e `tests/moderation.test.ts` (autorização de `/api/admin`, limite de tentativas, suspensão/expulsão pela revogação, interruptor, titularidade, sonda do cliente, falhas da sala e corridas) | 691/691 | LOCAL · CI |
| `npm run build` | ok; `dist/alpha/` com os três textos e o CSS | LOCAL · CI |
| `npm run test:integration`, com o RoomDO e o D1 locais reais: suspensão fecha a conexão aberta com 4007 e recusa a reconexão; `mp-close` fecha 2 conexões abertas com 4005, `mp: false` no health, recusa e reabertura; exclusão só com o código, com cascata no D1; segredo errado sem efeito; corrida com leitura atrasada do D1 recusada pela sala (suspensão e `mp-close`) | 28/28 | LOCAL · CI |
| `npm run net:e2e-alpha` (2 Chromium headless, `ROOM_CAPACITY=1`): URL principal sem parâmetros abre a entrada e entra online; textos servidos com 200 e a versão atual; "Explorar offline"; aviso offline volta à entrada; sala cheia → "jogar offline" → `?net=off` sem derrubar quem está na sala; `?net=off` direto | 1/1, regenerado depois da revisão ([evidência](evidence/a0/e2e-alpha.json), capturas na mesma pasta). Rodado com `mise exec node@26.13.1`, a versão do Node que tem o `agent-browser` | LOCAL |
| Staging | não alterado | — |

## 8. Pendências

- Revisão jurídica dos textos (controlador e contato preenchidos, §11).
- Denúncia e bloqueio no jogo e painel de moderação (P1.4). D24 resolvida para a suspensão por `/api/admin`; pela SQL direta continua valendo.
- Teto de 6.000 mensagens/conta/dia e chat mais lento para contas novas (pendentes da P1.3a); lista do filtro de chat.
- Vinculação a e-mail/Google; exportação e exclusão pelo próprio usuário, sem intermediação (CA-12).
- Apagar o contexto de chat da conta excluída antes das 72 h; limpeza agendada de sessões encerradas (D23) e de contadores sem novos cadastros.
- O E2E com navegador não roda na CI (como os demais `net:e2e-*`).

## 9. Revisão do PR #20

| Ponto | Achado | Correção | Prova |
|---|---|---|---|
| Expulsão de suspensos | A suspensão por SQL não derrubava a conexão aberta (D24); o roteiro dependia de deploy | `POST /api/admin` `suspend`/`kick` reaproveita `notifyRevoked` → `/revoke` do RoomDO (o mesmo caminho do logout), com o motivo no código de fechamento (4007/4006) | unitário (rota, motivo, recusa sem acordar a sala) + integração (conexão real fechada com 4007, reconexão recusada) |
| Autorização administrativa | — | Worker Secret dedicado, Bearer em tempo constante, sem `Origin`, limite geral e de erros por rede, 404 sem o segredo, trilha sem dados pessoais | unitário (404, 401, 403, 405, bloqueio após erros, nada muda sem autorização) + integração |
| Desligamento emergencial | `MP_ENABLED=0` dependia de deploy e, depois dele, quem estava conectado via **"Acesso negado"** (a sonda só sabia "no ar" ou "fora") | Flag `mp_closed` no D1: o Worker recusa novas admissões, a sala fecha todas as conexões abertas com 4005 e o health anuncia `mp: false`. A sonda do cliente distingue `mp: false` → estado "fechado" com saída offline | unitário (fluxo completo + sonda) + integração (2 conexões abertas fechadas com 4005, recusa, reabertura) |
| Privacidade × retenção | O texto prometia chat "por até 72 h" e calava sobre os registros de sessão, a limpeza dos contadores e os logs | Texto descreve o que o código faz: chat sem uso após 72 h e remoção física na próxima saída da sala; sessão encerrada guardada até a exclusão; contadores limpos em novos cadastros/aparências; Workers Logs; moderação sem nickname nos logs | teste confere o texto contra `CHAT_RETENTION_MS` e `SESSION_TTL_MS` |
| Titularidade | Exclusão "por pedido" sem como confirmar o dono | Código de titularidade (`/api/account/proof`, só com a sessão) conferido em `/api/admin` antes de `export`/`delete`; procedimento na privacidade | unitário (código de outra conta, inventado, ausente ou vencido: 403 e nada apagado; cascata sem órfãos) + integração no D1 real |
| D1 real | `changes` do `DELETE` soma as linhas da cascata (3) no D1, ao contrário do SQLite puro | `DELETE … RETURNING id` | achado e coberto pela integração |
| README | Dizia staging em token/convite, sem D1, e aparência só no navegador | Situação real (conferida em 2026-12-08) e o estado da A0 | `tests/community-docs.test.ts` |

Limites mantidos: 25 por sala, tetos de cadastro, Turnstile, limites do Guard. Sem dependência, painel, OAuth ou serviço pago.

## 10. Revisão do PR #20 (2ª rodada)

| Ponto | Achado | Correção | Prova |
|---|---|---|---|
| Falha da sala × "0 fechadas" | `notifyRevoked`/`closeRoom` devolviam `0` em exceção, status de erro ou resposta inválida | `roomCall` devolve `{ ok: true, closed }` ou `{ ok: false, error }`; a ação responde 502 `partial`, com o que já foi aplicado | unitário: sala inalcançável, erro 500 e resposta inválida, para `suspend` e `kick` |
| Bloqueio com falha no fechamento | — (o D1 já era gravado antes) | Mantido e testado; `mp-open`/`unsuspend` agora liberam a sala antes do D1, e uma falha não reabre nada | unitário: `mp-close` com a sala fora (502, `mp: false`, admissão 503, repetir fecha); `mp-open` e `unsuspend` com a sala fora |
| Corrida admissão × moderação | **Comprovada** no runtime local: com a leitura do D1 anterior à suspensão ou ao `mp-close`, a sala aceitava o upgrade | Portão na sala (SQLite do RoomDO): `/revoke` de suspensão bloqueia o usuário e `/close-all` bloqueia a sala antes de fechar; o upgrade confere o portão; `/allow` e `/open` liberam | integração (RoomDO real): leitura atrasada após suspensão e após `mp-close` é recusada; unitário: upgrade segurado durante suspensão, `mp-close` e exclusão é recusado |
| Exclusão | Fechava as conexões e apagava, sem impedir novas admissões antes | Suspende no D1, bloqueia e fecha na sala e só então apaga; se a sala falhar, não apaga | unitário: ordem conferida (suspensa quando a sala é chamada), falha → 502 sem apagar, repetir apaga |
| Deploy | O roteiro dizia que, depois do deploy, as conexões caem | Deploy descrito só como bloqueio de novas admissões; para conexões abertas, `mp-close` | — |

## 11. Textos legais finalizados

Por decisão do mantenedor, os três textos da alpha identificam o controlador (o controlador identificado nos textos legais) e publicam o contato: o mesmo e-mail usado nos commits, como link `mailto:`. É o canal para dúvidas, denúncias e pedidos de acesso ou exclusão (com o código de titularidade, §5). É uma exceção deliberada e restrita a `public/alpha/` à regra do [AGENTS.md §3](../AGENTS.md#3-segredos-e-dados-pessoais), que segue valendo para os demais arquivos, commits e evidências.

Junto com isso, as regras de convivência passaram a dizer "as mensagens recentes ficam disponíveis para a análise por até 72 horas", alinhadas à retenção descrita na privacidade (§10). Funcionalidades, infraestrutura e configurações de segurança não mudaram. `tests/alpha.test.ts` passou a exigir:
- nenhum campo pendente;
- o controlador nos termos e na privacidade;
- um único endereço de contato, como `mailto:`, nos três textos.

