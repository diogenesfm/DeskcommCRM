#!/usr/bin/env bash
# O login por senha e o código do segundo fator só entram pela tela do CRM, que
# limita tentativas. Direto no `/auth/v1` da internet, o Caddy recusa.
#
# A prova roda o Caddyfile.single-server de verdade, com o gateway e o app
# trocados por respostas fixas, e manda HTTP cru: um cliente que normaliza o
# caminho esconderia os desvios ("..;", "\", "%2e%2e") que o Envoy resolve.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
CADDYFILE="$ROOT/Caddyfile.single-server"
COMPOSE="$ROOT/docker-compose.single-server.yml"
OVERRIDE="$ROOT/hostgator-setup-kit/supabase-single-server.override.yml"
FAILS=0

check() {
  local descricao="$1"; shift
  if "$@"; then printf '  ✓ %s\n' "$descricao"
  else printf '  ✗ %s\n' "$descricao"; FAILS=$((FAILS + 1)); fi
}

echo "o CRM fala com o login pela rede interna (senão a regra do Caddy derruba a tela):"
for svc in app worker voice-agent; do
  check "$svc recebe SUPABASE_SERVER_URL interna" bash -c '
    awk -v s="  $2:" "\$0==s{d=1;next} d&&/^  [a-z]/{exit} d" "$1" |
      grep -qF "SUPABASE_SERVER_URL: \"\${SUPABASE_SERVER_URL:-http://supabase-envoy:8000}\""' _ "$COMPOSE" "$svc"
done

echo "o GoTrue limita por IP o que segue público:"
cabecalho="$(sed -n 's/^[[:space:]]*header_up \([A-Za-z-]*\) {remote_host}$/\1/p' "$CADDYFILE")"
check "o Caddy informa o IP do cliente ao gateway" test -n "$cabecalho"
check "o GoTrue lê o MESMO cabeçalho" grep -qx "      GOTRUE_RATE_LIMIT_HEADER: \"${cabecalho:-ausente}\"" "$OVERRIDE"

echo "o Caddyfile de verdade, recebendo HTTP cru:"
if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "  - pulado: docker ausente (a prova do Caddyfile roda onde ele existe)"
else
  NOME="deskcomm-login-fechado-$$"
  trap 'docker rm -f "$NOME" >/dev/null 2>&1' EXIT
  WORK="$(mktemp -d)"
  sed -e 's/{\$DOMAIN} {/:80 {/' -e 's/email {\$ACME_EMAIL}/admin off/' \
    -e 's/supabase-envoy:8000/127.0.0.1:8000/' -e 's/app:3000/127.0.0.1:3000/' "$CADDYFILE" > "$WORK/Caddyfile"
  printf ':8000 {\n\trespond "GATEWAY ip={header.%s}"\n}\n:3000 {\n\trespond "APP"\n}\n' "${cabecalho:-X-Ausente}" >> "$WORK/Caddyfile"
  docker create --name "$NOME" caddy:2-alpine >/dev/null &&
    docker cp "$WORK/Caddyfile" "$NOME:/etc/caddy/Caddyfile" >/dev/null && docker start "$NOME" >/dev/null
  rm -rf "$WORK"

  # HTTP cru, de dentro do contêiner. $1 método, $2 caminho, $3 cabeçalho extra.
  cru() {
    # O `sleep` segura a conexão: com ela meio fechada o Caddy desiste do
    # gateway e responde 499, que passaria por recusa sem a regra existir.
    { printf '%s %s HTTP/1.1\r\nHost: crm.teste\r\n%sContent-Length: 0\r\nConnection: close\r\n\r\n' \
      "$1" "$2" "${3:+$3$'\r\n'}"; sleep 0.3; } | docker exec -i "$NOME" nc -w 3 127.0.0.1 80 2>/dev/null
  }
  recusa() { local r; r="$(cru "$@")"; grep -q '^HTTP/1.1 403' <<<"$r" && ! grep -q GATEWAY <<<"$r"; }
  passa() { cru "$@" | grep -q GATEWAY; }

  for _ in $(seq 1 20); do cru GET /login | grep -q APP && break; sleep 0.5; done
  check "o app segue no ar" bash -c 'grep -q APP <<<"$1"' _ "$(cru GET /login)"

  for p in '/auth/v1/token?grant_type=password' '/auth/v1/token?grant_type=refresh_token' /auth/v1/otp \
    /auth/v1/verify /auth/v1/signup /auth/v1/recover /auth/v1/factors/abc/verify '//auth/v1/token' \
    '/auth//v1//token' '/auth/v1/%74oken' '/%61uth/v1/token' '/auth/v1/admin/../token' \
    '/auth/v1/admin/%2e%2e/token' '/auth/v1/admin/..;/token' '/auth/v1/admin/users/..;/..;/token' \
    '/auth/v1/.well-known/../token' '/rest/v1/..;/..;/auth/v1/token' '/rest/v1/%2e%2e/%2e%2e/auth/v1/token' \
    '/rest/v1/..\..\auth/v1/token'; do
    check "recusa POST $p" recusa POST "$p"
  done
  check "recusa PUT /auth/v1/user" recusa PUT /auth/v1/user

  for p in '/auth/v1/verify?type=recovery' /auth/v1/callback /auth/v1/authorize /auth/v1/settings \
    /auth/v1/health /auth/v1/.well-known/jwks.json '/auth/v1/admin/users?page=1' /rest/v1/contacts \
    /realtime/v1/websocket /storage/v1/object/sign/b/a..b.png; do
    check "deixa passar GET $p" passa GET "$p"
  done
  # O kit cria e altera o dono por aqui; o gateway exige a chave de serviço.
  check "deixa passar POST /auth/v1/admin/users (kit)" passa POST /auth/v1/admin/users
  check "deixa passar PUT /auth/v1/admin/users/<id> (kit)" passa PUT /auth/v1/admin/users/8ae2a368-9420-41a7-a614-460d415abb73
  check "deixa passar POST /storage/v1 e /rest/v1" passa POST /rest/v1/rpc/x

  forjado="$(cru GET /auth/v1/settings "${cabecalho:-X-Ausente}: 9.9.9.9")"
  check "cabeçalho de IP forjado pelo cliente é trocado pelo real" \
    bash -c 'grep -q "ip=127.0.0.1" <<<"$1" && ! grep -q 9.9.9.9 <<<"$1"' _ "$forjado"
fi

if [ "$FAILS" -gt 0 ]; then echo "✗ $FAILS falha(s)"; exit 1; fi
echo "✓ login direto fechado"
