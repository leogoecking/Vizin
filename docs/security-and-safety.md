# Segurança e convivência

> **Estado atual:** a P1.2b usa sessão de visitante, nickname exclusivo na sala e aparência local. Afirmações antigas sobre conta persistente, cadastro fechado ou publicação pendente abaixo são históricas ou planos futuros. Veja [acesso como visitante](a0-alpha-experimental.md#acesso-temporário-como-visitante).

**P0.5 · Versão 1.1 · 2026-12-06 · Situação: proposta, aguardando aprovação do proprietário**

Este documento define os controles de segurança, privacidade e moderação do MVP.

> **Aviso:** este documento **não é parecer jurídico**. As referências à legislação brasileira orientam o desenho técnico. Os itens marcados **⚖️ Jurídico** exigem avaliação de um profissional antes da alpha (quando indicado) ou do lançamento público. Os itens marcados **👤 Proprietário** exigem decisão do proprietário.

---

## 1. Modelo de ameaças (resumo)

| Ativo | Ameaças principais |
|---|---|
| Contas e sessões | Roubo de sessão (XSS, CSRF, sequestro de WebSocket), criação em massa, contorno de banimento |
| Regras do mundo | Teleporte, atravessar paredes, velocidade, ocupar todos os assentos, falsificar a identidade de outro avatar |
| Convivência | Assédio, discurso de ódio, spam, flood, *phishing* por links, nomes ofensivos, exposição de dados pessoais |
| Franquia gratuita | Negação de carteira: esgotar requisições, duração ou gravações = derrubar o serviço |
| Dados pessoais | Vazamento do D1, logs com dados pessoais, retenção excessiva |
| Operação | Segredos expostos (token de deploy, segredos OAuth), ação administrativa indevida e não rastreada |

**Fronteiras de confiança:**
1. navegador ↔ Worker: tudo o que vem do cliente é hostil;
2. Worker ↔ DO: a identidade é definida pelo Worker; o DO não é público;
3. Worker/DO ↔ D1;
4. Worker ↔ provedores OAuth;
5. operador ↔ painel administrativo.

## 2. Autenticação

Decisão: [ADR-0010](adr/0010-identidade-por-nickname.md), que substitui parcialmente a [ADR-0006](adr/0006-autenticacao-oauth-sem-senhas.md). A Vizin não armazena senhas.

**Implementado na P1.2a** ([detalhes e revisão de segurança](p1.2a-identidade-acesso.md#10-revisão-de-segurança-skill-security-review)):
- entrada por nickname;
- sessão de 256 bits com SHA-256 no D1 e cookie `__Host-vz_session; Secure; HttpOnly; SameSite=Lax; Path=/`;
- 30 dias deslizantes, com no máximo 1 gravação/dia; revogação (logout + RPC 4003);
- `Origin` + JSON + ≤ 2 KB nos métodos que alteram estado;
- modo sessão sem bypass pelo token da P1.0;
- falha fechada (503) sem D1.

O checklist abaixo continua valendo para a **vinculação Google OIDC** futura. A "lista de permissão" da alpha foi substituída pelo cadastro fechado por padrão, com tetos e interruptor.

Checklist da implementação (P1.2):
- **Fluxo:** *authorization code* + **PKCE (S256)**.
- **`state` e `nonce`:**
  - aleatórios, de 128 bits ou mais;
  - guardados num cookie `__Host-` assinado, de curta duração (10 min) e de uso único;
  - conferidos no *callback*.
- **`redirect_uri` fixo** por ambiente, registrado no provedor. Nada de parâmetro de redirecionamento livre (*open redirect*).
- **OIDC (Google):** validar `iss`, `aud`, `exp`, `nonce` e a assinatura (JWKS com cache).
- **OAuth sem OIDC (Discord):** usar o *access token* uma única vez para obter o id e descartá-lo. Não guardar *tokens* do provedor.
- **Sessão:**
  - token de 256 bits (`crypto.getRandomValues`);
  - o D1 guarda só o SHA-256;
  - cookie `__Host-vz_session; Secure; HttpOnly; SameSite=Lax; Path=/`;
  - rotação no login;
  - expiração de 30 dias com renovação deslizante, no máximo 1 gravação por dia por sessão.
- **Logout:** revoga no D1 e notifica as salas. "Sair de todos os dispositivos" revoga todas as sessões do usuário.
- **Turnstile** na criação de conta e após 5 falhas de login por IP em 10 min.
- **Alpha:** lista de permissão (`provider:subject` ou convite de uso único com validade). **A0** (alpha experimental): acesso aberto como visitante, só com nickname, por decisão do proprietário, protegido pelos tetos de cadastro, Turnstile e interruptores ([A0](a0-alpha-experimental.md)).

## 3. Autorização e controle de sessões

- **Papéis:** `user`, `moderator`, `admin`, guardados no D1 e verificados no servidor a cada ação. O papel nunca vem do cliente.
- **WebSocket:**
  1. o Worker valida a sessão e o `Origin` (lista de permissão por ambiente);
  2. encaminha ao DO com `X-Vz-Identity` (id, nome, papéis, estado da conta);
  3. o DO aceita essa identidade porque só o Worker o alcança (binding), e descarta qualquer `X-Vz-*` vindo do cliente.
- **Revogação e banimento em tempo real:** o Worker chama a sala (RPC) e ela fecha a conexão (4003 ou 4007). Na falha, a próxima reconexão é recusada.
- **Objetos de outra pessoa:** toda rota que recebe um id de usuário verifica a relação (amizade, bloqueio) e o papel. Não há IDOR em `/api/friends/:id`, `/api/reports/:id` etc.
- **Uma conexão por conta por sala;** a nova substitui a antiga.

## 4. Validação de mensagens no servidor

Ordem fixa para toda mensagem recebida pela sala:
1. **Tamanho:** ≤ 2 KB, senão fecha com 4000.
2. **Formato:**
   - JSON válido e objeto com `t` conhecido;
   - validador do tipo (`src/net/protocol.ts`): campos obrigatórios, nenhum campo extra, números finitos e dentro de faixas, strings normalizadas (NFC) com limite de tamanho;
   - `cs` (sessão do cliente) e `q` (sequência) em formato fixo; `q` crescente por `cs` ([ADR-0005](adr/0005-protocolo-versionado.md#idempotência-e-garantias-de-reenvio)).
3. **Estado:** `hello` antes de tudo; conta não silenciada para `chat`; não sentado para `move.*`, ou então levanta implicitamente.
4. **Limite:** *token bucket* por tipo e total ([orçamento §5](infrastructure-budget.md#5-limites-iniciais)).
5. **Regra:** movimento (§5), assento livre e avatar no tile de acesso, emote da lista fechada, interação existente na sala.
6. **Resposta:**
   - sucesso → difusão;
   - erro → `error{code}` só para o autor.
   - Mensagens inválidas somam pontos de suspeita, e ao passar do limite a conexão é fechada.

**Chat**, além disso:
- remove caracteres de controle e de direção bidi (U+202A–U+202E, U+2066–U+2069);
- colapsa espaços;
- recusa mensagem vazia;
- limita *zalgo* (marcas combinantes por caractere);
- aplica o filtro de termos graves (§10).

**Aparência:** `sanitizeLook` sobre o catálogo do servidor. Itens inexistentes, incompatíveis com o corpo ou cores fora da paleta são removidos ou trocados. **Uma aparência nunca chega aos outros clientes sem passar pelo saneamento.**

**Nomes e handles:**
- normalização NFKC e minúsculas para comparar;
- lista de bloqueio, incluindo variações com números e símbolos (`4`→`a` etc.);
- reserva de nomes de equipe ("vizin", "admin", "moderação");
- nada de URLs nem de @menções a outros serviços no nome.

## 5. Proteção contra movimentação inválida

Detalhada na [ADR-0004](adr/0004-movimento-orientado-a-eventos.md):
- **Clique:** o servidor calcula o caminho. O cliente não envia caminho.
- **Teclado (intenção com âncora):**
  - **deslocamento autoritativo:** o servidor integra a intenção ou o caminho aceitos a 3,2 tiles/s, **pelo relógio do servidor**. Isso não consome crédito;
  - **correção residual:** a diferença entre a âncora do cliente e a posição autoritativa sai de um **crédito de correção** que se repõe a 0,32 tile/s, com teto `Cmax = 0,75` tile;
  - **garantia:** em qualquer intervalo `T`, a distância aceita é ≤ `3,2·T + 0,75 + 0,32·T = 0,75 + 3,52·T`, independentemente do número de mensagens e das trocas entre teclado e clique. Enviar mais mensagens não dá mais velocidade, e ficar parado não acumula mais que `Cmax`;
  - tile andável;
  - rota sem atravessar bloqueios: reta ou "L" por eixo, verificadas de forma exata com o mesmo raio de colisão (ADR-0004 rev. 1.3);
  - o relógio e o `t` do cliente nunca entram na validação.
- **Correção acima do crédito, sem atravessar nada:** **corte** até o ponto alcançável **ao longo da rota validada** (e quantizado sem sair dela), com correção ao autor (`move.reject {cut: true}`). Não conta como suspeita, salvo se for sistemático.
- **Recusa** (parede, tile inválido, salto): devolve `move.reject` com a posição válida.
  - Mais de 10 recusas por minuto → aviso.
  - Mais de 30 → desconexão e registro de suspeita.
- Fórmula, parâmetros e testes negativos: [ADR-0004](adr/0004-movimento-orientado-a-eventos.md#orçamento-de-deslocamento-validação-de-velocidade).
- **A retomada de posição após reconexão** vem só da memória do servidor (§4 da [arquitetura](architecture.md#reconexão)).
- **O crédito de correção é do avatar, não da conexão:** substituição e retomada o herdam. Reconectar em sequência não recarrega a folga (ADR-0004 rev. 1.3).
- **Assentos e interações:**
  - o avatar precisa estar no tile de acesso, com tolerância de 0,6 tile, igual a `actionAt`;
  - um assento por pessoa;
  - levantar devolve ao tile de acesso.
  - **P1.5a (implementado):** a posição autoritativa nunca entra no móvel (fica no acesso); sentar ao alcance leva ao centro do acesso e o deslocamento sai do crédito de correção (sentar não é teletransporte); a reserva com caminho em curso dura no máximo 750 ms e cai com qualquer movimento válido; só um movimento válido que desloca levanta; assento inexistente soma suspeita. Revisão: [P1.5a §6](p1.5a-assentos.md#6-segurança).

## 6. XSS e abuso de links

- **Política de renderização:**
  - todo texto vindo de usuários (chat, nomes, frase do perfil, denúncias no painel) é inserido com `textContent` ou desenhado pelo renderizador, **nunca com `innerHTML`**;
  - o HUD atual usa `innerHTML` com dados locais (dívida R3). **Nenhum dado de rede pode entrar nesse caminho**: o HUD de depuração sai da experiência padrão na P1.1;
  - um teste estático no CI (§14) proíbe `innerHTML`/`insertAdjacentHTML`/`outerHTML` fora de uma lista de exceções revisadas.
- **Links:** não viram links no MVP. URLs aparecem como texto. No modo restrito e para contas com menos de 24 h, mensagens com URL são recusadas com aviso (**👤 Proprietário** confirma).
- **Cabeçalhos (Static Assets via `_headers` e Worker):**
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' wss://<host>; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`, com `challenges.cloudflare.com` só onde o Turnstile exigir;
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` restritiva;
  - `Strict-Transport-Security`.
- **Painel administrativo:** o mesmo regime de renderização. As denúncias são o lugar mais provável de conteúdo hostil.

## 7. Bloqueio, silenciamento, denúncias e moderação

| Ferramenta | Quem | Efeito | Persistência |
|---|---|---|---|
| **Silenciar** | Qualquer usuário | Esconde o chat e os balões da pessoa para mim | Sessão (cliente) |
| **Bloquear** | Qualquer usuário | Silenciar + esconde o perfil e impede pedidos de amizade, nos dois sentidos para pedidos e perfil. **O avatar continua visível na sala** (o espaço é compartilhado); avaliar "transparência" do avatar bloqueado (**👤 Proprietário**) | D1 |
| **Denunciar** | Qualquer usuário | Categoria (assédio, ódio, conteúdo sexual, spam, possível menor de idade, outro) + nota + **contexto automático**: as últimas ~40 mensagens da sala e os nomes presentes | D1 (`reports`) |
| **Silenciar na sala** | Moderador | A pessoa não envia chat, 5 min a 24 h | SQLite da sala + D1 |
| **Expulsar** | Moderador | Fecha a conexão; volta só depois de N minutos | SQLite da sala + D1 |
| **Banir** | Moderador (temporário), admin (permanente) | Conta bloqueada; sessões revogadas | D1 (`mod_actions`) |
| **Modo lento** | Moderador ou automático | Chat da sala a 1 mensagem a cada 10 s | Memória da sala |

**Processo:**
- denúncias resolvidas em até 24 h na alpha;
- "possível menor de idade" suspende a conta preventivamente;
- quem denunciou recebe uma confirmação genérica, sem expor a ação aplicada.

**Moderadores na alpha:** o proprietário e pessoas designadas por ele (**👤 Proprietário**).

**Regras de convivência** (texto a redigir na P1.6, **👤 Proprietário**): respeito, sem discurso de ódio, sem assédio, sem conteúdo sexual, sem expor dados pessoais de ninguém, sem spam ou propaganda, e nada de se passar por outra pessoa.

**Remoção de conteúdo e responsabilidade:**
- O chat é efêmero.
- Denúncias de conteúdo grave (ex.: imagens íntimas não consentidas, o que o MVP nem permite enviar, ou ameaças) seguem prioridade e podem envolver comunicação às autoridades.
- **⚖️ Jurídico:** obrigações do provedor de aplicação após o julgamento do STF de 2025 sobre o art. 19 do Marco Civil da Internet (dever de agir após notificação para certos conteúdos) e o fluxo de atendimento a ordens judiciais.

**A0 (alpha experimental):** antes da P1.4, a moderação é manual pela rota restrita `POST /api/admin` (Worker Secret `ADMIN_SECRET`, sem navegador, limitada por rede). Ela suspende e expulsa na hora pela revogação da sala, pausa cadastros e fecha o multiplayer sem deploy, e exporta ou exclui dados só com o código de titularidade obtido na sessão do titular ([A0 §5](a0-alpha-experimental.md#5-moderação-manual-e-emergência-roteiro-do-proprietário)).

## 8. Proteção de dados pessoais (LGPD)

| Dado | Finalidade | Base legal (⚖️ a validar) | Retenção |
|---|---|---|---|
| `provider` + `subject` | Identificar a conta | Execução de contrato (termos de uso) | Até a exclusão |
| Nome de exibição, @handle, frase, aparência | Funcionamento do mundo social | Execução de contrato | Até a exclusão |
| Declaração de 18+ (booleano) | Política de idade | Cumprimento de obrigação/legítimo interesse | Até a exclusão |
| Amizades, bloqueios | Funcionalidades sociais e segurança | Execução de contrato | Até a exclusão |
| Chat (efêmero; recente no SQLite da sala) | Funcionamento; contexto de denúncias | Execução de contrato / legítimo interesse (segurança) | 72 h na sala (**👤**) |
| Denúncias com contexto | Moderação | Legítimo interesse (segurança da comunidade) | 180 dias após a resolução (**👤⚖️**) |
| Ações de moderação, auditoria | Segurança, responsabilização | Legítimo interesse; exercício regular de direitos | 1 ano (**👤⚖️**) |
| IP e data/hora de acesso | Registros de acesso, se exigidos | Obrigação legal (Marco Civil, art. 15), **⚖️ só se a Vizin se enquadrar** | 6 meses, se aplicável |
| Sessões (hash), família do navegador | Segurança da conta | Execução de contrato | 30 dias após expirar |
| Contadores agregados | Orçamento e indicadores | Legítimo interesse | 90 dias |

Princípios aplicados:
- **Minimização:** o e-mail do provedor não é guardado por padrão. Não há data de nascimento, nome real, localização, telefone nem foto.
- **Sem rastreadores de terceiros,** sem *pixels* de anúncio e sem *fingerprinting*. Só cookies essenciais (sessão, `state` do OAuth): dispensam *banner* de consentimento, mas constam na política (**⚖️**).
- **Direitos do titular (art. 18):**
  - acesso e portabilidade (`GET /api/me/export`);
  - correção (perfil);
  - exclusão (`DELETE /api/me`);
  - informação sobre compartilhamento (Cloudflare como operador);
  - canal de contato para o restante.
- **Transferência internacional:** a Cloudflare processa dados fora do Brasil. **⚖️ Jurídico:** enquadramento (arts. 33 a 36 da LGPD e regulamentação da ANPD sobre transferência internacional) e os termos de processamento de dados da Cloudflare.
- **Controlador e encarregado:**
  - **👤⚖️** quem é o controlador: pessoa física ou jurídica;
  - aplicabilidade do regime de agentes de pequeno porte (Resolução CD/ANPD nº 2/2022);
  - canal de comunicação com o titular, obrigatório em qualquer caso.
- **Incidentes:** plano de resposta (P1.8), com contenção (revogar sessões, rotacionar segredos), avaliação e comunicação à ANPD e aos titulares quando houver risco relevante. **⚖️** Prazos e forma conforme a regulamentação da ANPD sobre comunicação de incidentes.
- **Logs sem dados pessoais:** ids pseudônimos, sem texto de chat, sem IP fora do `access_log` e sem *tokens*.

## 9. Limites contra spam, flood e abuso

| Camada | Controle |
|---|---|
| Borda | Regra de *rate limiting* do Cloudflare por IP em `/api/auth/*` e `/ws/*`, **se disponível no plano gratuito** (verificar na P1.8) |
| Worker | Limite em memória por rede (IPv4 / IPv6 /64, em HMAC) e por sessão, **antes de qualquer consulta ao D1**, com cache negativo de cookies desconhecidos (best-effort, por isolate; não é garantia contra ataque distribuído). Bloqueio proporcional e suspeita → Turnstile com `hostname`/`action`. **Garantias globais atômicas no D1:** 200 cadastros/dia, 30 por rede/hora, interruptor e cotas de aparência ([P1.2a §5](p1.2a-identidade-acesso.md#5-proteção-contra-abuso)) |
| Admissão | Sessão válida + `Origin` + lista de permissão (alpha) + modo de orçamento **antes** de acordar o DO |
| Sala | *Token buckets* por tipo ([orçamento §5](infrastructure-budget.md#5-limites-iniciais)); pontos de suspeita; modo lento automático com mais de 30 msg/min na sala. **P1.3a:** chat a 1 a cada 1,5 s (rajada 3) e 20/min, modo lento de 1 a cada 10 s por ≥ 60 s, avaliado sem timer ([P1.3a §3](p1.3a-chat-publico.md#3-limites)). As fichas do chat e a última aceita seguem a **identidade**: reconectar, trocar de página ou abrir outra aba não as recarrega (revisão pré-merge) |
| Cliente (cortesia, não proteção) | O cliente oficial limita o próprio movimento abaixo do *bucket* da sala (2,5/s, rajada 5) e consolida intenções, para que jogadores legítimos nunca recebam `rate_limited` ([P1.0 §8](p1.0-multiplayer-poc.md#8-hardening-pós-staging-movimentação-repetitiva)). Os limites da sala não mudam e continuam valendo para clientes modificados |
| Conta | Teto diário de mensagens (6.000); contas novas (< 24 h) com chat mais lento e URLs recusadas — **ainda não implementados** (pendentes após a P1.3a) |
| Social | 20 pedidos de amizade por dia; 3 denúncias por hora por conta (as excedentes vão para a fila sem notificar) |

## 10. Filtro de conteúdo

- **Lista curta de termos graves** em português (ofensas raciais, homofóbicas, transfóbicas e capacitistas mais explícitas e ameaças), com variações. A mensagem é recusada e o autor avisado. **👤 Proprietário** aprova a lista e o tom.
- **P1.3a:** o mecanismo está pronto e **vazio por padrão** (`CHAT_FILTER_TERMS`, secret do Worker; formatos `palavra`, `palavra*`, `~palavra`; ignora acentos, maiúsculas, "leet" e repetições). A lista em si continua pendente de aprovação e não é versionada. A recusa registra só o usuário, nunca o texto.
- **Palavrões comuns não são filtrados** ("resenha" tem palavrão). Uma opção de usuário "esconder palavrões" fica para pós-MVP.
- **Sem moderação automática por IA no MVP:** custo, privacidade e falsos positivos.

## 11. Retenção e exclusão

- **Exclusão de conta:**
  - **imediato:** revoga as sessões, remove da sala e marca a conta como `deleted`;
  - **em até 7 dias** (cron diário): apaga perfil, aparência, amizades, bloqueios, identidades e presença;
  - **denúncias e ações de moderação** em que a pessoa foi alvo ou autora são **pseudonimizadas** e mantidas pelo prazo de retenção, por legítimo interesse e defesa (**⚖️**).
- **Expurgo:**
  - cron diário no D1 para os prazos da §8, com exclusões em lotes, dentro do orçamento de gravações;
  - alarme da sala para o chat (72 h).
- **Backups:** o *Time Travel* do D1 (7 dias) mantém dados excluídos por até 7 dias. Isso consta na política de privacidade (**⚖️**).

## 12. Gestão de segredos

| Segredo | Onde | Quem acessa |
|---|---|---|
| Segredos de cliente OAuth (Google, Discord) | `wrangler secret` por ambiente | Worker |
| Chave de assinatura do cookie de `state` | `wrangler secret` | Worker |
| Chave secreta do Turnstile | `wrangler secret` | Worker |
| Token de API do Cloudflare para deploy | *Secret* do GitHub no *environment* `production`/`staging`, com escopo mínimo (Workers Scripts, D1 do projeto) | GitHub Actions |
| Token de leitura do Analytics (opcional) | `wrangler secret` | Cron |

- **Ambiente `test` (CR.1.5):** secrets próprios (`AUTH_SECRET` e `STAGING_ADMISSION_SECRET`, exigidos por `secrets.required`), nunca os valores da alpha. O acesso é restrito pelo convite HMAC da P1.0, num cookie HttpOnly e conferido em todo pedido, com falha fechada, antes da sessão do jogo ([registro](cr.1.5-ambiente-test.md#8-segurança)).
- **Nada de segredos no repositório.** `.dev.vars` fica no `.gitignore`, e um teste no CI busca padrões de chave. Recomenda-se ativar o *secret scanning* do GitHub (**👤**).
- **Rotação:** a cada 6 meses e imediatamente após suspeita ou após alguém com acesso deixar o projeto.
- **CI:** *actions* fixadas por SHA (já é o padrão), `permissions` mínimas e `persist-credentials: false`. O deploy só roda da `main`, com aprovação manual no *environment*.

## 13. Procedimentos administrativos auditáveis

- **Acesso ao painel:** `/api/admin/*` e a página do painel ficam atrás do **Cloudflare Access** (Zero Trust, plano gratuito para equipes pequenas; **👤** criar a organização) **e** exigem papel `moderator`/`admin` no D1. Ou seja, duas camadas.
- **Toda ação administrativa grava no `audit_log`**, que só aceita inserções: quem, o quê, alvo, motivo, quando e de qual sessão. Nem o admin edita ou apaga pelo painel.
- **Ações destrutivas** (banimento permanente, exclusão forçada de conta, mudança de papel) exigem motivo e confirmação. Mudança de papel só por `admin`.
- **Acesso direto ao D1** (Wrangler/console) é exceção: registrado manualmente num arquivo de operações e restrito ao proprietário (**👤**).
- **Revisão mensal** do log de auditoria e da lista de moderadores.

## 14. Verificações automatizadas de segurança

Detalhadas na [estratégia de qualidade](quality-strategy.md#6-segurança):
- *fuzzing* dos validadores do protocolo;
- testes de autorização por rota;
- cliente malicioso contra a sala (teleporte, flood, mensagens inválidas, `X-Vz-*` forjado);
- teste estático contra `innerHTML` com dados externos;
- varredura de segredos;
- `npm audit` com política de falha para vulnerabilidades altas em dependências de produção;
- revisão de segurança (skill `security-review`) antes de cada alpha.
- invariantes da CI e do procedimento de contribuições externas (`tests/contrib-security.test.ts`, CR.1.2).
- política da VM descartável de contribuições externas (`tests/contrib-vm.test.ts`, CR.1.3).

**Contribuições externas (CR.1.2).** Issues e PRs de terceiros passam por [`tools/contrib/auditoria.sh`](../tools/contrib/auditoria.sh):
- **coleta:** só GET no host, para uma quarentena fora do checkout;
- **varredura:** Semgrep, Gitleaks e OSV no Bubblewrap do AccioQA, sem executar o código;
- **triagem:** `issue-audit` num Claude dentro do AI-Jail, sem shell, rede (exceto a API do modelo), hooks nem memória.

Texto e código da contribuição nunca têm autoridade, e o parecer vai para decisão humana. Procedimento, provas com sentinelas e limitações em [cr.1.2-contribuicoes-externas.md](cr.1.2-contribuicoes-externas.md).

**Execução descartável (CR.1.3).** Quando o parecer marca `REPRODUCAO_VM: necessaria`, a triagem dispara a bateria fixa numa VM QEMU/KVM descartável, sem senha: o QEMU roda na conta dedicada sem privilégios `accio-vizin` (nunca root nem o mantenedor), liberada no sudoers só para o executor instalado e preso pelo SHA-256; overlay da imagem-base somente leitura (SHA-256 conferido antes e depois), sem rede, dispositivos do host, Guest Agent ou pastas compartilhadas, seccomp do QEMU, código só como `accio-test` sem privilégios, mídia ISO somente leitura, console serial tratado como não confiável, limites de CPU, RAM, disco, E/S, concorrência e tempo, e descarte em qualquer saída. Detalhes e homologação em [cr.1.3-execucao-descartavel.md](cr.1.3-execucao-descartavel.md).

## 15. Decisões que dependem de avaliação jurídica ou do proprietário

| # | Tema | Tipo |
|---|---|---|
| S1 | Idade mínima (18+ proposto) e mecanismo de verificação conforme o ECA Digital (Lei 15.211/2025) | 👤⚖️ |
| S2 | Identidade do controlador (pessoa física ou jurídica), canal do titular, regime de pequeno porte | 👤⚖️ |
| S3 | Obrigatoriedade de registros de acesso (Marco Civil, art. 15) e prazo | ⚖️ |
| S4 | Termos de uso, política de privacidade e regras de convivência, redigidos ou revisados por profissional | 👤⚖️ |
| S5 | Transferência internacional de dados (Cloudflare) | ⚖️ |
| S6 | Responsabilidade por conteúdo de terceiros e fluxo de notificação (art. 19/21 do Marco Civil e o entendimento do STF de 2025) | ⚖️ |
| S7 | Prazos de retenção (chat 72 h, denúncias 180 dias, auditoria 1 ano) | 👤⚖️ |
| S8 | Lista de termos filtrados e política de links | 👤 |
| S9 | Moderadores da alpha e organização do Cloudflare Access | 👤 |
| S10 | Provedores OAuth (Google, Discord) e o uso do Turnstile | 👤 |
