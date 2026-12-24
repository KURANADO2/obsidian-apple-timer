# Apple Timer presence relay

Self-hosted relay for Apple Timer's opt-in **Presence** feature. Zero npm dependencies, Node ≥ 18. The relay never initiates connections — every plugin client polls it over plain HTTP(S).

**Encrypted-only.** Rooms are end-to-end encrypted (E2E v2): the relay is a content-blind ciphertext mailbox — it validates only the routing envelope, stores opaque payloads, and forwards them verbatim. The old plaintext v1 protocol and the `RELAY_MODE` switch are gone. Live presence state is memory-only (restarting empties the room, clients rebuild within one poll); the **seat roster** persists to a small file so revoked members do not resurrect on restart.

One relay process = one room. Everyone who should see each other uses the same URL + room token **plus a per-person seat credential** signed by the owner.

## Authentication model

Two tokens, two purposes:

- **Room token** (`RELAY_TOKEN`) — `Authorization: Bearer` on the presence/room paths. Necessary but no longer sufficient: every room request also carries a seat credential (`X-Seat-Id` / `X-Seat-Secret` / `X-Seat-Ticket`).
- **Owner token** (`RELAY_OWNER_TOKEN`) — `Authorization: Bearer` on the `/apple-presence/v2/admin/*` paths, and the HMAC key that signs seat tickets. The owner's plugin holds it (in the setup string S and `data.json`); it never travels inside a member invite.

**Seats (one credential per person).** The owner's plugin issues each invite a fresh `seatId` + `seatSecret` + `ticket`, where `ticket = HMAC-SHA256(ownerToken, seatId|sha256(seatSecret)|issuedAt)` (issuedAt rides inside the ticket). On first use the relay verifies the ticket (valid for **7 days** on the relay clock) and registers the seat (trust-on-first-use); afterwards it checks the secret hash in constant time and binds the seat to the broadcaster's `personId`. A seat lent to another identity is rejected.

**403 split.** A revoked seat → `403 {"error":"revoked"}`; any other credential failure (missing headers, wrong secret, wrong/expired ticket) → an **empty 403** (silence discipline — a forger learns nothing). The plugin shows "you have been removed" for the first and "seat credential invalid" for the last.

