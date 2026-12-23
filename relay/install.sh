#!/usr/bin/env bash
# install.sh — one-shot installer for the Apple Timer presence relay.
#
#   curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash
#
# What it does (idempotent — re-run to upgrade, the room token survives):
#   1. checks Node >= 18, installs Node 22 LTS via NodeSource on apt systems when missing/old
#   2. installs apple-presence-relay.mjs + relay-core.mjs into /opt/apple-presence-relay
#      (copies the files next to this script when present, otherwise downloads them)
#   3. keeps/creates the room token in /etc/apple-presence-relay/token.env (chmod 600)
#   4. writes a hardened systemd unit and enables it (auto-starts on boot)
#   5. health-checks the live service, then prints the Relay URL + token + plugin steps
#
# Env overrides: RELAY_TOKEN (seed a token, e.g. when migrating), RELAY_PORT (8787),
#                HOST (0.0.0.0), RAW_BASE (GitHub raw dir the .mjs files come from),
#                RELAY_MODE (plaintext default | encrypted — persisted, kept on re-run),
#                RELAY_ROTATE=1 (force a NEW room token — the kick/rebuild half of
#                dual rotation; old token becomes invalid immediately)
# See relay/README.md for manual/Docker deployment and the security model.

set -euo pipefail

die() {
	echo "ERROR: $*" >&2
	exit 1
}

SERVICE=apple-presence-relay
APP_DIR=/opt/$SERVICE
CONF_DIR=/etc/$SERVICE
ENV_FILE=$CONF_DIR/token.env
UNIT_FILE=/etc/systemd/system/$SERVICE.service
RAW_BASE="${RAW_BASE:-https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay}"

# --- 1. preconditions --------------------------------------------------------

[[ "${EUID}" -eq 0 ]] || die "must run as root — use: curl -fsSL <url>/install.sh | sudo bash   (or: sudo bash install.sh)"
[[ -d /run/systemd/system ]] || die "systemd is required but not running — use the manual or Docker deployment in relay/README.md instead"
command -v curl >/dev/null 2>&1 || die "curl is required but not installed"

# --- 2. Node >= 18 (NodeSource 22 LTS on apt systems when missing/too old) ----

node_major() {
	node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0
}

if ! command -v node >/dev/null 2>&1 || [[ "$(node_major)" -lt 18 ]]; then
	if command -v apt-get >/dev/null 2>&1; then
		echo "==> Installing Node.js 22 LTS via NodeSource (missing or older than 18) ..."
		# mktemp, never a fixed path in world-writable /tmp (CWE-377); trap cleans up even on failure
		NS_SETUP="$(mktemp)"
		trap 'rm -f "$NS_SETUP"' EXIT
		curl -fsSL https://deb.nodesource.com/setup_22.x -o "$NS_SETUP" || die "failed to download the NodeSource setup script"
		bash "$NS_SETUP"
		apt-get install -y nodejs
		rm -f "$NS_SETUP"
		trap - EXIT
		hash -r
	else
		die "Node.js >= 18 is required and this is not an apt-based system — install Node.js manually, then re-run this script"
	fi
fi
command -v node >/dev/null 2>&1 || die "Node.js installation failed — no node on PATH"
[[ "$(node_major)" -ge 18 ]] || die "Node.js >= 18 required, found $(node -v)"
NODE_BIN="$(command -v node)"
echo "==> Using Node.js $($NODE_BIN -v) at $NODE_BIN"

# --- 3. relay files (local copy when the .mjs files sit next to this script) --

mkdir -p "$APP_DIR"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)" || SCRIPT_DIR="."
if [[ -f "$SCRIPT_DIR/apple-presence-relay.mjs" && -f "$SCRIPT_DIR/relay-core.mjs" ]]; then
	echo "==> Installing relay files from $SCRIPT_DIR"
	cp "$SCRIPT_DIR/apple-presence-relay.mjs" "$SCRIPT_DIR/relay-core.mjs" "$APP_DIR/"
else
	# download mode: stage in a temp dir and only move into /opt once BOTH files
	# are present and non-empty — a failed upgrade never touches the running install
	TMP_DIR="$(mktemp -d)"
	trap 'rm -rf "$TMP_DIR"' EXIT
	for f in apple-presence-relay.mjs relay-core.mjs; do
		echo "==> Downloading $RAW_BASE/$f"
		curl -fsSL "$RAW_BASE/$f" -o "$TMP_DIR/$f" || die "download failed: $RAW_BASE/$f — check the URL and network (existing install left untouched)"
		[[ -s "$TMP_DIR/$f" ]] || die "downloaded file is empty: $RAW_BASE/$f (existing install left untouched)"
	done
	mv "$TMP_DIR/apple-presence-relay.mjs" "$TMP_DIR/relay-core.mjs" "$APP_DIR/"
	rm -rf "$TMP_DIR"
	trap - EXIT
fi

# --- 4. room token + config (token.env is the only place the token lives) -----

ENV_TOKEN="${RELAY_TOKEN:-}"
ENV_PORT="${RELAY_PORT:-}"
ENV_HOST="${HOST:-}"
ENV_MODE="${RELAY_MODE:-}"
OLD_TOKEN="" OLD_PORT="" OLD_HOST="" OLD_MODE=""
if [[ -f "$ENV_FILE" ]]; then
	OLD_TOKEN="$(sed -nE 's/^RELAY_TOKEN=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
	OLD_PORT="$(sed -nE 's/^RELAY_PORT=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
	OLD_HOST="$(sed -nE 's/^HOST=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
	OLD_MODE="$(sed -nE 's/^RELAY_MODE=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
