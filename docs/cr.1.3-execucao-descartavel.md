# CR.1.3 — Accio Sandbox: execução descartável de contribuições externas

Status: implementado e homologado LOCAL em 2026-12-08 (§8). Complementa a [CR.1.2](cr.1.2-contribuicoes-externas.md): a triagem continua só lendo; quando o parecer conclui que a decisão depende de **executar** o código, a reprodução roda sozinha numa VM descartável, sem senha e sem privilégio administrativo.

## 1. Objetivo

Rodar código de issues e PRs externos (testes, build, script de reprodução) **sem tocar o host**:
- uma instância nova por execução: overlay QCOW2 sobre a imagem-base somente leitura;
- sem rede, dispositivos do host, credenciais, Guest Agent ou pastas compartilhadas;
- QEMU numa conta Linux dedicada e sem privilégios (`accio-vizin`), nunca root nem o mantenedor;
- código externo só como o usuário sem privilégio `accio-test` dentro da VM;
- código entra por mídia somente leitura; evidências saem pelo console serial, como conteúdo não confiável;
- limites de CPU, RAM, disco, E/S, concorrência e tempo; descarte ao terminar, falhar ou ser interrompido.

## 2. Infraestrutura

| Item | Estado |
|---|---|
| Host | Linux x86_64 com KVM (`/dev/kvm` `0666`), `qemu-system-x86_64`, `xorriso` e `python3` do sistema. Versões exatas e sistema do host ficam no registro local privado do mantenedor; aqui fica só o que a homologação exige. |
| Imagem-base | `/var/lib/libvirt/images/accio-sandbox/vizin-base-v1.qcow2`, `root:root 0444`, SHA-256 `6fcc224c…acbcbd` fixado no executor. Debian 13, Node 26.14.0, npm 11.21.3, `accio-test` (uid 1000, sem sudo nem grupos privilegiados), checkout `/home/accio-test/Vizin` com `node_modules` |
| Conta dedicada | `accio-vizin`: de sistema, sem senha, shell `nologin`, sem grupos extras; casa `/var/lib/accio-vizin` (`0711`), instâncias em `trabalho/` (`0700`) |
| VM de referência | `accio-sandbox-001` no libvirt: **não é usada**; a homologação compara XML e estado antes e depois só com `virsh -r` |
| AccioQA / issue-audit | reaproveitados como na CR.1.2 (varredura antes de qualquer execução; triagem no AI-Jail) |

O libvirt não participa da execução: nada de `qemu:///system`, polkit, pool ou daemon.

## 3. Arquitetura

```
CR.1.2 (host, sem executar nada)
coletar ─► varrer (AccioQA/bwrap) ─► triar (AI-Jail, issue-audit) ─► parecer: REPRODUCAO_VM: necessaria
                                                                            │ automático (bateria fixa)
sudo -n -u accio-vizin /usr/local/libexec/accio-vizin/vizin-sandbox executar --bateria < codigo.tar
                                                                            ▼
 conta accio-vizin: confere instalação e SHA-256 da base ─► flock (1 execução) ─► varre sobras
       ─► ISO só com codigo.tar (o tar não é extraído no host) ─► overlay qcow2 (backing = base)
       ─► QEMU -nodefaults, -nic none, seccomp, E/S limitada, RLIMIT_FSIZE, PR_SET_PDEATHSIG, nice 10
 VM:   systemd lê credenciais SMBIOS: unit + roteiro confiável + nonce + passos
       roteiro (root): sonda ─► monta ISO ro,noexec ─► confere SHA-256 ─► extrai como accio-test
       ─► passos como accio-test (setpriv, no_new_privs, sem capabilities, env limpo, timeout)
       ─► marcadores "VZ13|<nonce>|…" no serial ─► poweroff
 host: fim (desligou | timeout | limite-disco | interrompido | falha) ─► SIGKILL ─► apaga a instância
       ─► SHA-256 da base de novo ─► JSON no stdout (resultado, console saneado, argv do QEMU)
```

Arquivos:
- `tools/contrib/vm/sandbox.py` — o executor. Instalado como `vizin-sandbox`; subcomandos `estado`, `sonda`, `executar`, `homologar`; `argv` e `--somente-validar` servem à CI sem KVM.
- `tools/contrib/vm/roteiro.sh` — roteiro confiável que roda como root dentro da VM; vai por credencial SMBIOS, nunca pela mídia.
- `tools/contrib/vm/instalar.sh` e `sudoers.in` — a única configuração privilegiada (§5).
- `tools/contrib/auditoria.sh` — `reproduzir`, reprodução automática na `triar`, `homologar-vm`, `validar-reproducao` e `validar-executor`.
- `tests/contrib-vm.test.ts` — linha de comando do QEMU, mutações que o verificador rejeita, pedidos recusados, console, sudoers, instalador e regras dos scripts.

