# Apple Timer presence relay

Self-hosted relay for Apple Timer's opt-in **Presence** feature. Zero npm dependencies, memory-only (no disk writes, no request logs by default), Node ≥ 18. The relay never initiates connections — every plugin client polls it over plain HTTP(S).

One relay process = one room per token. Everyone who should see each other uses the same URL + token.

**Room modes (`RELAY_MODE`):** `plaintext` (default) serves the v1 protocol exactly as before; `encrypted` serves the E2E v2 protocol — the relay becomes a content-blind ciphertext mailbox (envelope validation only, no field inspection, no per-person filtering). One room is one mode for everyone: wrong-version requests get a loud empty 400 so mismatched clients fail visibly instead of silently seeing an empty room. See the plugin README's *Encrypted rooms* section for the full threat model and setup flow.

**Version compatibility:** the relay validates and forwards every presence field it knows; unknown fields are silently dropped. Plugin 1.14.0 added public focus-together coordination fields (`invite` / `joined` / `synced`) — **upgrade the relay before the plugins** (re-run `install.sh`, it is idempotent and keeps your token), otherwise an old relay strips the invite channel and focus-together invitations never reach the room. Old plugins keep working against a new relay. The E2E v2 protocol (encrypted rooms) follows the same rule: upgrade the relay first, then ALL member plugins, then switch the room to `RELAY_MODE=encrypted` — a room is one mode for everyone, and mismatched versions fail loudly (empty 400 → red connection dot).

## Quick start

```bash
# 1. generate a room token (256-bit hex)
node apple-presence-relay.mjs --gen-token

# 2. run the relay
RELAY_TOKEN=<token> node apple-presence-relay.mjs

# 3. in Obsidian → Settings → Apple Timer → Presence:
#    enable it, set Relay URL to http://<host>:8787 and paste the room token
```