fi

TOKEN="${ENV_TOKEN:-$OLD_TOKEN}"
if [[ -z "$TOKEN" ]]; then
	TOKEN="$("$NODE_BIN" "$APP_DIR/apple-presence-relay.mjs" --gen-token)"
fi
# RELAY_ROTATE wins over both the seed and the kept token: dual rotation
# (design 2026-12-23 §5.5) — the kicked member's old token must stop working
if [[ "${RELAY_ROTATE:-}" == "1" ]]; then
	TOKEN="$("$NODE_BIN" "$APP_DIR/apple-presence-relay.mjs" --gen-token)"
	echo "==> RELAY_ROTATE=1 — generated a NEW room token (old token is now invalid)"
fi
[[ -n "$TOKEN" ]] || die "could not determine a room token"
PORT="${ENV_PORT:-${OLD_PORT:-8787}}"
BIND="${ENV_HOST:-${OLD_HOST:-0.0.0.0}}"
MODE="${ENV_MODE:-${OLD_MODE:-plaintext}}"
[[ "$MODE" == "plaintext" || "$MODE" == "encrypted" ]] || die "RELAY_MODE must be 'plaintext' or 'encrypted' (got '$MODE')"

mkdir -p "$CONF_DIR"
chmod 750 "$CONF_DIR"
cat > "$ENV_FILE" <<EOF
RELAY_TOKEN=$TOKEN
RELAY_PORT=$PORT
HOST=$BIND
RELAY_MODE=$MODE
EOF
chmod 600 "$ENV_FILE"

# --- 5. systemd unit (no secrets inside — token comes from EnvironmentFile) ---

cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Apple Timer presence relay
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_BIN $APP_DIR/apple-presence-relay.mjs
Restart=on-failure
DynamicUser=yes
ProtectSystem=strict
PrivateTmp=yes
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF

# --- 6. enable (auto-start on boot) + start/restart ----------------------------

systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl restart "$SERVICE"

# --- 7. health check: unauthenticated must 404, authenticated must 200 --------

PROBE_HOST="$BIND"
if [[ "$BIND" == "0.0.0.0" || "$BIND" == "::" ]]; then
	PROBE_HOST=127.0.0.1
fi
if [[ "$PROBE_HOST" == *:* ]]; then
	# IPv6 literals must be bracketed inside a URL: http://[::1]:8787/...
	PROBE_HOST="[$PROBE_HOST]"
fi
ROOM_PATH="/apple-presence/v1/room"
if [[ "$MODE" == "encrypted" ]]; then
	ROOM_PATH="/apple-presence/v2/room"
fi
URL="http://$PROBE_HOST:$PORT$ROOM_PATH"
echo "==> Health-checking $URL ..."
healthy=0
for _ in $(seq 1 10); do
	code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$URL" || true)"
	code_auth="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 -H "Authorization: Bearer $TOKEN" "$URL" || true)"
	if [[ "$code" == "404" && "$code_auth" == "200" ]]; then
		healthy=1
		break
	fi
	sleep 1
done
if [[ "$healthy" -ne 1 ]]; then
	echo "ERROR: relay failed its health check at $URL (last codes: $code without token, $code_auth with token)" >&2
	systemctl status "$SERVICE" --no-pager || true
	journalctl -u "$SERVICE" -n 50 --no-pager || true
	exit 1
fi

# --- 8. summary ----------------------------------------------------------------

# Relay URL host: prefer the tailscale IP (100.64.0.0/10), else first non-loopback IPv4
IP=""
if command -v tailscale >/dev/null 2>&1; then
	IP="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
fi
if [[ -z "$IP" ]]; then
	IP="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.' | head -n1 || true)"
fi
if [[ -z "$IP" ]]; then
	IP="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -v '^$' | grep -v '^127\.' | head -n1 || true)"
fi
[[ -n "$IP" ]] || IP="<server-ip>"

if [[ "$MODE" == "encrypted" ]]; then
	PLUGIN_STEP3="    3. click 'Create encrypted room' (generates the room key and copies
       a pairing string) — send that string to your members; the token alone
       is not enough in an encrypted room"
else
	PLUGIN_STEP3="    3. paste the room token"
fi

cat <<EOF

==> Apple Timer presence relay installed and running (auto-starts on boot)

  Relay URL    http://$IP:$PORT
  Room token   $TOKEN
  Room mode    $MODE

  In Obsidian -> Settings -> Apple Timer -> Presence:
    1. enable Presence
    2. set Relay URL to the URL above
$PLUGIN_STEP3

  Kick/rebuild (dual rotation): re-run with RELAY_ROTATE=1 to invalidate the
  old token, then create a new encrypted room in the plugin and re-invite everyone.

  Service:    systemctl status $SERVICE   |   journalctl -u $SERVICE -f
  Firewall:   if ufw is active, open the port — e.g. sudo ufw allow $PORT/tcp
              (tailnet-only: sudo ufw allow in on tailscale0 to any port $PORT proto tcp)
  Internet:   plain HTTP is for LAN/tailnet use — behind a public address, put an
              HTTPS reverse proxy (e.g. Caddy) in front; see relay/README.md
EOF
