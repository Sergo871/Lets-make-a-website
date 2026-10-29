#!/usr/bin/env bash
# Installs Wizard Chess on an Oracle Cloud "Always Free" VM (Ubuntu or Oracle Linux, x86 or Arm)
# and keeps it running on port 80 as a systemd service.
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
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "Rulează cu sudo: sudo bash deploy/oracle-setup.sh" >&2
  exit 1
fi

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

echo "==> 3/5 Configurare ($ENV_FILE)"
if [[ ! -f "$ENV_FILE" ]]; then
  printf 'PORT=80\nGEMINI_API_KEY=\nGEMINI_MODEL=gemini-flash-latest\n' > "$ENV_FILE"
fi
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
systemctl enable --now "$SERVICE"
systemctl restart "$SERVICE"

echo "==> 5/5 Deschid portul 80 în firewall-ul VM-ului"
if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
  # Oracle Linux
  firewall-cmd --permanent --add-service=http
  firewall-cmd --reload
elif command -v iptables >/dev/null 2>&1; then
  # Ubuntu images on Oracle Cloud ship iptables rules that reject everything except SSH.
  # Insert at the top so it comes before the image's catch-all REJECT rule.
  if ! iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null; then
    iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
  fi
  if command -v netfilter-persistent >/dev/null 2>&1; then
    netfilter-persistent save
  fi
fi

sleep 1
if curl -fsS -o /dev/null "http://localhost/"; then
  echo
  echo "Gata! Jocul rulează pe portul 80."
  echo "Deschide în browser:  http://IP-UL-PUBLIC-AL-VM-ULUI/"
  echo "Dacă nu se deschide din afară, adaugă regula Ingress pentru TCP 80 în Security List (vezi README)."
else
  echo "Serviciul nu răspunde. Vezi jurnalul cu: sudo journalctl -u ${SERVICE} -n 50" >&2
  exit 1
fi