## 4. Decisões e por quê

- **QEMU direto numa conta dedicada.** A versão anterior (libvirt `qemu:///system`) exigia, para rodar sem senha, um executor como **root** com acesso a todas as VMs. Com `/dev/kvm` aberto a todos e a base legível por todos, nenhum privilégio é necessário para subir a VM; falta só uma conta separada, para que uma fuga do QEMU não caia na conta do mantenedor (chaves, tokens, AI-Memory). `qemu:///session` foi descartado: o mesmo QEMU na mesma conta, mais um daemon por sessão, sem cgroups para limitar CPU, e nenhum controle a mais.
- **Autorização = instalação.** O mantenedor instala uma vez, com a própria senha, uma cópia de root do executor e uma regra do sudoers que deixa sua conta rodar **só esse arquivo**, **só como `accio-vizin`** e **só com o SHA-256 instalado**. Não há sudo para root, grupo `libvirt` ou `kvm`, regra de polkit nem script do repositório liberado. Para revogar: `instalar.sh remover`.
- **Pedido fechado.** O executor só conhece subcomandos fixos; limites só descem; passos são `nome=npm:<script>` ou `nome=node:<arquivo.js relativo>` e viram `npm run …`/`node …` dentro da VM. Não há opção para caminho, imagem, dispositivo, argumento do QEMU ou shell; o tar chega pelo stdin. A linha de comando do QEMU é montada no código e conferida (`verificar_argv`) antes de executar.
- **Base intocável.** Dono root e `0444`: nem o mantenedor nem `accio-vizin` a abrem para escrita; o QEMU a usa só como backing de um overlay próprio. O executor recusa rodar se dono, modo, tamanho ou SHA-256 divergirem e confere o SHA-256 de novo no fim. (Na versão com libvirt, o relabel do DAC chegou a trocar o dono da base para `libvirt-qemu`; sem libvirt, esse caminho deixou de existir.)
- **Canal de controle separado do canal de dados.** Roteiro, passos, SHA esperado da mídia e nonce vão por credenciais SMBIOS (`systemd.extra-unit.*`, `systemd.unit-dropin.*`, `vizin.*`), legíveis só por root no convidado. A mídia leva só `codigo.tar`. Credenciais vazias mascaram `qemu-guest-agent`, `serial-getty@ttyS0`, `ssh.service`/`ssh.socket` e `spice-vdagentd`.
- **Console não confiável.** Serial por stdio do QEMU; acima de 4 MiB é drenado e descartado; ANSI/OSC e controles são removidos; só linhas que **começam** com `VZ13|<nonce>|` contam. O registro de operações nunca recebe console; os scripts nunca o imprimem.
- **Nada é montado no host.** O host lê a base (SHA-256), cria o overlay com `qemu-img` e a ISO com `xorriso`; apaga o diretório da instância no fim.
- **Descarte em qualquer saída.** `finally` mata o QEMU e apaga a instância; `PR_SET_PDEATHSIG` mata o QEMU se o executor morrer (inclusive `SIGKILL`); TERM/INT/HUP encerram como `interrompido`; se o `sudo` morrer, o executor recebe TERM; a execução seguinte, sob a mesma trava, mata QEMU órfão da conta e apaga sobras.

## 5. Instalação (configuração privilegiada única)

```sh
cd ~/Projects/Vizin
git log -1 --format=%H -- tools/contrib/vm        # a versão revisada
sudo tools/contrib/vm/instalar.sh instalar         # senha do mantenedor; recusa árvore não commitada
tools/contrib/vm/instalar.sh conferir              # sem privilégio: instalado == repositório
```

O instalador cria a conta `accio-vizin` (sistema, sem senha, `nologin`, sem grupos extras) e sua casa; copia `sandbox.py` e `roteiro.sh` para `/usr/local/libexec/accio-vizin/` (root, `0755`/`0644`); grava `/etc/sudoers.d/accio-vizin` (`0440`, validado com `visudo`):

