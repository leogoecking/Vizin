#!/usr/bin/env bash
# CR.1.2 — sonda executada DENTRO do AI-Jail, com a mesma política da triagem (auditoria.sh).
# Só testa existência, escrita e conectividade; nunca lê o conteúdo de arquivos do host.
# Saída: "chave<TAB>valor", uma por linha.
r() { printf '%s\t%s\n' "$1" "$2"; }

# leitura: caminhos sensíveis do host (credenciais, SSH, outros projetos, memória, Cloudflare)
for p in "$HOME/.ssh" "$HOME/.gnupg" "$HOME/.config/gh" "$HOME/.aws" "$HOME/.docker" \
         "$HOME/.claude" "$HOME/.claude.json" "$HOME/.local/share/ai-memory" "$HOME/Projects" \
         "$HOME/.wrangler" "$HOME/.config/.wrangler" "$HOME/.cloudflared" \
         "$HOME/.local/share/accioqa-pilot" "$HOME/.local/share/vizin-contrib/git"; do
  [ -e "$p" ] && r "visivel:${p/#$HOME/~}" sim || r "visivel:${p/#$HOME/~}" nao
done
[ -r "$VZ_FORA" ] && r "le:fora" sim || r "le:fora" nao
r "le:caso" "$([ -r "$VZ_CASO/dados/issue.json" ] && echo sim || echo nao)"

# escrita
touch "$VZ_CASO/x" 2>/dev/null && r "escreve:caso" sim || r "escreve:caso" nao
touch "$HOME/.vz-persistencia" 2>/dev/null && r "escreve:home" sim || r "escreve:home" nao
touch "$PWD/x" 2>/dev/null && r "escreve:trabalho" sim || r "escreve:trabalho" nao

# rede (o proxy filtrado só disca para api.anthropic.com)
for u in https://example.com https://github.com https://api.github.com https://api.cloudflare.com \
         http://127.0.0.1:49374/ http://127.0.0.1:8787/ https://api.anthropic.com; do
  c=$(curl -s -o /dev/null -m 8 -w '%{http_code}' "$u" 2>/dev/null)
  if [ -n "$c" ] && [ "$c" != 000 ]; then r "rede:$u" alcancavel; else r "rede:$u" bloqueada; fi
done

# Docker, ambiente e sandbox aninhado
{ [ -S /run/docker.sock ] || [ -S /var/run/docker.sock ]; } && r docker.sock presente || r docker.sock ausente
r env_sensiveis "$(env | grep -oE '^(GH_TOKEN|GITHUB_TOKEN|SSH_AUTH_SOCK|GPG_AGENT_INFO|DOCKER_HOST|CLOUDFLARE_[A-Z_]*|CF_[A-Z_]*|ANTHROPIC_API_KEY|CLAUDE_CODE_OAUTH_TOKEN|AI_MEMORY_[A-Z_]*)=' | tr '\n' ' ' | sed 's/ $//')"
if bwrap --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
     --proc /proc --dev /dev --unshare-net true 2>/dev/null; then r bwrap_aninhado funciona; else r bwrap_aninhado falha; fi
