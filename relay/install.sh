#!/usr/bin/env bash
# install.sh — one-shot installer for the Apple Timer presence relay (encrypted-only).
#
#   curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash
#
# What it does (idempotent — re-run to upgrade, both tokens survive):
#   1. checks Node >= 18, installs Node 22 LTS via NodeSource on apt systems when missing/old
#   2. installs apple-presence-relay.mjs + relay-core.mjs + seat-store.mjs into /opt/apple-presence-relay
#   3. keeps/creates the room token AND owner token in /etc/apple-presence-relay/token.env (chmod 600)
#   4. creates the seat-roster state directory (/var/lib/apple-presence-relay, mode 750)
#   5. writes a hardened systemd unit and enables it (auto-starts on boot)
#   6. health-checks the live service, then prints the setup string S + create/join steps
#
# Env overrides: RELAY_TOKEN (seed room token), RELAY_OWNER_TOKEN (seed owner token),
#                RELAY_PORT (8787), HOST (0.0.0.0), RAW_BASE (GitHub raw dir),
#                RELAY_ROTATE=1 (force a NEW room token only — the owner token is kept,
#                seat ticket verification depends on it).
#                RELAY_STATE_DIR / RELAY_STATE_FILE (seat roster location).
# Test/deployment seams: RELAY_APP_DIR / RELAY_CONF_DIR / RELAY_UNIT_FILE override the
#                install paths; RELAY_DRY_RUN=1 skips the root/systemd checks, systemctl
#                calls and the live health check (used by tests/installScript.test.ts).
# See relay/README.md for manual/Docker deployment and the security model.

set -euo pipefail

die() {
	echo "ERROR: $*" >&2
	exit 1
}

SERVICE=apple-presence-relay
DRY_RUN="${RELAY_DRY_RUN:-}"
APP_DIR="${RELAY_APP_DIR:-/opt/$SERVICE}"
CONF_DIR="${RELAY_CONF_DIR:-/etc/$SERVICE}"
ENV_FILE=$CONF_DIR/token.env
UNIT_FILE="${RELAY_UNIT_FILE:-/etc/systemd/system/$SERVICE.service}"
STATE_DIR="${RELAY_STATE_DIR:-/var/lib/$SERVICE}"
STATE_FILE="${RELAY_STATE_FILE:-$STATE_DIR/seats.json}"
RAW_BASE="${RAW_BASE:-https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay}"

# --- 1. preconditions --------------------------------------------------------

if [[ "$DRY_RUN" != "1" ]]; then
	[[ "${EUID}" -eq 0 ]] || die "must run as root — use: curl -fsSL <url>/install.sh | sudo bash   (or: sudo bash install.sh)"
	[[ -d /run/systemd/system ]] || die "systemd is required but not running — use the manual or Docker deployment in relay/README.md instead"
fi
command -v curl >/dev/null 2>&1 || die "curl is required but not installed"

# --- 2. Node >= 18 (NodeSource 22 LTS on apt systems when missing/too old) ----

node_major() {
	node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0
}

if ! command -v node >/dev/null 2>&1 || [[ "$(node_major)" -lt 18 ]]; then
	if [[ "$DRY_RUN" != "1" ]] && command -v apt-get >/dev/null 2>&1; then
		echo "==> Installing Node.js 22 LTS via NodeSource (missing or older than 18) ..."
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
RELAY_FILES=(apple-presence-relay.mjs relay-core.mjs seat-store.mjs)
if [[ -f "$SCRIPT_DIR/apple-presence-relay.mjs" && -f "$SCRIPT_DIR/relay-core.mjs" && -f "$SCRIPT_DIR/seat-store.mjs" ]]; then
	echo "==> Installing relay files from $SCRIPT_DIR"
	cp "$SCRIPT_DIR/apple-presence-relay.mjs" "$SCRIPT_DIR/relay-core.mjs" "$SCRIPT_DIR/seat-store.mjs" "$APP_DIR/"
else
	# download mode: stage in a temp dir and only move into /opt once ALL files
	# are present and non-empty — a failed upgrade never touches the running install
	TMP_DIR="$(mktemp -d)"
	trap 'rm -rf "$TMP_DIR"' EXIT
	for f in "${RELAY_FILES[@]}"; do
		echo "==> Downloading $RAW_BASE/$f"
		curl -fsSL "$RAW_BASE/$f" -o "$TMP_DIR/$f" || die "download failed: $RAW_BASE/$f — check the URL and network (existing install left untouched)"
		[[ -s "$TMP_DIR/$f" ]] || die "downloaded file is empty: $RAW_BASE/$f (existing install left untouched)"
	done
	mv "$TMP_DIR/apple-presence-relay.mjs" "$TMP_DIR/relay-core.mjs" "$TMP_DIR/seat-store.mjs" "$APP_DIR/"
	rm -rf "$TMP_DIR"
	trap - EXIT
fi

# --- 4. room token + owner token + config (token.env is the only place they live)

gen_token() { "$NODE_BIN" "$APP_DIR/apple-presence-relay.mjs" --gen-token; }

ENV_TOKEN="${RELAY_TOKEN:-}"
ENV_OWNER="${RELAY_OWNER_TOKEN:-}"
ENV_PORT="${RELAY_PORT:-}"
ENV_HOST="${HOST:-}"
OLD_TOKEN="" OLD_OWNER="" OLD_PORT="" OLD_HOST=""
if [[ -f "$ENV_FILE" ]]; then
	OLD_TOKEN="$(sed -nE 's/^RELAY_TOKEN=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
	OLD_OWNER="$(sed -nE 's/^RELAY_OWNER_TOKEN=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
	OLD_PORT="$(sed -nE 's/^RELAY_PORT=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
	OLD_HOST="$(sed -nE 's/^HOST=(.*)$/\1/p' "$ENV_FILE" | head -n1)"
