#!/bin/bash
# Installs or updates the coach server on a Debian/Ubuntu machine, then points the next iPhone build at it.
# Usage: scripts/deploy-coach.sh <user@host> <domain> [caddy|proxy]
#   caddy: this machine gets the HTTPS certificate itself, with ports 80 and 443 open to the internet.
#   proxy: HTTPS is handled in front of the machine, which receives plain HTTP on port 3000.
set -euo pipefail

TARGET="${1:?Usage: scripts/deploy-coach.sh <user@host> <domain> [caddy|proxy]}"
DOMAIN="${2:?Usage: scripts/deploy-coach.sh <user@host> <domain> [caddy|proxy]}"
MODE="${3:-caddy}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$HOME/.liftosaur-iphone"

[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Invalid domain: $DOMAIN" >&2; exit 1; }
case "$MODE" in
  caddy) BIND=127.0.0.1 ;;
  proxy) BIND=0.0.0.0 ;;
  *) echo "Unknown mode: $MODE" >&2; exit 1 ;;
esac

touch "$CONFIG"
chmod 600 "$CONFIG"
# shellcheck source=/dev/null
. "$CONFIG"

set_config() {
  local rest
  rest="$(grep -v "^$1=" "$CONFIG" || true)"
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" | sed '/^$/d' >"$CONFIG"
}

if [ -z "${LFT_COACH_KEY:-}" ]; then
  LFT_COACH_KEY="$(openssl rand -hex 32)"
  set_config LFT_COACH_KEY "$LFT_COACH_KEY"
fi
if [ -z "${LFT_COACH_MCP_KEY:-}" ]; then
  LFT_COACH_MCP_KEY="$(openssl rand -hex 32)"
  set_config LFT_COACH_MCP_KEY "$LFT_COACH_MCP_KEY"
fi

"$ROOT/scripts/build-coach.sh"

REMOTE_DIR="$(ssh "$TARGET" 'mktemp -d')"
COPYFILE_DISABLE=1 tar -C "$ROOT/build/coach" -czf - . | ssh "$TARGET" "tar -xzf - -C '$REMOTE_DIR'"
scp -q "$ROOT/server/coach/install.sh" "$TARGET:$REMOTE_DIR/install.sh"
# The keys go through stdin, so they never show in the machine's process list.
printf 'COACH_APP_KEY=%s\nCOACH_MCP_KEY=%s\nHOST=%s\nPORT=3000\n' "$LFT_COACH_KEY" "$LFT_COACH_MCP_KEY" "$BIND" |
  ssh "$TARGET" "sudo bash '$REMOTE_DIR/install.sh' '$REMOTE_DIR' '$DOMAIN' '$MODE'; status=\$?; rm -rf '$REMOTE_DIR'; exit \$status"

for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -fsS --max-time 5 "https://$DOMAIN/health" >/dev/null 2>&1; then
    set_config LFT_COACH_URL "https://$DOMAIN"
    echo "Coach server ready. Run scripts/install-iphone.sh to connect the app."
    echo "The Claude connector address is https://$DOMAIN/mcp/ followed by LFT_COACH_MCP_KEY from $CONFIG."
    exit 0
  fi
  sleep 5
done
echo "The server is installed, but https://$DOMAIN/health does not answer. Check the DNS name and port 443." >&2
exit 1