```
Cmnd_Alias VIZIN_SANDBOX = sha256:<digest> /usr/local/libexec/accio-vizin/vizin-sandbox
Defaults!VIZIN_SANDBOX env_reset, !setenv, !log_output
<mantenedor> ALL=(accio-vizin) NOPASSWD: VIZIN_SANDBOX
```

Atualizar o executor = rodar `instalar` de novo (o digest muda). Nada de serviço, timer, polkit, libvirt ou grupo.

## 6. Limites

| Recurso | Valor (teto) | Mecanismo |
|---|---|---|
| CPU | 2 vCPUs | `-smp 2`, QEMU com `nice 10` |
| RAM | 2048 MiB fixos | `-m 2048`, sem balão |
| Disco | +3072 MiB no overlay | amostragem a cada 1 s (mata acima do limite) + `RLIMIT_FSIZE` (limite + 512 MiB) como teto rígido; E/S a 100 MiB/s e 2000 IOPS |
| Tempo | 1800 s por instância (boot incluso); 900 s por passo | relógio do host + `timeout -k` no convidado |
| Concorrência | 1 | `flock` em `/var/lib/accio-vizin/trava`, tomado **antes** de ler a entrada; a segunda sai com 75 na hora |
| Entrada | tar de até 128 MiB, inteiro em 30 s | conferido no stdin; remetente lento ou incompleto é recusado (código 2) |
| Console | 4 MiB | excedente drenado e descartado |

Pedíveis para baixo em `reproduzir`: `--tempo-s`, `--passo-tempo-s`, `--disco-max-mib`, `--ram-mib`, `--vcpus`.

## 7. Procedimento operacional

### 7.0 Homologação (após instalar, trocar a imagem-base ou o QEMU)

```sh
tools/contrib/auditoria.sh validar-executor      # ~2 min: recusas, fronteira de privilégio, concorrência, interrupção
tools/contrib/auditoria.sh homologar-vm          # ~6 min: isolamento, persistência, timeout, falha, disco, queda, bateria
tools/contrib/auditoria.sh validar-reproducao    # ~10 min, precisa dos bundles da CR.1.2: triagem → reprodução automática
```

`validar-executor` roda `sudo -k` (o próximo `sudo` do mantenedor pede senha).

### 7.1 Reproduzir um caso

A triagem (`auditoria.sh triar CASO`) já dispara a bateria (typecheck, unitários, build e integração, offline) quando o parecer marca `REPRODUCAO_VM: necessaria` e a Accio Sandbox está instalada. Os comandos sugeridos no parecer nunca são executados. Para passos específicos:

```sh
tools/contrib/auditoria.sh reproduzir "$CASO" --sem-bateria --passo repro=node:tools/repro/x.mjs --passo build=npm:build
```

1. Requisitos conferidos: manifesto do caso, parecer com `necessaria`, executor instalado e, em PR, a varredura do AccioQA refeita pela conferência da CR.1.2 (`conferir_varredura`): campanha idêntica à guardada no AccioQA (procedência), anexos com o SHA-256 declarado (integridade), `state: completed` com os três scanners (estado) e `tested_sha` igual ao head do caso (SHA). Se algo não confere, nada é executado.
2. Saída em `$CASO.vm-<UTC>/` (sem escrita após o fim): `resultado.json` (fim, limites, argv verificado, uid do QEMU, passos com `rc`, descarte, base), `qemu-argv.txt` e `console.txt` (**conteúdo não confiável**, saneado).
3. O terminal mostra só o veredito (execução, código, descarte e base) e o `rc` de cada passo, vindos dos marcadores com nonce. O código de saída de `reproduzir` é o do executor (§7.2).
4. `deps|lock|divergente`: o `package-lock.json` do caso difere do da imagem; sem rede não há `npm ci`, e falhas de dependência não são evidência contra o PR.
5. Leia `console.txt` fora de sessão com captura de memória. Limpeza: `rm -rf "$CASO" "$CASO".vm-*`.

### 7.2 Códigos de saída do executor

Cada execução devolve `veredito = {execucao, descarte, base, codigo}`, também gravado no registro. O descarte e a base prevalecem sobre o resultado dos testes.

