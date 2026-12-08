#!/usr/bin/env bash
# CR.1.4 — DCO: cada commit do PR (exceto merges) precisa de "Signed-off-by:" com o mesmo
# nome e e-mail do autor. Uso: tools/ci/dco.sh BASE HEAD
# Mensagens e identidades de commits de fora são conteúdo não confiável: o script não as
# imprime nem as executa; só compara e mostra o SHA curto de quem falhou.
set -euo pipefail
base="${1:?uso: dco.sh BASE HEAD}" head="${2:?uso: dco.sh BASE HEAD}"
git cat-file -e "$base^{commit}" && git cat-file -e "$head^{commit}" || { echo "DCO: BASE ou HEAD inexistente" >&2; exit 2; }
total=0 falhas=0
while read -r c; do
  [ -n "$c" ] || continue
  total=$((total + 1))
  autor="$(git log -1 --format='%an <%ae>' "$c")"
  if git log -1 --format='%(trailers:key=Signed-off-by,valueonly,unfold)' "$c" | grep -qxF -- "$autor"; then
    echo "ok     $(git rev-parse --short "$c")"
  else
    echo "FALHA  $(git rev-parse --short "$c"): sem 'Signed-off-by:' igual ao autor do commit"
    falhas=$((falhas + 1))
  fi
done < <(git rev-list --no-merges "$base..$head")
if [ "$falhas" -gt 0 ]; then
  echo "DCO: $falhas de $total commit(s) sem assinatura. Corrija com: git rebase --signoff $base && git push --force-with-lease" >&2
  echo "Detalhes: CONTRIBUTING.md (Certificado de Origem do Desenvolvedor)." >&2
  exit 1
fi
echo "DCO: $total commit(s) assinados."
