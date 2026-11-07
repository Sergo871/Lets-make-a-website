#!/usr/bin/env bash
# Installs Wizard Chess on an Oracle Cloud "Always Free" VM (Ubuntu or Oracle Linux, x86 or Arm)
# and keeps it running as a systemd service.
#
# - If port 80 is free, the game is served directly at http://VM-IP/
# - If nginx already uses port 80 (another site on the VM), the game runs on an internal port and
#   nginx publishes it at http://VM-IP/chess/ without touching the existing site.
#
# Usage (on the VM, from the chess folder):
#   sudo bash deploy/oracle-setup.sh
# Optional, to enable the Gemini player:
#   sudo GEMINI_API_KEY=your-key bash deploy/oracle-setup.sh
set -euo pipefail

NODE_VERSION="v22.22.0"
APP_DIR="/opt/wizard-chess"
NODE_DIR="/opt/node"
ENV_FILE="/etc/wizard-chess.env"
SERVICE="wizard-chess"
INTERNAL_PORT=8081
NGINX_SNIPPET="/etc/nginx/default.d/wizard-chess.conf"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "Rulează cu sudo: sudo bash deploy/oracle-setup.sh" >&2
  exit 1
fi

open_port() {
  local port=$1
  if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
    # Oracle Linux
    firewall-cmd --permanent --add-port="${port}/tcp" >/dev/null
    firewall-cmd --reload >/dev/null
  elif command -v iptables >/dev/null 2>&1; then
    # Ubuntu images on Oracle Cloud reject everything except SSH; insert before that catch-all rule.
    if ! iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
      iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
    fi
    if command -v netfilter-persistent >/dev/null 2>&1; then
      netfilter-persistent save >/dev/null
    fi
  fi
}

echo "==> 1/5 Node.js ${NODE_VERSION}"
case "$(uname -m)" in
  x86_64) NODE_ARCH="x64" ;;
  aarch64 | arm64) NODE_ARCH="arm64" ;;
  *) echo "Arhitectură necunoscută: $(uname -m)" >&2; exit 1 ;;
esac
if [[ ! -x "$NODE_DIR/bin/node" ]] || [[ "$("$NODE_DIR/bin/node" -v)" != "$NODE_VERSION" ]]; then
  tmp="$(mktemp -d)"
  curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" -o "$tmp/node.tar.xz"
  rm -rf "$NODE_DIR"
  mkdir -p "$NODE_DIR"
  tar -xJf "$tmp/node.tar.xz" -C "$NODE_DIR" --strip-components=1
  rm -rf "$tmp"
fi
"$NODE_DIR/bin/node" -v

echo "==> 2/5 Copiez aplicația în $APP_DIR"
id -u wizardchess >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin wizardchess
mkdir -p "$APP_DIR"
cp -r "$SRC_DIR"/server.js "$SRC_DIR"/index.html "$SRC_DIR"/style.css "$SRC_DIR"/app.js \
  "$SRC_DIR"/engines.js "$SRC_DIR"/pieces.js "$SRC_DIR"/favicon.svg "$SRC_DIR"/vendor "$APP_DIR"/
chown -R root:root "$APP_DIR"
chmod -R a+rX "$APP_DIR"

echo "==> 3/5 Aleg portul"
# Stop an earlier install first so it does not count as "port 80 is taken".
systemctl stop "$SERVICE" 2>/dev/null || true
if ss -Hltn 'sport = :80' | grep -q .; then
  MODE="proxy"
  APP_PORT=$INTERNAL_PORT
  # Skip internal ports that another app on the VM already uses.
  while ss -Hltn "sport = :${APP_PORT}" | grep -q .; do APP_PORT=$((APP_PORT + 1)); done
  echo "Portul 80 e deja folosit (alt site pe VM). Jocul va rula intern pe portul ${APP_PORT}."
else
  MODE="direct"
  APP_PORT=80
  echo "Portul 80 e liber. Jocul va rula direct pe el."
fi

if [[ ! -f "$ENV_FILE" ]]; then
  printf 'PORT=%s\nGEMINI_API_KEY=\nGEMINI_MODEL=gemini-flash-latest\n' "$APP_PORT" > "$ENV_FILE"
fi
sed -i "s|^PORT=.*|PORT=${APP_PORT}|" "$ENV_FILE"
if [[ -n "${GEMINI_API_KEY:-}" ]]; then
  sed -i "s|^GEMINI_API_KEY=.*|GEMINI_API_KEY=${GEMINI_API_KEY}|" "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"

echo "==> 4/5 Serviciul systemd"
cat > "/etc/systemd/system/${SERVICE}.service" <<EOF
[Unit]
Description=Wizard Chess (AI vs AI)
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=${ENV_FILE}
ExecStart=${NODE_DIR}/bin/node ${APP_DIR}/server.js
WorkingDirectory=${APP_DIR}
User=wizardchess
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"

for _ in $(seq 1 20); do
  curl -fsS -o /dev/null "http://127.0.0.1:${APP_PORT}/" && break
  sleep 0.5
done
if ! curl -fsS -o /dev/null "http://127.0.0.1:${APP_PORT}/"; then
  echo "Serviciul nu răspunde. Vezi jurnalul cu: sudo journalctl -u ${SERVICE} -n 50" >&2
  exit 1
fi

echo "==> 5/5 Publicarea jocului"
URL_SUFFIX="/"
if [[ $MODE == "direct" ]]; then
  open_port 80
else
  published=0
  if systemctl is-active --quiet nginx && [[ -d /etc/nginx/default.d ]]; then
    # Oracle Linux's nginx includes /etc/nginx/default.d/*.conf in its default server block.
    cat > "$NGINX_SNIPPET" <<EOF
# Wizard Chess, added by deploy/oracle-setup.sh
location = /chess { return 301 /chess/; }
location /chess/ {
    proxy_pass http://127.0.0.1:${APP_PORT}/;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$remote_addr;
    proxy_read_timeout 60s;
}
EOF
    # SELinux blocks nginx from connecting to local ports unless this is allowed.
    if command -v getenforce >/dev/null 2>&1 && [[ "$(getenforce)" == "Enforcing" ]]; then
      setsebool -P httpd_can_network_connect 1
    fi
    if nginx -t 2>/dev/null; then
      systemctl reload nginx
      sleep 1
      if curl -fsS -o /dev/null "http://127.0.0.1/chess/"; then
        published=1
        URL_SUFFIX="/chess/"
      fi
    fi
    if [[ $published -eq 0 ]]; then
      echo "nginx nu a acceptat configurarea; o scot și folosesc portul ${APP_PORT}." >&2
      rm -f "$NGINX_SNIPPET"
      nginx -t 2>/dev/null && systemctl reload nginx
    fi
  fi
  if [[ $published -eq 0 ]]; then
    open_port "$APP_PORT"
    URL_SUFFIX=":${APP_PORT}/"
  fi
fi

echo
echo "Gata! Deschide în browser:  http://IP-UL-PUBLIC${URL_SUFFIX}"
if [[ $URL_SUFFIX == :* ]]; then
  echo "Adaugă în Oracle Cloud regula Ingress pentru TCP ${APP_PORT} în Security List (vezi README)."
elif [[ $MODE == "direct" ]]; then
  echo "Dacă nu se deschide din afară, adaugă regula Ingress pentru TCP 80 în Security List (vezi README)."
fi