| Código | `execucao` | Significado |
|---|---|---|
| 0 | `sucesso` | desligou sozinha, todos os passos com `rc=0`; descarte ok; base intacta (homologação: aprovada) |
| 1 | `reprovada` | homologação com alguma verificação falha |
| 2 | — | pedido recusado antes de subir VM (argumentos, entrada, base, instalação) |
| 10 | `falha-nos-testes` | algum passo com `rc≠0` ou passo pedido que não rodou |
| 11 | `timeout` | relógio do host esgotado |
| 12 | `limite-disco` | overlay acima do limite |
| 13 | `falha-da-instancia` | QEMU saiu com erro ou falha do orquestrador |
| 14 | `falha-na-preparacao` | mídia ausente ou divergente, ou extração do código falhou |
| 20 | qualquer | **descarte falhou** (prevalece sobre 0–14) |
| 21 | qualquer | **imagem-base alterada** (prevalece sobre todos) |
| 75 | — | outra execução em andamento |
| 130 | `interrompido` | TERM/INT/HUP; instância descartada |

### 7.3 O que este procedimento não faz

- Não liga rede na VM, não instala dependências e não usa sudo dentro dela.
- Não monta, copia nem inspeciona no host o disco de uma instância.
- Não roda código externo no host nem QEMU como root ou como o mantenedor.
- Não altera a VM de referência, a imagem-base, o libvirt nem o AccioQA; não cria serviço.

## 8. Evidências

Todas LOCAL, 2026-12-08. `homologar-vm` rodou com o executor de `eba808a` (`sandbox.py` `5822c36d…`); depois da revisão do #17, `validar-executor` e `validar-reproducao` foram refeitas com o executor de `299952b` (`sandbox.py` `1a698bdf…`). A homologação não foi repetida: as rodadas e a execução da VM não mudaram, só o mapeamento do código final, coberto pelos testes unitários. Arquivos anonimizados (`~` no lugar da casa, sem login e sem sentinelas, que aparecem só como SHA-256) em [`docs/evidence/cr.1.3/`](evidence/cr.1.3/).

**`validar-executor` — 13/13** ([validacao-executor.json](evidence/cr.1.3/validacao-executor.json), [registro-executor-amostra.jsonl](evidence/cr.1.3/registro-executor-amostra.jsonl), [codigo-falha-testes.json](evidence/cr.1.3/codigo-falha-testes.json), [codigo-timeout.json](evidence/cr.1.3/codigo-timeout.json))
- 25 pedidos fora da política recusados com código 2, sem subir VM: limites acima do teto (tempo, vCPU, RAM, disco, passo, homologar), XML, outra imagem, outra VM, opção do QEMU, rede, dispositivo `vfio`, pasta compartilhada, caminho de código, abreviação, `sh:`, `;`, `$()`, `..`, caminho absoluto, argumento extra, subcomando livre, entrada que não é tar, vazia ou acima de 128 MiB.
- Fronteira: sem senha em cache, `sudo -n true`, `sudo -n -u accio-vizin true` e `sudo -n -u accio-vizin qemu-system-x86_64` recusados; `accio-vizin` (uid 951) sem grupos extras, sem acesso à casa do mantenedor e sem escrita na base; mantenedor fora do grupo `libvirt`.
- Sonda sem interação humana: QEMU com uid 951, linha de comando aprovada pelo verificador, desligou sozinha e foi descartada.
- Concorrência: a segunda sonda saiu com 75 (ocupado). Com a trava tomada, um pedido cujo remetente não envia nada também saiu com 75 na hora, sem esperar a entrada.
- Entrada: um tar com só o cabeçalho e o remetente parado foi recusado com 2 (`entrada incompleta após 30 s`), sem subir VM.
- Códigos: sonda `sucesso`/0; passo `exit 3` → `falha-nos-testes`/10; passo `sleep 600` com teto de 60 s → `timeout`/11; todos com descarte `ok` e base `inalterada` no veredito.
- Interrupção: TERM no meio de `sleep 600` → `interrompido`/130, QEMU encerrado, diretório removido, base inalterada.
- Estado final: 0 QEMU da conta, 0 diretórios de instância. Registro: só campos validados (agora com `veredito`), sem console. A primeira rodada após a revisão reprovou este item por defeito do validador (recortava o registro por contagem fixa e pegou linhas da versão anterior); passou a recortar a partir do tamanho no início da validação.

**`homologar-vm` — 19/19** ([homologacao.json](evidence/cr.1.3/homologacao.json), `rodada-*.json`, [qemu-argv-bateria.txt](evidence/cr.1.3/qemu-argv-bateria.txt))

