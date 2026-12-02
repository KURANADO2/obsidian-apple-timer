# Apple Timer presence relay

Self-hosted relay for Apple Timer's opt-in **Presence** feature. Zero npm dependencies, memory-only (no disk writes, no request logs by default), Node ≥ 18. The relay never initiates connections — every plugin client polls it over plain HTTP(S).

One relay process = one room per token. Everyone who should see each other uses the same URL + token.

## Quick start

```bash
# 1. generate a room token (256-bit hex)
node apple-presence-relay.mjs --gen-token

# 2. run the relay
RELAY_TOKEN=<token> node apple-presence-relay.mjs

# 3. in Obsidian → Settings → Apple Timer → Presence:
#    enable it, set Relay URL to http://<host>:8787 and paste the room token
```

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_TOKEN` | *(required)* | Room token; the process refuses to start without it. `Authorization: Bearer <token>` is checked in constant time; anything else gets an empty 404 |
| `RELAY_PORT` | `8787` | Listen port (`0` = OS-assigned, printed on the ready line) |
| `HOST` | `0.0.0.0` | Bind address. On a machine with a public IP, prefer binding your tailscale/LAN IP instead of `0.0.0.0` |
| `RELAY_SLOT_TTL_MS` | `86400000` (24 h) | Member slots silent for longer than this are dropped from memory |
| `RELAY_LOG` | off | `'1'` logs one line per request to stdout (debugging only; off by default for privacy) |

## Deployment examples

### systemd

```ini
# /etc/systemd/system/apple-presence-relay.service
[Unit]
Description=Apple Timer presence relay
After=network.target

[Service]
ExecStart=/usr/bin/node /opt/apple-presence-relay/apple-presence-relay.mjs
Environment=RELAY_TOKEN=<token>
Environment=HOST=100.x.y.z
Restart=on-failure
DynamicUser=yes
ProtectSystem=strict
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

Copy both `apple-presence-relay.mjs` and `relay-core.mjs` into the same directory.

### Docker

```bash
docker run -d --name apple-relay -p 8787:8787 \
  -e RELAY_TOKEN=<token> -v "$PWD/relay:/relay:ro" \
  node:22-alpine node /relay/apple-presence-relay.mjs
```

### Tailscale (recommended for cross-network rooms)

Run the relay on any always-on machine in your tailnet and use its `100.x.y.z` address as the Relay URL — traffic is encrypted end to end by Tailscale, no ports open to the internet. For public-internet hosting, put an HTTPS reverse proxy (caddy/nginx) or `tailscale serve` in front and use the `https://` URL.

## Security model (read this)

- **The relay operator can see everything in the room.** Self-hosting = self-trusting. Never point the plugin at a relay you do not control.
- **The token is full room authority.** Anyone holding it can read the room and write presence — including claiming `?me=<someone else's personId>` to read titles shared with that person. There are no per-person credentials; rooms are for people who trust each other (household, close teammates), not adversarial environments.
- **Token rotation** = generate a new token, restart the relay, update every member's settings.
- **Transport**: plain `http://` is fine on a trusted LAN/tailnet segment; use Tailscale or an HTTPS proxy for anything crossing networks you do not trust.
- **Privacy**: state lives only in process memory; nothing touches disk; request logging is off by default. Restarting the relay wipes the room — clients rebuild it within one poll (~3 s).

## What flows through the relay

Per member device slot: display name, phase (focus/break/idle), running flag, remaining milliseconds, cycle index, today's completed count & minutes, device kind (desktop/ios/android). Session title and task text flow **only** between pairs where the sender explicitly opted in, and the relay only ever delivers them to the addressed person's `?me=` query. See the plugin README's *Presence (opt-in)* section for the full field list.
