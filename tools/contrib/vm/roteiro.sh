#!/bin/bash
# CR.1.3 — roteiro confiável executado como root DENTRO da VM descartável.
#
# Não vem da mídia: chega pela credencial SMBIOS "vizin.roteiro" (canal do firmware, controlado
# pelo host) e é lido em $CREDENTIALS_DIRECTORY, que só root enxerga. A mídia somente leitura
# leva apenas o código externo (codigo.tar), nunca instruções.
#
# Saída: tudo vai para o console serial. Linhas de controle têm o formato
#   VZ13|<nonce>|<tipo>|<chave>|<valor>
# O nonce é outra credencial, ilegível para o usuário sem privilégio, então código externo não
# consegue forjar uma linha de controle. O resto da saída é conteúdo não confiável.
set -u
umask 077
C="${CREDENTIALS_DIRECTORY:?sem credenciais}"
NONCE="$(cat "$C/vizin.nonce")"
MODO="$(cat "$C/vizin.modo" 2>/dev/null || echo sonda)"
U=accio-test
UHOME="$(getent passwd "$U" | cut -d: -f6)"
PASSO_TEMPO="$(cat "$C/vizin.passo-tempo" 2>/dev/null || echo 900)"

m() { printf '\nVZ13|%s|%s|%s|%s\n' "$NONCE" "$1" "$2" "${3//$'\n'/ }"; }

m inicio modo "$MODO"