**Admin endpoints** (owner token): `POST /apple-presence/v2/admin/kick {personId}` (revoke all that identity's seats + delete slots — **no identity ban**, kick model B), `POST .../revoke {seatId}`, `GET .../seats` (roster). Wrong/missing owner token → empty 404. All idempotent. A removed person holding a fresh owner-signed invite can register its new seat and return; locking someone out for good is a room rebuild (revoke every seat + rotate the key).

Unauthenticated or unknown requests always get an empty 404 — the relay never admits it exists.

## Quick start

```bash
# 1. generate two tokens (256-bit hex each)
node apple-presence-relay.mjs --gen-token   # room token
node apple-presence-relay.mjs --gen-token   # owner token

# 2. run the relay
RELAY_TOKEN=<room> RELAY_OWNER_TOKEN=<owner> node apple-presence-relay.mjs

# 3. in Obsidian → Settings → Apple Timer → Presence:
#    enable it → Create a room → paste the setup string S (URL + room token + owner token)
#    then Copy invite string and send one invite per member
```

This runs the relay in your terminal — fine for trying it out. To run it as an always-on service that survives reboots and restarts itself on crashes, see [Deployment](#deployment). The install script prints the setup string S for you.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_TOKEN` | *(required)* | Room token; the process refuses to start without it. `Authorization: Bearer <token>` is checked in constant time on room paths; anything else gets an empty 404 |
| `RELAY_OWNER_TOKEN` | *(required)* | Owner token; signs seat tickets and authenticates the admin paths. The process refuses to start without it |
| `RELAY_PORT` | `8787` | Listen port (`0` = OS-assigned, printed on the ready line) |
| `HOST` | `0.0.0.0` | Bind address. On a machine with a public IP, prefer binding your tailscale/LAN IP instead of `0.0.0.0` |
| `RELAY_SLOT_TTL_MS` | `86400000` (24 h) | Member slots silent for longer than this are dropped from memory |
| `RELAY_STATE_FILE` | `/var/lib/apple-presence-relay/seats.json` | Seat roster file (pseudonymous ids, credential hashes, revocation flags). Written atomically only on registration/revocation — never on the polling path |
| `RELAY_LOG` | off | `'1'` logs one line per request to stdout (debugging only; off by default for privacy) |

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

What the script does — and it is idempotent: re-run it any time to upgrade the relay code; both tokens survive:

1. Checks for Node ≥ 18; installs Node 22 LTS via NodeSource on apt-based systems when missing or too old
2. Installs `apple-presence-relay.mjs` + `relay-core.mjs` + `seat-store.mjs` into `/opt/apple-presence-relay/`
3. Generates a room token **and** an owner token (or keeps the existing ones) in `/etc/apple-presence-relay/token.env`, chmod 600 — neither appears in the unit file
4. Creates the seat-roster state directory `/var/lib/apple-presence-relay` (mode 750; the file itself is written 600)
5. Writes a hardened systemd unit (`DynamicUser`, `StateDirectory`, `ProtectSystem=strict`, `Restart=on-failure`) and enables it
6. Health-checks the live service (`admin/seats`: unauthenticated → empty 404, owner-token → 200), then prints your **Relay URL**, both tokens, and the **setup string S** with create/join steps

**S contains your owner token — keep it to yourself, never send it to members.** Members join with a per-person invite string the owner generates in the plugin.

Install-time overrides, e.g. `RELAY_PORT=9000 sudo -E bash install.sh` (`sudo -E` passes them through):

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_TOKEN` | *(generated)* | Seed a specific room token — useful when migrating an existing room to a new host |
| `RELAY_OWNER_TOKEN` | *(generated)* | Seed a specific owner token — use this to rotate a leaked owner token, then rebuild the room in the plugin |
| `RELAY_PORT` | `8787` | Listen port; persisted into `token.env` |
| `HOST` | `0.0.0.0` | Bind address; persisted into `token.env` |
| `RELAY_ROTATE` | off | `1` forces a NEW **room token only** (the owner token is kept — seat ticket verification depends on it). Use for token rotation / moving hosts, then rebuild the room |
| `RELAY_STATE_DIR` / `RELAY_STATE_FILE` | `/var/lib/apple-presence-relay` | Seat roster location |

Removing a single member does **not** need any of this — the owner clicks ✕ in the plugin (admin kick). Re-run with `RELAY_ROTATE=1` only for a room-token rotation; rebuild the room afterwards.

Uninstall:

```bash
sudo systemctl disable --now apple-presence-relay
sudo rm -rf /opt/apple-presence-relay /etc/apple-presence-relay /var/lib/apple-presence-relay /etc/systemd/system/apple-presence-relay.service
```

Firewall: if `ufw` is active, open the port — `sudo ufw allow 8787/tcp`; tailnet-only variant: `sudo ufw allow in on tailscale0 to any port 8787 proto tcp`.

### Manual systemd

Same layout as the install script, step by step (run from a checkout of this repo):

```bash
# 1. relay files
sudo mkdir -p /opt/apple-presence-relay
sudo cp relay/apple-presence-relay.mjs relay/relay-core.mjs relay/seat-store.mjs /opt/apple-presence-relay/

# 2. room token + owner token + config (the only place they live; root-only)
sudo mkdir -p /etc/apple-presence-relay && sudo chmod 750 /etc/apple-presence-relay
{
  echo "RELAY_TOKEN=$(node relay/apple-presence-relay.mjs --gen-token)"
  echo "RELAY_OWNER_TOKEN=$(node relay/apple-presence-relay.mjs --gen-token)"
  echo "RELAY_PORT=8787"
  echo "HOST=0.0.0.0"
  echo "RELAY_STATE_FILE=/var/lib/apple-presence-relay/seats.json"
} | sudo tee /etc/apple-presence-relay/token.env >/dev/null
sudo chmod 600 /etc/apple-presence-relay/token.env
sudo mkdir -p /var/lib/apple-presence-relay && sudo chmod 750 /var/lib/apple-presence-relay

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
StateDirectory=apple-presence-relay
ProtectSystem=strict
PrivateTmp=yes
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF

# 4. start + auto-start on boot
sudo systemctl daemon-reload
sudo systemctl enable --now apple-presence-relay

# 5. verify: no token → empty 404; with owner token → 200 JSON
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/apple-presence/v2/admin/seats
curl -s -H "Authorization: Bearer $(sudo sed -nE 's/^RELAY_OWNER_TOKEN=(.*)$/\1/p' /etc/apple-presence-relay/token.env)" \
  http://127.0.0.1:8787/apple-presence/v2/admin/seats
```

### Docker

```bash
docker run -d --name apple-relay --restart unless-stopped -p 8787:8787 \
  -e RELAY_TOKEN=<room> -e RELAY_OWNER_TOKEN=<owner> \
  -e RELAY_STATE_FILE=/data/seats.json -v apple-relay-data:/data \
  -v "$PWD/relay:/relay:ro" \
  node:22-alpine node /relay/apple-presence-relay.mjs
```

`--restart unless-stopped` brings the relay back on boot as long as the Docker daemon itself is enabled as a service. The named volume keeps the seat roster across container restarts.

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

- **The operator sees ciphertext and routing metadata only** — pseudonymous member ids, seat ids, device kind, online timing and packet sizes. Never names, phases, countdowns, titles or records: the whole payload is AES-256-GCM-sealed with a room key that never reaches the relay (it travels inside the invite string).
- **Access needs the room token plus a valid seat.** The token alone is no longer full authority: a revoked seat is locked out even holding the token. Removing someone is a direct admin kick (revoke all their seats + delete slots, no identity ban), not a token rotation; a fresh owner-signed invite lets them return.
- **The owner token is the authority to sign invites and kick.** It lives in the setup string S and the owner's `data.json`. If it leaks, an attacker can forge seats and kick anyone — rotate it (`RELAY_OWNER_TOKEN=<new> sudo -E bash install.sh`) and rebuild the room.
- **Spare-invite caveat:** an invite is not bound to a named recipient. An unused spare invite stays usable for 7 days, so a removed person holding one could let themselves back in within that window without a new invite from the owner — or watch silently through an unbound seat (visible only as an "Unbound seat" roster row, not in the member list). Send each person only one invite; watch the unbound-seat rows to catch silent watchers. Rebuild the room (revoke every seat + rotate the key) to lock someone out for good. A future account system closes this gap.
- **One key per room**: members can technically decrypt each other's per-pair entries; the opt-in is client-enforced. Rooms remain trust circles. No forward secrecy — a leaked key means rebuild the room (presence keeps no history). An actively malicious relay can drop/replay packets; content stays confidential, freshness is not guaranteed against it.
- **Seat roster file:** `/var/lib/apple-presence-relay/seats.json` holds only pseudonymous seat ids, credential hashes, bound personIds and revocation flags — never names, content or timing statistics. Legacy model-A files may carry a `bans` array; it is ignored on load and disappears on the next save. Written atomically (temp + rename) only on registration/revocation. If it is corrupted the relay starts with an empty roster and logs a warning (kicked members may need re-kicking).
- **Transport**: plain `http://` is fine on a trusted LAN/tailnet segment; use Tailscale or an HTTPS proxy for anything crossing networks you do not trust.
- **Privacy**: live presence state lives only in process memory; request logging is off by default. Restarting the relay wipes the room — clients rebuild it within one poll (~3 s) — while the seat roster survives.

## What flows through the relay

Per member device slot the relay stores: a routing envelope (`v`, `id`, `personId`, `device`, `seatId`) and one opaque AES-256-GCM ciphertext payload. It validates only the envelope (charset/size caps) and forwards payloads verbatim to every authenticated member — decryption and per-pair filtering happen in the clients. The plaintext fields inside the ciphertext (display name, phase, running flag, remaining ms, cycle index, today's count & minutes, focus-together coordination, per-pair titles/records) are described in the plugin README's *Presence (opt-in)* section; the relay never sees them.

## Breaking upgrade (from plaintext / pre-seat versions)

This relay is encrypted-only and seat-authenticated; the v1 plaintext routes are removed (they now return empty 404). Upgrade in order: (1) re-run `install.sh` (generates both tokens + the state directory); (2) upgrade every member's plugin; (3) the owner rebuilds the room (pasting the new setup string S) and re-invites everyone. An old plugin against this relay fails to connect; a new plugin against an old relay shows "relay version too old". Both ends must upgrade together.