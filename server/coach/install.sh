#!/bin/bash
# Runs as root on the machine, called by scripts/deploy-coach.sh. Reads the environment file on stdin.
set -euo pipefail

SOURCE="$1"
DOMAIN="$2"
MODE="$3"
APP=/opt/liftosaur-coach
ENV_FILE=/etc/liftosaur-coach.env

(umask 077 && cat >"$ENV_FILE")

export DEBIAN_FRONTEND=noninteractive
apt-get update -q </dev/null
apt-get install -y -q nodejs </dev/null
node -e 'if (Number(process.versions.node.split(".")[0]) < 18) { console.error("Node 18 or later is required"); process.exit(1); }'

mkdir -p "$APP"
rm -rf "$APP/app" "$APP/llms" "$APP/programs"
cp -R "$SOURCE/app" "$SOURCE/llms" "$SOURCE/programs" "$APP/"
chown -R root:root "$APP"
chmod -R a+rX "$APP"

cat >/etc/systemd/system/liftosaur-coach.service <<'UNIT'
[Unit]
Description=Liftosaur coach server
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/bin/node /opt/liftosaur-coach/app/main.js
EnvironmentFile=/etc/liftosaur-coach.env
DynamicUser=yes
StateDirectory=liftosaur-coach
StateDirectoryMode=0700
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
NoNewPrivileges=yes
MemoryMax=512M
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q liftosaur-coach
systemctl restart liftosaur-coach

if [ "$MODE" = caddy ]; then
  apt-get install -y -q caddy </dev/null
  mkdir -p /etc/caddy/conf.d
  printf '%s {\n\treverse_proxy 127.0.0.1:8787\n}\n' "$DOMAIN" >/etc/caddy/conf.d/liftosaur-coach.caddy
  grep -qxF 'import /etc/caddy/conf.d/*.caddy' /etc/caddy/Caddyfile ||
    printf '\nimport /etc/caddy/conf.d/*.caddy\n' >>/etc/caddy/Caddyfile
  systemctl reload-or-restart caddy
fi
