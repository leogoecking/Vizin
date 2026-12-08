#!/usr/bin/env bash
# CR.1.3 — configuração privilegiada única da Accio Sandbox (Vizin).
#
#   sudo tools/contrib/vm/instalar.sh instalar   # autorização manual (senha), uma vez por versão
#   sudo tools/contrib/vm/instalar.sh remover
#        tools/contrib/vm/instalar.sh conferir   # sem privilégio: o instalado bate com o repositório?
#
# Faz só isto:
#   1. conta de sistema accio-vizin: sem senha, sem shell, sem grupos extras (o /dev/kvm é 0666);
#      casa /var/lib/accio-vizin (0711) com trabalho/ (0700) para overlays e mídias descartáveis;
#   2. cópia de root do executor em /usr/local/libexec/accio-vizin/ (o repositório não roda lá);
#   3. /etc/sudoers.d/accio-vizin: o mantenedor roda sem senha só esse arquivo (SHA-256), só como
#      accio-vizin. Nada roda como root depois da instalação.
# Não toca em libvirt, polkit, grupos do mantenedor, serviços, rede, VM de referência nem na base.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTA=accio-vizin
CASA=/var/lib/accio-vizin
DEST=/usr/local/libexec/accio-vizin
SUDOERS=/etc/sudoers.d/accio-vizin

die() { printf 'instalar: %s\n' "$*" >&2; exit 1; }

conferir() {
  local rc=0 par src dst
  for par in sandbox.py:vizin-sandbox roteiro.sh:roteiro.sh; do
    IFS=: read -r src dst <<<"$par"
    if [ "$(sha256sum < "$SRC/$src")" = "$( { sha256sum < "$DEST/$dst"; } 2>/dev/null)" ]; then echo "igual     $DEST/$dst"
    else echo "DIFERENTE $DEST/$dst"; rc=1; fi
  done
  return $rc
}

case "${1:-}" in
  conferir) conferir; exit $? ;;
  instalar|remover) ;;
  *) die "uso: sudo $0 instalar|remover   ou   $0 conferir" ;;
esac
[ "$(id -u)" = 0 ] || die "rode com sudo (a senha é a autorização manual do mantenedor)"
U="${SUDO_USER:-}"
[[ "$U" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] && [ "$U" != root ] && [ "$U" != "$CONTA" ] ||
  die "rode com sudo a partir da conta do mantenedor"

if [ "$1" = remover ]; then
  rm -f "$SUDOERS"                       # primeiro a porta
  pkill -KILL -u "$CONTA" 2>/dev/null || true
  rm -rf "$DEST" "$CASA"
  ! id "$CONTA" >/dev/null 2>&1 || userdel "$CONTA"
  echo "removido"; exit 0
fi

# Só o que está commitado: a revisão do PR é a revisão do que será instalado.
REPO="$(cd "$SRC/../../.." && pwd)"
runuser -u "$U" -- git -C "$REPO" diff --quiet HEAD -- tools/contrib/vm ||
  die "tools/contrib/vm tem mudanças não commitadas: instale só a versão revisada"
COMMIT="$(runuser -u "$U" -- git -C "$REPO" rev-parse HEAD)"
for b in /usr/bin/qemu-system-x86_64 /usr/bin/qemu-img /usr/bin/xorriso /usr/bin/python3; do [ -x "$b" ] || die "falta $b"; done
[ -c /dev/kvm ] && [ "$(stat -c %a /dev/kvm)" = 666 ] || die "/dev/kvm ausente ou não 0666 (a conta não entra no grupo kvm)"

if ! id "$CONTA" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "$CASA" --no-create-home --shell /usr/bin/nologin \
    --comment "Accio Sandbox (Vizin)" "$CONTA"
fi
[ "$(id -nG "$CONTA")" = "$CONTA" ] || die "a conta $CONTA tem grupos extras: $(id -nG "$CONTA")"
passwd -l "$CONTA" >/dev/null

umask 022
install -d -o "$CONTA" -g "$CONTA" -m 0711 "$CASA"
install -d -o "$CONTA" -g "$CONTA" -m 0700 "$CASA/trabalho"
install -d -o root -g root -m 0755 "$DEST"
install -o root -g root -m 0755 "$SRC/sandbox.py" "$DEST/vizin-sandbox"
install -o root -g root -m 0644 "$SRC/roteiro.sh" "$DEST/roteiro.sh"

DIGEST="$(sha256sum "$DEST/vizin-sandbox" | cut -d' ' -f1)"
TMPS="$(mktemp)"; trap 'rm -f "$TMPS"' EXIT
sed -e "s/@USUARIO@/$U/g" -e "s/@DIGEST@/$DIGEST/" "$SRC/sudoers.in" > "$TMPS"
visudo -cqf "$TMPS" || die "sudoers gerado inválido (nada foi liberado)"
install -o root -g root -m 0440 "$TMPS" "$SUDOERS"
visudo -cq || { rm -f "$SUDOERS"; die "sudoers do sistema inválido com o arquivo novo: removido"; }

echo "instalado a partir do commit $COMMIT"
sha256sum "$DEST"/*
grep -v '^#' "$SUDOERS" | sed "s/^$U /<mantenedor> /"
if sudo -l -U "$U" | grep -qF "($CONTA) NOPASSWD: sha256:$DIGEST $DEST/vizin-sandbox"; then
  echo "ok: sudo -n -u $CONTA $DEST/vizin-sandbox liberado sem senha"
else
  echo "AVISO: o sudo não aplicou a regra (o /etc/sudoers inclui /etc/sudoers.d?)"
fi