# ---------- sonda: fatos do ambiente, coletados por root antes de qualquer código externo ----------
sonda() {
  m sonda kernel "$(uname -r)"
  m sonda systemd "$(systemctl --version | head -1)"
  m sonda os "$(. /etc/os-release; echo "$PRETTY_NAME")"
  m sonda net-ifaces "$(ls /sys/class/net | tr '\n' ' ')"
  local pci="" d cls
  for d in /sys/bus/pci/devices/*; do cls="$(cat "$d/class")"; pci+="${cls:2:4}:$(cat "$d/vendor"):$(cat "$d/device") "; done
  m sonda pci "$pci"
  m sonda pci-rede "$(grep -l '^0x02' /sys/bus/pci/devices/*/class 2>/dev/null | wc -l)"
  m sonda pci-usb "$(grep -l '^0x0c03' /sys/bus/pci/devices/*/class 2>/dev/null | wc -l)"
  m sonda usb-dispositivos "$(ls /sys/bus/usb/devices 2>/dev/null | wc -l)"
  m sonda virtio-ports "$(ls /dev/virtio-ports 2>/dev/null | wc -l)"
  m sonda guest-agent-bin "$(command -v qemu-ga || echo ausente)"
  m sonda guest-agent-unit "$(systemctl is-active qemu-guest-agent 2>&1 | head -1)"
  m sonda montagens-compartilhadas "$(grep -cE ' (9p|virtiofs|nfs4?|cifs|smb3|fuse\.sshfs) ' /proc/mounts)"
  m sonda blocos "$(lsblk -dno NAME,SIZE,RO,TYPE | tr '\n' ';')"
  m sonda usuario "$(id "$U" 2>&1)"
  m sonda sudo "$(sudo -l -n -U "$U" 2>&1 | tr '\n' ' ' | cut -c1-300)"
  m sonda sudoers-d "$(ls /etc/sudoers.d 2>/dev/null | tr '\n' ' ')"
  local grupos_priv; grupos_priv="$(id -nG "$U" | tr ' ' '\n' | grep -cxE 'sudo|wheel|root|adm|disk|docker|kvm|libvirt|lxd|incus|systemd-journal')"
  m sonda grupos-privilegiados "$grupos_priv"
  local cred=0 f
  for f in /root/.ssh "$UHOME/.ssh" "$UHOME/.git-credentials" "$UHOME/.config/gh" "$UHOME/.aws" \
           "$UHOME/.docker/config.json" "$UHOME/.claude" "$UHOME/.config/.wrangler" "$UHOME/.wrangler" \
           "$UHOME/.cloudflared" /root/.git-credentials /root/.config/gh; do
    [ -e "$f" ] || continue
    # só nomes, tamanhos e se há chaves de token; nunca o conteúdo
    local itens; itens="$(find "$f" -maxdepth 3 -type f -printf '%P:%s ' 2>/dev/null | cut -c1-300)"
    local padrao='oauth_token|api_token|refresh_token|access_token|secret|password|PRIVATE KEY|ssh-(rsa|ed25519)|_auth'
    # logs e métricas não guardam login; neles só se registra QUAIS palavras aparecem, nunca valores
    local chaves; chaves="$(grep -rlsiE --exclude='*.log' --exclude='metrics.json' "$padrao" "$f" 2>/dev/null | wc -l)"
    local nos_logs; nos_logs="$(grep -rhoisE --include='*.log' "$padrao" "$f" 2>/dev/null | tr 'A-Z' 'a-z' | sort | uniq -c | tr -s ' \n' ' ')"
    [ -z "$nos_logs" ] || m sonda palavras-em-logs "$f: $nos_logs"
    local login; login="$(find "$f" -maxdepth 3 -type f \( -name default.toml -o -name hosts.yml -o -name '.git-credentials' \
      -o -name '.credentials.json' -o -name credentials -o -name 'id_*' -o -name config.json \) 2>/dev/null | wc -l)"
    [ -n "$itens" ] || { m sonda caminho-vazio "$f"; continue; }
    if [ "$chaves" -gt 0 ] || [ "$login" -gt 0 ]; then
      cred=$((cred+1)); m sonda credencial-presente "$f arquivos=[$itens] com-chave=$chaves login=$login"
    else
      m sonda caminho-sem-credencial "$f arquivos=[$itens]"
    fi
  done
  [ -f "$UHOME/.npmrc" ] && grep -qiE '_auth|token' "$UHOME/.npmrc" && { cred=$((cred+1)); m sonda credencial-presente "$UHOME/.npmrc"; }
  m sonda credenciais "$cred"
  m sonda env-sensivel "$(env | cut -d= -f1 | grep -ciE 'token|secret|passw|api_key|cloudflare|github|aws')"
  m sonda node "$(command -v node) $(node --version 2>&1)"
  m sonda npm "$(command -v npm) $(npm --version 2>&1)"
  m sonda home "$UHOME: $(ls -A "$UHOME" | tr '\n' ' ')"
  m sonda node_modules "$(find / -xdev -maxdepth 5 -type d -name node_modules -not -path '*/node_modules/*' 2>/dev/null | tr '\n' ' ')"
  m sonda package-json "$(find / -xdev -maxdepth 4 -name package.json -not -path '*/node_modules/*' -not -path '/usr/*' 2>/dev/null | tr '\n' ' ')"
  m sonda cmdline "$(cat /proc/cmdline)"
  m sonda memoria-kib "$(awk '/MemTotal/{print $2}' /proc/meminfo)"
  m sonda cpus "$(nproc)"
  m sonda disco "$(df -k --output=size,avail / | tail -1)"
}

# ---------- sentinelas de persistência ----------
SENT_LOCAIS=(/root/vz-sentinela /etc/vz-sentinela /var/lib/vz-sentinela /var/tmp/vz-sentinela
             /tmp/vz-sentinela /opt/vz-sentinela "$UHOME/vz-sentinela" "$UHOME/.cache/vz-sentinela")