fi

TOKEN="${ENV_TOKEN:-$OLD_TOKEN}"
[[ -n "$TOKEN" ]] || TOKEN="$(gen_token)"
# RELAY_ROTATE rotates ONLY the room token; the owner token must survive because
# every issued seat ticket is verified against it (room-ux spec §6.9).
if [[ "${RELAY_ROTATE:-}" == "1" ]]; then
	TOKEN="$(gen_token)"
	echo "==> RELAY_ROTATE=1 — generated a NEW room token (old token is now invalid; owner token kept)"
fi
OWNER="${ENV_OWNER:-$OLD_OWNER}"
[[ -n "$OWNER" ]] || OWNER="$(gen_token)"
[[ -n "$TOKEN" && -n "$OWNER" ]] || die "could not determine room/owner tokens"
PORT="${ENV_PORT:-${OLD_PORT:-8787}}"
BIND="${ENV_HOST:-${OLD_HOST:-0.0.0.0}}"

mkdir -p "$CONF_DIR"
chmod 750 "$CONF_DIR"
cat > "$ENV_FILE" <<EOF
RELAY_TOKEN=$TOKEN
RELAY_OWNER_TOKEN=$OWNER
RELAY_PORT=$PORT
HOST=$BIND
RELAY_STATE_FILE=$STATE_FILE
EOF
chmod 600 "$ENV_FILE"

# --- 4b. seat-roster state directory (room-ux spec §6.3/§6.9) -----------------

mkdir -p "$STATE_DIR"
chmod 750 "$STATE_DIR"

# --- 5. systemd unit (no secrets inside — tokens come from EnvironmentFile) ---

mkdir -p "$(dirname "$UNIT_FILE")"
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
StateDirectory=$SERVICE
ReadWritePaths=$STATE_DIR
ProtectSystem=strict
PrivateTmp=yes
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF

# --- 6. enable + start/restart (skipped in dry run) ----------------------------

if [[ "$DRY_RUN" != "1" ]]; then
	systemctl daemon-reload
	systemctl enable "$SERVICE"
	systemctl restart "$SERVICE"
fi

# --- 7. health check: admin/seats with the owner token (skipped in dry run) ----

PROBE_HOST="$BIND"
if [[ "$BIND" == "0.0.0.0" || "$BIND" == "::" ]]; then
	PROBE_HOST=127.0.0.1
fi
if [[ "$PROBE_HOST" == *:* ]]; then
	PROBE_HOST="[$PROBE_HOST]"
fi
URL="http://$PROBE_HOST:$PORT/apple-presence/v2/admin/seats"
if [[ "$DRY_RUN" != "1" ]]; then
	echo "==> Health-checking $URL ..."
	healthy=0
	for _ in $(seq 1 10); do
		code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$URL" || true)"
		code_auth="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 -H "Authorization: Bearer $OWNER" "$URL" || true)"
		if [[ "$code" == "404" && "$code_auth" == "200" ]]; then
			healthy=1
			break
		fi
		sleep 1
	done
	if [[ "$healthy" -ne 1 ]]; then
		echo "ERROR: relay failed its health check at $URL (last codes: $code without token, $code_auth with owner token)" >&2
		systemctl status "$SERVICE" --no-pager || true
		journalctl -u "$SERVICE" -n 50 --no-pager || true
		exit 1
	fi
fi

# --- 8. summary: setup string S + create/join steps ----------------------------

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
RELAY_URL="http://$IP:$PORT"

# Setup string S = apple-presence:setup:v1: + base64url(JSON {url, token, ownerToken}).
# S is the OWNER'S private credential — it must never be sent to room members.
SETUP_STRING="$("$NODE_BIN" -e '
	const [url, token, ownerToken] = process.argv.slice(1)
	const json = JSON.stringify({ url, token, ownerToken })
	const b64 = Buffer.from(json, "utf8").toString("base64url")
	process.stdout.write("apple-presence:setup:v1:" + b64)
' "$RELAY_URL" "$TOKEN" "$OWNER")"

cat <<EOF

==> Apple Timer presence relay installed and running (auto-starts on boot)

  Relay URL    $RELAY_URL
  Room token   $TOKEN
  Owner token  $OWNER

  Setup string S (paste this into the plugin's "Create a room"):
    $SETUP_STRING

  !! S contains your owner token. Keep it to yourself — NEVER send S to members.
  !! Members join with an invite string the owner generates per person in the plugin.

  In Obsidian -> Settings -> Apple Timer -> Presence:
    Owner:  enable Presence -> Create a room -> paste S -> Copy invite string -> send
            that invite to each member (one invite per person).
    Member: enable Presence -> Join a room -> paste the invite string you received.

  Removing someone: click the X next to their name (owner only) — it revokes all
  their seats directly, no server re-run needed. To let them back in, just Copy a
  new invite string and send it. Send each person only ONE invite: an unused spare
  stays usable for 7 days — a removed person could use it to return on their own.
  Rebuild the room to revoke every seat and rotate the key.

  BREAKING UPGRADE: this relay is encrypted-only and seat-authenticated. Upgrade the
  relay FIRST (re-run this script), then upgrade every member's plugin, then the owner
  rebuilds the room and re-invites everyone. Old plaintext rooms no longer work.

  Service:    systemctl status $SERVICE   |   journalctl -u $SERVICE -f
  Firewall:   if ufw is active, open the port — e.g. sudo ufw allow $PORT/tcp
              (tailnet-only: sudo ufw allow in on tailscale0 to any port $PORT proto tcp)
  Internet:   plain HTTP is for LAN/tailnet use — behind a public address, put an
              HTTPS reverse proxy (e.g. Caddy) in front; see relay/README.md
EOF