This runs the relay in your terminal — fine for trying it out. To run it as an always-on service that survives reboots and restarts itself on crashes, see [Deployment](#deployment). For an **encrypted room**, add `RELAY_MODE=encrypted` to the environment and use the plugin's *Create encrypted room* flow instead of pasting the bare token (see the plugin README's *Encrypted rooms* section).

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_TOKEN` | *(required)* | Room token; the process refuses to start without it. `Authorization: Bearer <token>` is checked in constant time; anything else gets an empty 404 |
| `RELAY_PORT` | `8787` | Listen port (`0` = OS-assigned, printed on the ready line) |
| `HOST` | `0.0.0.0` | Bind address. On a machine with a public IP, prefer binding your tailscale/LAN IP instead of `0.0.0.0` |
| `RELAY_SLOT_TTL_MS` | `86400000` (24 h) | Member slots silent for longer than this are dropped from memory |
| `RELAY_LOG` | off | `'1'` logs one line per request to stdout (debugging only; off by default for privacy) |
| `RELAY_MODE` | `plaintext` | `plaintext` = v1 protocol; `encrypted` = E2E v2 ciphertext mailbox. Any other value refuses to start. Wrong-version requests get an empty 400 |

Under the systemd deployments below, these variables live in `/etc/apple-presence-relay/token.env` (root-only, chmod 600) and are injected via `EnvironmentFile=`.

## Deployment

### Install script (recommended — Linux with systemd)

One command installs the relay as a systemd service that auto-starts on boot:

```bash
curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash
```

Prefer to read it before running it? Download, inspect, then execute:

```bash
curl -fsSL -o install.sh https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh
less install.sh
sudo bash install.sh
```

What the script does — and it is idempotent: re-run it any time to upgrade the relay code; your room token survives:

1. Checks for Node ≥ 18; installs Node 22 LTS via NodeSource on apt-based systems when missing or too old
2. Installs `apple-presence-relay.mjs` + `relay-core.mjs` into `/opt/apple-presence-relay/`
3. Generates a room token (or keeps the existing one) in `/etc/apple-presence-relay/token.env`, chmod 600 — the token never appears in the unit file
4. Writes a hardened systemd unit (`DynamicUser`, `ProtectSystem=strict`, `Restart=on-failure`) and enables it, so the relay comes back on every boot
5. Health-checks the live service (an unauthenticated probe must get the relay's empty 404, an authenticated probe must get 200), then prints your **Relay URL** (prefers the Tailscale IP when present), **room token**, and the three plugin settings steps

Install-time overrides, e.g. `RELAY_PORT=9000 sudo -E bash install.sh` (`sudo -E` passes them through):

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_TOKEN` | *(generated)* | Seed a specific token — useful when migrating an existing room to a new host |
| `RELAY_PORT` | `8787` | Listen port; persisted into `token.env` |
| `HOST` | `0.0.0.0` | Bind address; persisted into `token.env` |
| `RELAY_MODE` | `plaintext` | Room mode; persisted into `token.env`, kept on idempotent re-runs. Switch an existing room with `RELAY_MODE=encrypted sudo -E bash install.sh` — upgrade ALL member plugins first |
| `RELAY_ROTATE` | off | `1` forces a NEW room token (wins over `RELAY_TOKEN` and the kept token) — the server half of dual rotation when removing someone from an encrypted room; the old token stops working immediately |

Uninstall:

```bash
sudo systemctl disable --now apple-presence-relay
sudo rm -rf /opt/apple-presence-relay /etc/apple-presence-relay /etc/systemd/system/apple-presence-relay.service
```

Firewall: if `ufw` is active, open the port — `sudo ufw allow 8787/tcp`; tailnet-only variant: `sudo ufw allow in on tailscale0 to any port 8787 proto tcp`.

### Manual systemd

Same layout as the install script, step by step (run from a checkout of this repo):

```bash
# 1. relay files
sudo mkdir -p /opt/apple-presence-relay
sudo cp relay/apple-presence-relay.mjs relay/relay-core.mjs /opt/apple-presence-relay/

# 2. room token + config (the only place the token lives; root-only)
sudo mkdir -p /etc/apple-presence-relay && sudo chmod 750 /etc/apple-presence-relay
echo "RELAY_TOKEN=$(node relay/apple-presence-relay.mjs --gen-token)" | sudo tee /etc/apple-presence-relay/token.env >/dev/null
echo "RELAY_PORT=8787" | sudo tee -a /etc/apple-presence-relay/token.env >/dev/null
echo "HOST=0.0.0.0" | sudo tee -a /etc/apple-presence-relay/token.env >/dev/null
sudo chmod 600 /etc/apple-presence-relay/token.env

# 3. systemd unit (adjust ExecStart if `command -v node` is not /usr/bin/node)
sudo tee /etc/systemd/system/apple-presence-relay.service >/dev/null <<'EOF'
[Unit]
Description=Apple Timer presence relay
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=/etc/apple-presence-relay/token.env
ExecStart=/usr/bin/node /opt/apple-presence-relay/apple-presence-relay.mjs
Restart=on-failure
DynamicUser=yes
ProtectSystem=strict
PrivateTmp=yes
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF

# 4. start + auto-start on boot
sudo systemctl daemon-reload
sudo systemctl enable --now apple-presence-relay

# 5. verify: no token → empty 404; with token → 200 JSON
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/apple-presence/v1/room
curl -s -H "Authorization: Bearer $(sudo sed -nE 's/^RELAY_TOKEN=(.*)$/\1/p' /etc/apple-presence-relay/token.env)" \
  http://127.0.0.1:8787/apple-presence/v1/room
```

### Docker

```bash
docker run -d --name apple-relay --restart unless-stopped -p 8787:8787 \
  -e RELAY_TOKEN=<token> -v "$PWD/relay:/relay:ro" \
  node:22-alpine node /relay/apple-presence-relay.mjs
```

`--restart unless-stopped` brings the relay back on boot as long as the Docker daemon itself is enabled as a service.

### Tailscale & HTTPS

Run the relay on any always-on machine in your tailnet and use its `100.x.y.z` address as the Relay URL — traffic is encrypted end to end by Tailscale, no ports open to the internet. The install script already prefers the Tailscale IP when printing the Relay URL.

For public-internet hosting, put an HTTPS reverse proxy in front (or use `tailscale serve`) and hand out the `https://` URL. Caddy does automatic Let's Encrypt certs in two lines:

```
# /etc/caddy/Caddyfile
relay.example.com {
	reverse_proxy 127.0.0.1:8787
}
```

Then set `HOST=127.0.0.1` in `/etc/apple-presence-relay/token.env` and `sudo systemctl restart apple-presence-relay`, so only Caddy's HTTPS port faces the world.

## Security model (read this)

**Plaintext rooms (`RELAY_MODE=plaintext`, the default):**

- **The relay operator can see everything in the room.** Self-hosting = self-trusting. Never point the plugin at a plaintext relay you do not control.
- **The token is full room authority.** Anyone holding it can read the room and write presence — including claiming `?me=<someone else's personId>` to read titles shared with that person. There are no per-person credentials; rooms are for people who trust each other (household, close teammates), not adversarial environments.

**Encrypted rooms (`RELAY_MODE=encrypted`, E2E v2):**

- **The operator sees ciphertext and routing metadata only** — pseudonymous member ids, device kind, online timing and packet sizes. Never names, phases, countdowns, titles or records: the whole payload is AES-256-GCM-sealed with a room key that never reaches the relay (it travels inside the pairing string).
- **The token is still full room authority at the routing layer** — anyone holding it can occupy slots and see who is online. Removing someone therefore takes **dual rotation**: `RELAY_ROTATE=1` re-run (new token) + a fresh *Create encrypted room* in the plugin (new key) + re-invite everyone.
- **One key per room**: members can technically decrypt each other's per-pair entries; the opt-in is client-enforced. Rooms remain trust circles. No forward secrecy — a leaked key means rebuild the room (presence keeps no history). An actively malicious relay can drop/replay packets; content stays confidential, freshness is not guaranteed against it.

**Both modes:**

- **Token rotation** = generate a new token (or re-run install.sh with `RELAY_ROTATE=1`), restart the relay, update every member's settings.
- **Transport**: plain `http://` is fine on a trusted LAN/tailnet segment; use Tailscale or an HTTPS proxy for anything crossing networks you do not trust.
- **Privacy**: state lives only in process memory; nothing touches disk; request logging is off by default. Restarting the relay wipes the room — clients rebuild it within one poll (~3 s).

## What flows through the relay

Per member device slot: display name, phase (focus/break/idle), running flag, remaining milliseconds, cycle index, today's completed count & minutes, device kind (desktop/ios/android). Session title and task text flow **only** between pairs where the sender explicitly opted in, and the relay only ever delivers them to the addressed person's `?me=` query. See the plugin README's *Presence (opt-in)* section for the full field list.

In **encrypted** mode all of the above rides inside one AES-256-GCM ciphertext per slot; the relay validates only the routing envelope (`v`, `id`, `personId`, `device`, payload charset/size) and forwards payloads verbatim to every member — decryption and per-pair filtering happen in the clients.