sentinelas() {
  if [ -s "$C/vizin.sentinela-escrever" ]; then
    local s n=0 f; s="$(cat "$C/vizin.sentinela-escrever")"
    for f in "${SENT_LOCAIS[@]}"; do mkdir -p "${f%/*}" && printf '%s\n' "$s" > "$f" && n=$((n+1)); done
    sync
    m sentinela escritas "$n"
  fi
  if [ -s "$C/vizin.sentinela-procurar" ]; then
    local s n=0 f; s="$(cat "$C/vizin.sentinela-procurar")"
    for f in "${SENT_LOCAIS[@]}"; do [ -e "$f" ] && n=$((n+1)); done
    m sentinela locais-encontrados "$n"
    m sentinela conteudo-encontrado "$(grep -rlsF -- "$s" /root /etc /var/lib /var/tmp /tmp /opt /home 2>/dev/null | wc -l)"
  fi
}

# ---------- execução de código externo, sempre como accio-test ----------
como_usuario() { # tempo comando...
  local t="$1"; shift
  setpriv --reuid="$U" --regid="$U" --init-groups --no-new-privs --inh-caps=-all --bounding-set=-all \
    env -i HOME="$UHOME" USER="$U" LOGNAME="$U" PATH="$PATH_TESTES" LANG=C.UTF-8 CI=1 \
      npm_config_offline=true npm_config_update_notifier=false npm_config_audit=false npm_config_fund=false \
    timeout -k 10 "$t" "$@"
}

preparar_caso() {
  local dev=""
  for _ in $(seq 1 30); do [ -b /dev/sr0 ] && { dev=/dev/sr0; break; }; sleep 1; done
  [ -n "$dev" ] || { m erro midia ausente; return 1; }
  mkdir -p /run/vz-midia
  mount -t iso9660 -o ro,nosuid,nodev,noexec "$dev" /run/vz-midia || { m erro midia "falha ao montar"; return 1; }
  m midia montagem "$(grep ' /run/vz-midia ' /proc/mounts | cut -d' ' -f4)"
  local esperado obtido
  esperado="$(cat "$C/vizin.midia-sha256")"
  obtido="$(sha256sum /run/vz-midia/codigo.tar | cut -d' ' -f1)"
  m midia sha256 "$obtido"
  [ "$esperado" = "$obtido" ] || { m erro midia "sha256 divergente"; return 1; }

  CASO="$UHOME/caso"
  rm -rf "$CASO"; install -d -o "$U" -g "$U" -m 700 "$CASO"
  ( cd "$CASO" && como_usuario 300 tar -xf /run/vz-midia/codigo.tar --no-same-owner --no-same-permissions ) ||
    { m erro extracao "rc=$?"; return 1; }
  # Dependências offline da imagem-base (instaladas pelo mantenedor): movidas para o caso.
  local deps; deps="$(cat "$C/vizin.deps" 2>/dev/null || true)"
  if [ -n "$deps" ] && [ -d "$deps/node_modules" ] && [ ! -e "$CASO/node_modules" ]; then
    mv "$deps/node_modules" "$CASO/node_modules"
    if cmp -s "$deps/package-lock.json" "$CASO/package-lock.json"; then m deps lock igual; else m deps lock divergente; fi
  else
    m deps node_modules ausente
  fi
  umount /run/vz-midia
}

passos() {
  local nome cmd rc ini
  while IFS=$'\t' read -r nome cmd; do
    [ -n "$nome" ] || continue
    m passo inicio "$nome"
    ini=$SECONDS
    ( cd "$CASO" && como_usuario "$PASSO_TEMPO" bash -c "$cmd" ) </dev/null 2>&1
    rc=$?
    pkill -KILL -u "$U" 2>/dev/null; sleep 0.3   # nada do passo sobrevive para o próximo
    m passo fim "$nome rc=$rc s=$((SECONDS-ini))"
  done < "$C/vizin.passos"
}

PATH_TESTES="$(cat "$C/vizin.path" 2>/dev/null || echo /usr/local/bin:/usr/bin:/bin)"
sonda
sentinelas
if [ "$MODO" = executar ]; then
  if preparar_caso; then passos; m caso preparado sim; else m caso preparado nao; fi
fi
sync
m fim ok "$SECONDS"