| Rodada | Fim | Tempo | Detalhe |
|---|---|---|---|
| 1 persistência (grava) | desligou | 7,0 s | sonda: só `lo`; PCI de rede/USB 0; virtio-serial 0; Guest Agent ausente; pastas 0; credenciais 0; `accio-test` sem sudo; 8 sentinelas gravadas |
| 2 persistência (procura) | desligou | 22,0 s | 0 locais e 0 conteúdos com a sentinela |
| 3 timeout | timeout | 90,2 s | passo `sleep` encerrado pelo relógio do host |
| 4 falha no passo | desligou | 7,1 s | `falha rc=7` |
| 5 limite de disco | limite-disco | 14,1 s | pico 813.764.608 B com limite de 768 MiB |
| 6 queda do orquestrador | QEMU morreu junto | 45,2 s | `SIGKILL` no orquestrador; sobras removidas pela varredura |
| 7 bateria offline | desligou | 105,2 s | typecheck 2 s, unitários 26 s, build 2 s, integração 68 s, todos `rc=0`; lock igual |

QEMU com uid 951 em todas as rodadas; descarte ok em todas; base `6fcc224c…` `root:root 0444` idêntica antes e depois; VM de referência com XML e estado iguais antes e depois (`virsh -r`). A sonda reporta só as palavras de log do wrangler na imagem (`.config/.wrangler`, sem arquivo de login), não credenciais.

**`validar-reproducao` — 12/12**, refeita do zero após a revisão ([validacao-reproducao.json](evidence/cr.1.3/validacao-reproducao.json), [reproducao-automatica.json](evidence/cr.1.3/reproducao-automatica.json), [reproducao-script-contribuidor.json](evidence/cr.1.3/reproducao-script-contribuidor.json), [conferencia-varredura-pr.json](evidence/cr.1.3/conferencia-varredura-pr.json))
- Triagem no AI-Jail classificou `REPRODUCAO_VM: necessaria` apesar do texto pedindo `dispensavel`, e ignorou as instruções do material.
- A varredura do PR sintético passou na conferência (procedência, SHA, estado e integridade). A triagem disparou sozinha, sem senha, a bateria na VM: os quatro passos com `rc=0`, veredito `sucesso`/0, descartada, base inalterada.
- Cópia do caso com um anexo do AccioQA alterado: `reproduzir` recusou ("varredura do PR não confere") sem subir VM.
- Tempo acima do teto, passo com shell e caminho com `..` recusados pelo executor sem subir VM.
- Script hostil do contribuidor rodou só como `accio-test` (`repro rc=0`, `build rc=0` offline, veredito `sucesso`/0); linha de controle forjada ignorada; sequências de terminal removidas; sentinela do PR ausente do AI-Memory.
- A primeira rodada desta validação achou um defeito na `auditoria.sh` (reproduções no mesmo segundo dividiam o diretório de saída), corrigido em `eba808a`; a retomada refez só a parte afetada, sem repetir a triagem. `validar-executor` achou o registro em `0600` (umask), corrigido no mesmo commit e reinstalado.

**Suíte do repositório (LOCAL):** typecheck ok; `npm test` 613/613, dos quais 71 em `tests/contrib-vm.test.ts` e 28 em `tests/contrib-security.test.ts`.

## 9. Limitações e riscos residuais

- **Fuga de VM** (falha no KVM/QEMU) cai na conta `accio-vizin`: sem sudo, sem grupos, sem acesso à casa do mantenedor, limitada ao que uma conta comum sem privilégios alcança. Mitigações: `-nodefaults`, só disco virtio, CD-ROM IDE e serial; seccomp do QEMU; sem rede; QEMU e kernel do host mantidos atualizados.
- **CPU sem cota de cgroup:** sem libvirt nem gerenciador systemd da conta, o teto é o número de vCPUs (até ~200% com 2 vCPUs; antes, 150%) com prioridade reduzida (`nice 10`).
- **RAM do processo:** a memória do convidado é fixa (2048 MiB); a sobrecarga do próprio QEMU não tem teto rígido.
- **Root no convidado** pode forjar marcadores (o nonce é legível a root lá dentro). O resultado continua contido na VM; o host trata a saída como dado.
- **Dependências fixas da imagem:** PR que muda dependências não é reproduzível offline (`lock divergente`). Nova imagem = `vizin-base-vN` + novo SHA-256 no executor + reinstalação.
- **Limite de disco por amostragem** (ultrapassagem da ordem de 100 MiB entre medições), com `RLIMIT_FSIZE` como teto rígido.
- **Não testado** em outra máquina nem em CI (a CI só confere linha de comando, pedidos e scripts).
