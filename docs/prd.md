# Vizin — Documento de requisitos do produto (PRD)

> **Estado atual:** a P1.2b usa sessão de visitante, nickname exclusivo na sala e aparência local. Afirmações antigas sobre conta persistente, cadastro fechado ou publicação pendente abaixo são históricas ou planos futuros. Veja [acesso como visitante](a0-alpha-experimental.md#acesso-temporário-como-visitante).

**P0.5 · Versão 1 · 2026-12-05 · Situação: proposta, aguardando aprovação do proprietário**

> **Vizin.** Colaí na resenha. O mundo do seu jeito.

---

## 1. Visão

A Vizin é um **mundo virtual social, acessível pelo navegador**, onde as pessoas se encontram para conviver, fazer amizades, se divertir, se expressar e compartilhar interesses e atividades do dia a dia.

O tom é de **jogo social contemporâneo**, não de ferramenta corporativa. A estética é nostálgica, isométrica, urbana, brasileira e acolhedora (*Night Urban Cozy*, [Art Bible](art-bible.md)).

**Produtividade é complementar.** Estudar ou trabalhar junto é uma das atividades possíveis na Resenha, ao lado de conversar, jogar, ver o telão ou só ficar à toa no terraço. Ela não é a finalidade do produto.

### Problema
- **Redes sociais são feeds,** não lugares. Ninguém "está junto" num feed.
- **Chamadas de vídeo cansam** e exigem estar em evidência.
- **Os mundos virtuais existentes têm barreiras:** download, hardware, estética infantil ou corporativa, idioma e cultura estrangeiros.
- **Falta um lugar leve,** no navegador, com cara brasileira, para *estar* com outras pessoas de um jeito descontraído.

### Proposta de valor
- **Presença sem pressão:** dá para estar junto sem câmera, com um avatar que tem a sua cara.
- **Lugar, não feed:** a Resenha tem cantos para cada clima, do barulho do arcade à calma do terraço.
- **Brasileira de verdade:** linguagem, humor, cenário e tipos de corpo e estilo.
- **Abre e já está lá:** um link, sem instalar.

## 2. Público-alvo

**Primário (MVP):**
- jovens adultos brasileiros de **18 a 30 anos** ([ADR-0008](adr/0008-idade-minima-18.md));
- conectados, com o hábito de "ficar em call" com amigos, de jogar e de estudar online;
- sensíveis a estética e expressão pessoal;
- em computador (desktop ou notebook).

| Persona | Quem é | O que busca na Vizin |
|---|---|---|
| **Bia, 22, universitária** | Estuda à noite, mora longe dos amigos da escola | Um lugar para "estudar junto" e jogar conversa fora nos intervalos |
| **Rafa, 27, dev júnior em home office** | Trabalha sozinho, gosta de jogos indie | Companhia ambiente enquanto trabalha; conhecer gente com interesses parecidos |
| **Duda, 19, criadora de conteúdo iniciante** | Gosta de moda e de personalizar tudo | Expressar o estilo com o avatar, mostrar o visual, fazer amizades |
| **Grupo do Caio, 24** | Amigos que já se falam no Discord | Um "ponto de encontro" visual para as noites, com telão e arcade |

**Secundário (pós-MVP):** comunidades e grupos de estudo que queiram um espaço próprio, e criadores que queiram organizar encontros.

**Fora do público do MVP:**
- menores de 18 anos ([ADR-0008](adr/0008-idade-minima-18.md));
- celulares: o MVP é desktop-first, e mobile é uma meta pós-MVP, condicionada a D5;
- empresas buscando escritório virtual.

## 3. Jornadas principais

| # | Jornada | Passos | Sucesso |
|---|---|---|---|
| J1 | **Primeira visita** | Abre o link → escolhe o nickname → declara 18+ e aceita os termos → "Colaí na resenha" → entra na Resenha com gente → personaliza o avatar no editor (salvo no navegador) | Na sala com o avatar próprio em < 3 min |
| J2 | **Voltar e encontrar a galera** | Abre o link (sessão lembrada) → vê os amigos online → entra na instância onde estão → vai até eles → conversa | Do link à conversa em < 30 s |
| J3 | **Puxar papo** | Vê alguém interessante → clica no avatar → vê o perfil curto → manda um oi no chat ou um emote → pede amizade | O pedido de amizade é aceito |
| J4 | **Ficar de boa** | Senta no sofá do telão ou na rede do terraço → a música ambiente toca → conversa de vez em quando → fica 1 h | Sessão longa com poucas ações (perfil Calmo) |
| J5 | **Estudar junto** (complementar) | Senta numa mesa de trabalho → marca o status "focado" → opcionalmente inicia um Pomodoro visível para a mesa | Volta outros dias para estudar |
| J6 | **Se proteger** | Alguém incomoda → silencia ou bloqueia em dois cliques → denuncia com o contexto anexado automaticamente | O incômodo some na hora; a denúncia chega à moderação |
| J7 | **Mudar o visual** | Abre o editor → muda roupa ou cor → todos na sala veem a mudança | A aparência é salva e vista por todos |

## 4. Pilares do produto

1. **Convivência.** Tudo serve para estar junto: assentos agrupados, pontos de encontro, emotes e chat próximo da cena.
2. **Expressão.** O avatar é identidade: corpo, estilo, cores e expressões, sempre legíveis (Art Bible §04).
3. **Lugar com alma.** Ambientes com climas diferentes e brasileiros, que parecem habitados.
4. **Segurança e acolhimento.** Bloquear, silenciar e denunciar são fáceis, e a moderação é ativa. Regras claras de convivência.
5. **Leveza.** Abre no navegador, roda em computador comum e custa zero para operar ([orçamento](infrastructure-budget.md)).

## 5. Escopo do MVP

O MVP é atingido em duas etapas ([roadmap](roadmap.md)): a **alpha fechada** (convidados, ~20–40 pessoas) e o **MVP público** (aberto a maiores de 18, dentro dos limites da franquia gratuita).

### No MVP

| Área | Alpha fechada | MVP público |
|---|---|---|
| **Autenticação** | Nickname + sessão do navegador (P1.2a), cadastro fechado até aprovação | + Turnstile sob suspeita, vinculação Google OIDC, cadastro aberto para 18+ |
| **Avatares** | Editor da P0.3, aparência salva localmente e vista por todos | idem |
| **A Resenha** | Uma sala (proposta B), até 25 pessoas por instância, até 2 instâncias | Até 30 por instância, até 4 instâncias |
| **Multiplayer** | Presença, movimento por clique e teclado, entrada e saída | + reconexão polida, telas de estado (cheia, econômico, fechada) |
| **Chat público** | Chat da sala, balão sobre o avatar + histórico curto, texto puro, sem links clicáveis | + filtro de termos graves, modo lento automático |
| **Emotes** | 6 emotes (acenar, rir, aplaudir, coração, dançar, pensar) | + emotes ligados aos assentos (brindar no balcão) |
| **Assentos** | Sentar e levantar nos 23 assentos, com ocupação autoritativa | idem |
| **Interações com mobiliário** | "Pedir café" (animação e balão), "jogar no arcade" (animação, sem minijogo), "ver o telão" (senta voltado para ele) | idem |
| **Perfis** | Nome, @handle, avatar, "desde", frase curta (60 caracteres) | + interesses (até 5 *tags* de uma lista fechada) |
| **Amizades** | Pedir, aceitar, recusar, desfazer; lista com presença | idem |
| **Moderação** | Silenciar (local), bloquear, denunciar com contexto; painel mínimo; expulsar e banir; papéis de moderador | + silenciamento temporário na sala, modo lento, registro de auditoria completo |
| **Música ambiente** | Uma trilha *lo-fi* original em loop, com volume e mudo | + trilhas por zona (terraço mais calmo) |
| **Conta e privacidade** | Exportar e excluir conta, política de privacidade, termos | idem, revisados juridicamente |

### Funcionalidades complementares avaliadas

| Funcionalidade | Avaliação | Decisão proposta |
|---|---|---|
| **Pomodoro** | Reforça J5 (estudar junto) com baixo custo: o temporizador roda no cliente e só o status "focado até 21h40" é difundido. Risco de puxar o produto para "ferramenta de produtividade" | **Pós-MVP imediato (P2)**, como status social na mesa de trabalho, não como painel de produtividade |
| **Compartilhamento de projetos** | Cartão "no que estou trabalhando" no perfil (texto + link). **Links trazem risco** de *phishing* e de conteúdo impróprio, e exigem moderação de URL | **Pós-MVP (P2)**, só depois de a moderação estar madura. Começa como texto, sem link clicável |
| **Minijogos** | Alto valor de diversão (arcade, totó, sinuca), mas cada minijogo é um produto: regras, sincronização, *anti-cheat* e arte. O totó e o arcade já existem como cenário | **Pós-MVP (P3)**, um por vez, começando por um assíncrono simples (ex.: placar do arcade) |

### Fora do MVP

- **Pessoas e plataformas:** menores de 18 anos; app mobile e otimização para celular.
- **Comunicação:**
  - voz e vídeo, incluindo vídeo no telão (*streaming*);
  - mensagens privadas e DMs;
  - links clicáveis no chat;
  - envio de imagens.
- **Mundo:**
  - salas criadas por usuários e editor de ambientes;
  - várias salas com transição (D21);
  - casa ou quarto próprio.
- **Economia:** moedas, loja e itens pagos.
- **Integrações:** Spotify, YouTube e Discord, além do login.
- **Produtividade:** quadro, documentos, tela compartilhada.
- **Acessibilidade:** leitor de tela no mundo (o editor e os menus seguem as boas práticas), e inglês e outros idiomas.

## 6. Requisitos funcionais

Cada requisito tem um identificador estável, referenciado no [backlog](backlog.md) e nos critérios de aceitação.

### Identidade e conta
- **RF-01** Entrada por nickname, sem senha, e-mail, convite ou OAuth obrigatório. A sessão opaca fica neste navegador ([ADR-0010](adr/0010-identidade-por-nickname.md), P1.2a). Não há recuperação de identidade nem provedor escolhido para a evolução futura.
- **RF-02** O cadastro exige declaração de 18+ e aceite dos termos e da política de privacidade. A data informada não é guardada.
- **RF-03** O nickname (3–20 caracteres, letras latinas, dígitos, `_ . -`) é único na sala pela forma canônica (sem acento, sem caixa, separadores unificados), inclusive durante a janela de reconexão, e passa por uma lista de reservados. O @handle separado fica para a P1.6 (perfis).
- **RF-04** A sessão de visitante dura até 30 dias de inatividade, é revogável e pode ser encerrada no navegador atual.
- **RF-05** Exportar os dados da conta (JSON) e excluir a conta, com efeito em até 7 dias ([segurança §11](security-and-safety.md#11-retenção-e-exclusão)).
- **RF-06** ~~Na alpha, só contas convidadas entram.~~ Substituído (decisão do proprietário, ADR-0010): sem convite. A alpha publicada usa visitantes, com tetos de entrada e interruptor de emergência.

### Avatar
- **RF-10** A aparência do visitante é salva no navegador e transmitida à sala; contas legadas conservam o fluxo anterior.
- **RF-11** O servidor saneia toda aparência recebida (`sanitizeLook`). Ninguém vê uma aparência inválida.
- **RF-12** Uma mudança de aparência aparece para todos na sala em < 1 s.

### Sala e multiplayer
- **RF-20** Entrar em A Resenha. Se a instância estiver cheia, entrar na próxima. Se todas estiverem cheias, mensagem clara.
- **RF-21** Ver os outros avatares com nome, aparência, direção e animação.
- **RF-22** Movimento por clique e por teclado, validado pelo servidor ([ADR-0004](adr/0004-movimento-orientado-a-eventos.md)).
- **RF-23** Reconexão automática que preserva a posição se a queda durar < 60 s.
- **RF-24** Uma aba por conta; a nova substitui a antiga com aviso.
- **RF-25** Telas de estado: cheia, modo econômico, fechada até HH:MM, versão desatualizada, banido.

### Chat e presença
- **RF-30** Chat público da sala, com até 200 caracteres. Balão sobre o avatar por alguns segundos e histórico das últimas 50 mensagens na sessão.
- **RF-31** O chat é texto puro: URLs não viram links, e nada de HTML ou Markdown.
- **RF-32** Mensagens de quem eu bloqueei ou silenciei não aparecem para mim, nem o balão.
- **RF-33** Lista de amigos com o estado online e a instância de sala.
- **RF-34** Indicador de digitação (desligado no modo econômico).

### Assentos, emotes e interações
- **RF-40** Sentar e levantar; assento ocupado não aceita outra pessoa; quem chega primeiro leva.
- **RF-41** 6 emotes com animação, visíveis para todos, respeitando os limites de frequência.
- **RF-42** Interações declaradas no formato de salas (`order`, `play`, `watch`, `rest`, `work`) executam uma animação ou estado visível para todos.

### Perfis e amizades
- **RF-50** Perfil curto ao clicar num avatar: nome, @handle, frase e "desde".
- **RF-51** Pedir, aceitar, recusar e desfazer amizade. Pedidos cruzados viram amizade.
- **RF-52** Quem me bloqueou não me vê na lista, não me pede amizade e não vê meu perfil.

### Moderação
- **RF-60** Silenciar alguém só para mim (sessão), bloquear (persistente) e denunciar (categoria + nota + contexto automático das últimas mensagens da sala).
- **RF-61** Moderadores podem silenciar na sala (5 min a 24 h), expulsar e banir (temporário ou permanente), com motivo obrigatório.
- **RF-62** Toda ação de moderação e de administração é registrada no log de auditoria, que só aceita inserções.
- **RF-63** O painel de moderação lista as denúncias e o contexto, e permite resolver e aplicar ações.
- **RF-64** Regras de convivência visíveis na entrada e no menu.

### Áudio
- **RF-70** Música ambiente original em loop, com volume e mudo persistentes. Não toca até a primeira interação (política de *autoplay*).
- **RF-71** Efeitos sonoros discretos (entrada, emote, mensagem), desligáveis.

## 7. Requisitos não funcionais

| Id | Requisito | Meta |
|---|---|---|
| RNF-01 | **Custo operacional** | R$ 0. Só franquias gratuitas; nenhum serviço pago habilitado ([orçamento](infrastructure-budget.md)) |
| RNF-02 | **Latência** de repasse no Brasil | p95 < 150 ms entre clientes em São Paulo e Recife (staging) |
| RNF-03 | **Desempenho do cliente** | 60 fps com 30 avatares em GPU desktop; ≥ 30 fps em GPU integrada (a medir, D5) |
| RNF-04 | **Carregamento** | Primeira carga < 3 MB comprimidos; interativo em < 4 s numa conexão de 10 Mbps |
| RNF-05 | **Disponibilidade** | Melhor esforço, dentro da franquia. Degradação previsível por modos ([ADR-0009](adr/0009-degradacao-e-falha-fechada.md)) |
| RNF-06 | **Hibernação** | Sala sem eventos hiberna; nenhum timer no servidor |
| RNF-07 | **Segurança** | Servidor autoritativo; validação de toda entrada; sessão segura; OWASP ASVS nível 1 como referência ([segurança](security-and-safety.md)) |
| RNF-08 | **Privacidade** | Minimização (sem e-mail por padrão), LGPD, sem rastreadores de terceiros |
| RNF-09 | **Legibilidade** | Avatar legível em todas as zonas (Art Bible §10); interface utilizável em 1280×720 |
| RNF-10 | **Compatibilidade** | Chrome, Edge e Firefox recentes no desktop; Safari a medir |
| RNF-11 | **Acessibilidade** | Editor e menus navegáveis por teclado, com contraste AA nos textos de interface |
| RNF-12 | **Idioma** | Português do Brasil |
| RNF-13 | **Qualidade** | CI com typecheck, testes unitários, contrato, integração e build; E2E multi-cliente antes de cada alpha ([qualidade](quality-strategy.md)) |
| RNF-14 | **Recuperação** | Reconexão automática; deploy sem perda de conta; *migrations* reversíveis por expansão |

## 8. Critérios de aceitação do MVP (verificáveis)

**Alpha fechada:** todos os itens abaixo, menos os marcados (MVP).

| # | Critério | Evidência |
|---|---|---|
| CA-01 | Duas pessoas em redes diferentes entram na mesma instância e se veem andar por clique e por teclado. Os caminhos chegam ao mesmo tile nos dois clientes | E2E com 2 navegadores + vídeo |
| CA-02 | Um cliente adulterado que envia teleporte, atravessa paredes ou anda mais rápido que o limite é corrigido (`move.reject` ou corte) e, se insistir, desconectado. Aumentar a frequência de envio não aumenta a distância aceita (≤ `0,75 + 3,52·T` tiles, [ADR-0004](adr/0004-movimento-orientado-a-eventos.md#orçamento-de-deslocamento-validação-de-velocidade)) | Teste de integração com cliente malicioso |
| CA-03 | Dez clientes disputam o mesmo assento: exatamente um senta e os outros recebem `seat_taken` | Teste de integração |
| CA-04 | Uma mensagem de chat com `<script>`, `javascript:` e HTML aparece como texto literal e nada executa | E2E + teste unitário do renderizador de chat |
| CA-05 | Bloquear alguém esconde as mensagens, o balão e o perfil dessa pessoa em < 1 s e o efeito persiste após recarregar | E2E |
| CA-06 | Uma denúncia chega ao painel com as últimas mensagens da sala anexadas; resolver e banir fecha a conexão do banido com 4007 e impede que ele volte | E2E |
| CA-07 | Um flood de 50 mensagens/s de um cliente é limitado; os outros na sala recebem no máximo a taxa permitida | Teste de integração |
| CA-08 | Uma sala ociosa por 30 s hiberna, e uma mensagem depois disso é processada com o estado intacto (posições, assentos) | Teste em staging + Analytics |
| CA-09 | Queda de rede de 20 s: o cliente reconecta sozinho e o avatar volta à mesma posição | E2E com rede simulada |
| CA-10 | Um teste de carga com 30 bots no perfil Típico por 15 min mantém p95 < 150 ms e o consumo projetado < 50% de cada franquia diária | Relatório de carga |
| CA-11 | Mudar a aparência no editor aparece para os outros em < 1 s; uma aparência inválida enviada à mão é saneada | E2E + integração |
| CA-12 | Excluir a conta remove perfil, aparência, amizades e sessões, e anonimiza o autor nas denúncias e nos logs | Teste de integração sobre o D1 |
| CA-13 | Com as franquias simuladas esgotadas, a página carrega e mostra "fechada até 21h" | Teste com o modo forçado |
| CA-14 (MVP) | Cadastro com Turnstile; texto jurídico revisado publicado | Revisão do proprietário |
| CA-15 (MVP) | 50 bots em 2 instâncias por 30 min sem erro e dentro do orçamento | Relatório de carga |

## 9. Indicadores de sucesso

**Alpha fechada** (4 semanas, 20–40 convidados):

| Indicador | Meta | Medição |
|---|---|---|
| Ativação: convidado que entrou com o avatar próprio | ≥ 80% | D1 (contas com aparência salva) |
| Retenção D7 | ≥ 35% | Sessões por conta |
| Sessão mediana | ≥ 20 min | Duração das conexões |
| Sessões com interação social (chat ou emote com outra pessoa presente) | ≥ 60% | Contadores da sala, sem conteúdo |
| Amizades por usuário ativo | ≥ 2 | D1 |
| Denúncias por 100 horas-pessoa | Acompanhar; toda denúncia resolvida em < 24 h | Painel |
| Sessões sem erro fatal | ≥ 99% | Erros de cliente agregados |
| Pico de consumo diário da franquia mais pressionada | < 50% | `usage_daily` + Analytics |
| Satisfação ("indicaria a um amigo?", 0–10) | NPS ≥ 30 | Formulário opcional |

**MVP público:** retenção D30 ≥ 15%, ≥ 3 encontros semanais de grupos recorrentes e consumo < 70% da franquia no pico.

**Métricas são agregadas e sem conteúdo.** Nenhum texto de chat entra em análises; não há rastreadores de terceiros (RNF-08).
