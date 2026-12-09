# A0 — Alpha experimental (acesso aberto, identidade simplificada)

Registro da preparação da Vizin para uma alpha experimental com acesso online aberto. Esta etapa
muda só o cliente, a versão dos termos e a documentação. **Nada foi publicado:** sem deploy, sem
alteração do D1 remoto e sem abrir o cadastro (`SIGNUP_ENABLED` segue `0` no staging).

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
| Reaproveitar identidade, sessão e D1 | Sem mudança no servidor nem migração nova. Mesmas rotas `/api/session` e `/api/look` |
| Limite de 25 por sala | Inalterado (`ROOM_CAPACITY`, 1..30, padrão 25) |
| Antiabuso, Turnstile e suspensão | Inalterados: 200 cadastros/dia, 30 por rede/hora, Turnstile, `signup_paused`, `users.status = 'suspended'` |
| Vinculação futura a e-mail/Google | Preparada pelo esquema existente (§4); nada implementado |
| Offline como alternativa | "Explorar offline" na tela de entrada (inclusive com o cadastro fechado); sala cheia (4004) e multiplayer fechado (4005) mostram "clique para jogar offline" → mesma página com `?net=off`; servidor indisponível → offline com aviso clicável para tentar de novo |
| Textos mínimos | `public/alpha/termos.html`, `privacidade.html`, `regras.html` (estáticos, sem scripts nem terceiros, `noindex`), ligados na tela de entrada. Versão dos termos: `2026-12-alpha1` |
| Moderação manual e emergência | Roteiro na §5, com os mecanismos que já existem |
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

Todos os comandos rodam no terminal do proprietário, a partir da cópia com a configuração privada do staging. O agente não os executa.

| Situação | Ação | Efeito |
|---|---|---|
| Pausar novos cadastros já | `npx wrangler d1 execute DB --env staging --remote --command "INSERT INTO flags (key, value, updated_at) VALUES ('signup_paused', '1', 0) ON CONFLICT (key) DO UPDATE SET value = '1'"` | Novos cadastros recebem `signup_closed` sem reiniciar o Worker; quem tem sessão segue. Desfazer: `DELETE FROM flags WHERE key = 'signup_paused'` |
| Suspender uma conta | `UPDATE users SET status = 'suspended' WHERE nickname_norm = '<nickname em minúsculas>'` e `UPDATE sessions SET revoked_at = <ms atuais> WHERE user_id = (SELECT id FROM users WHERE nickname_norm = '<…>') AND revoked_at IS NULL` | A sessão deixa de valer no próximo pedido ou conexão. **Uma conexão já aberta continua até cair** (dívida D24) |
| Tirar já da sala quem foi suspenso | Fechar o multiplayer (linha abaixo) ou um deploy | Todos reconectam; o suspenso é recusado na admissão |
| Fechar o multiplayer (orçamento ou incidente) | `MP_ENABLED: "0"` na cópia local + deploy | `/api/health` anuncia `mp: false`: quem abre a página fica offline com aviso; quem estava conectado tem as reconexões recusadas e fica tentando reconectar até recarregar |
| Apagar uma conta (pedido do titular) | `DELETE FROM users WHERE id = '<id>'` | Cascata em identidades, sessões e aparência. O chat da sala expira em 72 h |

Acompanhamento diário: painel da Cloudflare (Workers, Durable Objects, D1) contra o [orçamento](infrastructure-budget.md); com mais de 70% de qualquer franquia, pausar cadastros; com mais de 90%, fechar o multiplayer.

## 6. Liberação (fora desta etapa; decisão e execução do proprietário)

1. Preencher nos três textos `[CONTROLADOR A DEFINIR]` e `[CANAL DE CONTATO A DEFINIR]` (**PENDENTE**, bloqueia a liberação).
2. Merge desta branch e deploy a partir da cópia com a configuração privada (`AUTH_MODE=session`, D1 `vizin-staging`, chave do Turnstile). Conferir depois: `/api/health` com `auth: 'session'` e `content` igual ao da `main`.
3. Decidir os tetos (opcional, variáveis `SIGNUP_DAILY_CAP` e `SIGNUP_NET_HOURLY_CAP`; padrão 200/dia e 30/rede/hora) e então `SIGNUP_ENABLED: "1"` + deploy.
4. Homologação curta com 2–3 pessoas: entrar como visitante, ver o outro, trocar aparência, conversar, emojis, sala cheia → offline.

## 7. Verificações

| Verificação | Resultado | Onde |
|---|---|---|
| `npm run typecheck` | ok | LOCAL |
| `npm test` (inclui `tests/alpha.test.ts`, 17 testes: escolha de rede, saídas offline, textos, esquema) | 660/660 | LOCAL |
| `npm run build` | ok; `dist/alpha/` com os três textos e o CSS | LOCAL |
| `npm run test:integration` | 22/22 | LOCAL |
| `npm run net:e2e-alpha` (2 Chromium headless, `ROOM_CAPACITY=1`): URL principal sem parâmetros abre a entrada e entra online; textos servidos com 200 e a versão atual; "Explorar offline"; aviso offline volta à entrada; sala cheia → "jogar offline" → `?net=off` sem derrubar quem está na sala; `?net=off` direto | 1/1 ([evidência](evidence/a0/e2e-alpha.json), capturas na mesma pasta). Rodado com `mise exec node@26.13.1`, a versão do Node que tem o `agent-browser` | LOCAL |
| Staging | não alterado nesta etapa | — |

## 8. Pendências

- Preencher controlador e canal de contato (§6.1) e revisão jurídica dos textos.
- Denúncia, bloqueio e expulsão no jogo (P1.4); D24 (suspensão não derruba conexão aberta).
- Teto de 6.000 mensagens/conta/dia e chat mais lento para contas novas (pendentes da P1.3a); lista do filtro de chat.
- Vinculação a e-mail/Google, exportação e exclusão pelo próprio usuário (CA-12).
- O E2E com navegador não roda na CI (como os demais `net:e2e-*`).
