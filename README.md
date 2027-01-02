<div align="center">

<img src="public/logo.png" alt="OCI Telemetry Console Logo" width="76" />

# OCI Telemetry Console

**Lightweight multi-node infrastructure, Docker container, and alert monitoring hub built for Oracle Cloud Infrastructure (OCI) Always-Free VMs.**

![Node.js](https://img.shields.io/badge/Node.js-Express%205-000000?style=flat-square&logo=node.js&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Unix%20Socket%20API-000000?style=flat-square&logo=docker&logoColor=38bdf8)
![Alerts](https://img.shields.io/badge/Alerts-OCI%20Email%20Delivery-000000?style=flat-square&logo=oracle&logoColor=C74634)
![Deploy](https://img.shields.io/badge/CI%2FCD-GitHub%20Actions-000000?style=flat-square&logo=github-actions&logoColor=white)

</div>

---

## Overview

**OCI Telemetry Console** (`oci-admin-hub`) is a fast, zero-database, obsidian-themed monitoring console designed specifically to keep **Oracle Always-Free** instances healthy, observable, and compliant with Oracle's 20% idle RAM reclamation rule.

It runs as a single lightweight Node.js (Express 5) process on the primary Hub VM behind Nginx + Let's Encrypt, and accepts push-based telemetry from any number of remote Linux guest VMs via a single-command `systemd` agent.

---

## Key Features

### Multi-Node Real-Time Telemetry
- **Task Manager-style CPU % (0–100%)** on both the primary Hub (`systeminformation.currentLoad()`) and remote guest VMs (`/proc/stat` deltas), with 1-minute load average and core count shown as secondary context.
- **Active Memory Allocation (RAM)** with live SVG area chart and a visual **20% Oracle reclamation limit** marker.
- **Dual Network Waveforms** — live auto-scaled inbound (`RX`) and outbound (`TX`) throughput plus cumulative byte totals and peak indicators.
- **Boot Volume Storage** — filters out loop/snap/overlay pseudo-filesystems to display accurate used vs. remaining disk space.
- **Adaptive Polling Cadence** — streams every **3s** while a browser tab is open, and drops to a lightweight **120s (2-minute)** idle check when no viewer is connected so 24/7 alerting keeps working with minimal overhead.
- **Dedicated VM Routes** — every VM has a clean, bookmarkable URL slug (e.g., `/nodes/oci-amd-vm`, `/nodes/arm-primary-130-210-115-179`, or `/nodes/local`), with middle-click new-tab support and browser Back/Forward navigation.

### Lightweight Docker Container Monitoring
- Reads live container resource metrics **directly over `/var/run/docker.sock`** (`GET /containers/{id}/stats?stream=false&one-shot=true`) — zero `docker stats` CLI spawning overhead (Windows dev falls back to `\\.\pipe\docker_engine`).
- **Per-container Task Manager-scaled CPU % (0–100%)**, RAM used/limit (`%`), live network `↓ RX/s • ↑ TX/s` rates (with restart-safe delta math), Block I/O read/write, and active PIDs.
- **Metadata & live stats decoupled:** slow-changing metadata (`docker ps`, `inspect`, `image inspect`, Git commit resolution via OCI labels / image tag / Compose working directory) caches for **30s**, while socket stats refresh every **5s** with an overlap lock and non-fatal error isolation.
- **Interactive UI:** `Name | CPU | RAM | Net` sort pills, aggregate running CPU & RAM summary pill, and a live-updating detail modal with healthcheck logs, exposed ports, rebuild time, and commit links.

### Stack Health & Process Inspector
- **Dev Stack Monitor** — tracks status and versions for Nginx, PostgreSQL, Redis, Docker, PM2, Fail2ban, UFW, Node.js, Python 3, and Git (cached 30s).
- **Top 10 Heavy Processes** — sortable live table (`CPU %` / `RAM %`) filtered to exclude transient telemetry subshells.

### Oracle Always-Free Compliance
- `services/memoryHold.js` pins an active memory buffer (default **420 MB**) with periodic 4 KB page-touching to keep utilization safely above Oracle's 20% idle reclamation threshold. Configurable via `MEMORY_HOLD_MB` (set to `0` only when explicitly pausing it).

### Smart Email Alerting (OCI Email Delivery / Any SMTP)
- **Light-mode HTML + plain-text emails** sent via `nodemailer` with email-safe table layouts, colored status bars (`ALERT` / `RESOLVED` / `TEST`), key-value metrics, latest container `healthLog` output, and direct links to `/nodes/<vm-slug>`.
- **Per-VM alerts:** Offline (`> 5m`), high CPU, high RAM, Oracle low-RAM (`< 20%`), and high Disk.
- **Per-container alerts:** Automatic crash-restart (`restartCount` jump), `dead` state, sustained `exited`/`restarting`, `unhealthy` healthcheck, high CPU, and high RAM (when limited).
- **Built-in edge-case protection** (detailed below) to prevent false alarms during app builds, manual restarts, push rebuilds, and VM reboots.

### Hidden Per-VM Recipient Routing (`/alpha`)
- Protected route accessible **only by typing `/alpha`** (no link is shown on the main dashboard).
- **Locked Primary Owner email(s)** read dynamically from `ALERT_TO` in `.env` — always receives **all** alerts for every current and **future** VM, and cannot be edited, paused, or deleted via the UI or API.
- **Additional recipients** can be added, labeled, assigned to specific VMs, paused/resumed, edited, tested, or deleted.
- Stored in `data/alert-recipients.json` (gitignored, atomic writes, `chmod 600`) so rules survive `git pull` deploys and PM2 restarts.
- **Separate private emails** per recipient (no shared `To:` lists) and **independent per-recipient hourly rate limits** so extra recipients can never starve the primary owner's alert quota.

---

## Architecture

```mermaid
flowchart LR
    subgraph GuestVMs["Guest Linux VMs"]
        Agent["oci-telemetry-agent (systemd)\n3s live / 120s idle\n/proc/stat + docker.sock"]
    end

    subgraph HubVM["Primary Hub VM (OCI Always-Free)"]
        Nginx["Nginx Reverse Proxy\nLet's Encrypt TLS"]
        App["Express 5 App (PM2: ociadmin)\n127.0.0.1:3000"]
        Mem["memoryHold.js\n420MB Active Buffer"]
        Docker["dockerService.js\nUnix Socket Stats"]
        Nodes["nodeManager.js\nIn-Memory Registry"]
        Alerts["alertService.js\nEdge-Case Engine"]
        Store["recipientStore.js\ndata/alert-recipients.json"]
    end

    SMTP["OCI Email Delivery\n(SMTP / STARTTLS :587)"]
    Browser["Admin Browser"]

    Agent -->|"POST /api/nodes/report\n(x-node-token)"| Nginx
    Browser -->|"HTTPS (Session Auth)"| Nginx
    Nginx --> App
    App --> Mem
    App --> Docker
    App --> Nodes
    Nodes --> Alerts
    App -->|"2m idle Hub check\n+ offline sweep"| Alerts
    Store --> Alerts
    Alerts -->|"1 email per recipient"| SMTP
```

### Project Structure

```text
OCIAdmin/
├── .github/workflows/
│   └── deploy.yml              # GitHub Actions SSH deploy (npm ci + PM2 restart)
├── config/
│   └── index.js                # dotenv loader, alert thresholds, safe secret handling
├── middleware/
│   ├── auth.js                 # Session authentication (requireAuth)
│   └── rateLimiter.js          # Login rate limiter (5 attempts / 15m)
├── public/
│   ├── favicon.svg             # Transparent white Oracle-style O monogram
│   ├── install-agent.sh        # One-command Linux guest agent installer
│   └── logo.png                # Dashboard brand logo
├── routes/
│   ├── apiRoutes.js            # Telemetry ingestion, node stats, alert CRUD & test API
│   ├── authRoutes.js           # Login/logout, static logo & agent installer routes
│   └── dashboardRoutes.js      # /, /nodes/:nodeId, and hidden /alpha routes
├── services/
│   ├── alertService.js         # Alert engine, hysteresis, rebuild/reboot grace, SMTP
│   ├── dockerService.js        # Direct socket stats collector + commit/metadata parser
│   ├── memoryHold.js           # Oracle Always-Free active RAM buffer
│   ├── nodeManager.js          # Multi-node state, slug resolution, delta orchestration
│   ├── recipientStore.js       # Atomic JSON store for /alpha per-VM routing rules
│   └── telemetryService.js     # Local host CPU/RAM/disk/net/process/dev-stack metrics
├── views/
│   ├── alphaView.js            # Hidden /alpha alert email routing UI
│   ├── dashboardView.js        # Main obsidian telemetry console UI
│   └── loginView.js            # Sign-in page UI
├── app.js                      # Express app assembly, headers, sessions, routers
├── server.js                   # Memory hold init, 2m alert loop, localhost listener
├── .env.example                # Safe environment variable template
└── AGENTS.md                   # Repository operational & security guidelines
```

---

## Alerting Rules & Edge-Case Safeguards

| Trigger | Threshold | Sustained / Timing | Recovery Margin |
| :--- | :--- | :--- | :--- |
| **VM Offline** | No beacon | **5 min** (`300s`) — swept every 2m (arrives in 5–7m) | Immediate on next beacon |
| **VM High CPU** | `>= 85%` | **10 min** wall-clock (ignores 5–7m app builds) | `<= 75%` |
| **VM High RAM** | `>= 90%` | **4 min** wall-clock | `<= 82%` |
| **VM Low RAM (Oracle)** | `< 20%` | **4 min** wall-clock | `>= 22%` |
| **VM High Disk** | `>= 90%` | **4 min** wall-clock | `<= 85%` |
| **Container Crash-Restart** | `restartCount` increases | **Immediate** | — |
| **Container Dead** | `state === 'dead'` | **Immediate** | Back to `running` |
| **Container Exited / Restarting** | Non-running state | **2nd consecutive check** (skips brief manual restarts) | Back to `running` |
| **Container Unhealthy** | `health === 'unhealthy'` | **Immediate** (includes `healthLog`; ignores `starting`) | `healthy` or `none` |
| **Container High CPU** | `>= 85%` (0–100% VM scale) | **10 min** wall-clock | `<= 75%` |
| **Container High RAM** | `>= 90%` of container limit | **4 min** wall-clock | `<= 82%` |

Additional safeguards built into `services/alertService.js`:
- **Silent startup baseline:** First observation after Hub boot is recorded without sending alerts.
- **Hub restart grace window:** Waits **3 minutes** after startup before running offline sweeps.
- **Planned rebuild detection:** Alert state is keyed by `composeProject/composeService` or container `name` (not ephemeral container ID). When `id` or `rebuiltAt` changes, baselines reset silently with no false crash alert.
- **VM reboot grace window:** Detects `uptimeHours` drops and silently applies a **5-minute** boot grace window (no reboot email sent). Only alerts if a container fails to recover afterward.
- **Docker probe error isolation:** Skips container evaluation whenever `containers.status !== 'ok'`.
- **Clean pruning:** Removed containers (`docker rm` / `docker compose down`) and deleted nodes are silently pruned from memory.
- **Wall-clock timers:** Sustained checks measure elapsed time (`Date.now()`), never tick counts, so switching between `120s` idle and `3s` live never triggers early alerts.
- **Cooldown & rate limits:** **15-minute** cooldown per alert key and **10 emails/hour per recipient** (with `10s` SMTP timeouts).

---

## Configuration (`.env`)

Copy `.env.example` to `.env` and fill in your values. **Never commit `.env` to Git.**

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `PORT` | No | `3000` | Internal listener port (always binds to `127.0.0.1`) |
| `MEMORY_HOLD_MB` | No | `420` | Active RAM buffer size in MB (`0` disables it) |
| `ADMIN_USER` | Yes | `admin` | Dashboard login username |
| `ADMIN_HASH` | Recommended | `""` | `bcryptjs` password hash (preferred over plaintext) |
| `ADMIN_PASSWORD` | Fallback | `""` | Plaintext password (timing-safe compare if `ADMIN_HASH` is empty) |
| `SESSION_SECRET` | Recommended | Random in-memory | Strong random string for Express session cookies |
| `NODE_INGEST_TOKEN` | Yes (for remote VMs) | `""` | Shared token sent via `x-node-token` by guest agents |
| `ALERTS_ENABLED` | No | `false` | Set `true` to enable SMTP alerting and the 2m Hub check loop |
| `HUB_PUBLIC_URL` | No | `https://ociadmin.xeops.in` | Base URL used in email dashboard links |
| `SMTP_HOST` | When alerts enabled | `""` | e.g. `smtp.email.ap-mumbai-1.oci.oraclecloud.com` |
| `SMTP_PORT` | No | `587` | SMTP port (`465` auto-enables TLS) |
| `SMTP_SECURE` | No | `false` | Set `true` for implicit TLS (`465`), `false` for STARTTLS (`587`) |
| `SMTP_USER` | When alerts enabled | `""` | OCI IAM SMTP Credential username |
| `SMTP_PASS` | When alerts enabled | `""` | OCI IAM SMTP Credential password |
| `ALERT_FROM` | When alerts enabled | `""` | Approved sender address (e.g. `noreply@notify.xeops.in`) |
| `ALERT_TO` | When alerts enabled | `""` | Primary **locked** owner recipient email(s), comma-separated |
| `ALERT_COOLDOWN_MINUTES` | No | `15` | Cooldown between repeat alerts for the same event |
| `ALERT_CPU_THRESHOLD` | No | `85` | VM & container CPU alert threshold (`%`) |
| `ALERT_CPU_SUSTAINED_MINUTES` | No | `10` | Elapsed minutes above CPU threshold before alerting |
| `ALERT_RAM_THRESHOLD` | No | `90` | VM & container RAM high threshold (`%`) |
| `ALERT_RAM_LOW_THRESHOLD` | No | `20` | Oracle low-RAM warning threshold (`%`; `0` disables) |
| `ALERT_DISK_THRESHOLD` | No | `90` | Boot volume disk usage threshold (`%`) |
| `ALERT_RESOURCE_SUSTAINED_MINUTES` | No | `4` | Elapsed minutes before RAM/Disk alerts fire |
| `ALERT_MAX_EMAILS_PER_HOUR` | No | `10` | Per-recipient hourly email cap |

> **Tip:** Generate a `bcryptjs` hash for `ADMIN_HASH` locally with:
> ```bash
> node -e "console.log(require('bcryptjs').hashSync('YOUR_PASSWORD', 12))"
> ```

---

## Running Locally

```bash
npm install
cp .env.example .env
# Edit .env with ADMIN_USER / ADMIN_HASH (or ADMIN_PASSWORD)
npm start
```

Open `http://127.0.0.1:3000`. On non-Linux hosts, Linux-specific probes (`pg_isready`, `/proc/net/dev`, systemd dev-stack checks) fall back cleanly without crashing.

---

## Connecting & Updating Guest VMs

### Install on a New Linux VM
Open the dashboard, click **Connect Node**, enter a VM label, and run the generated command on the guest VM:

```bash
sudo bash -c "$(curl -fsSL https://ociadmin.xeops.in/install-agent.sh)" -- \
  --token "YOUR_NODE_INGEST_TOKEN" \
  --name "OCI-AMD-VM"
```

Supports Ubuntu, Debian, Oracle Linux, CentOS, and NixOS (automatically falls back to `/var/lib/oci-telemetry-agent/` if `/usr/local/bin` is read-only).

### Update an Existing Guest VM (Reuses Existing Config)
```bash
sudo bash -c 'source /etc/oci-telemetry-agent.conf && bash <(curl -fsSL "${HUB_URL%/}/install-agent.sh") --token "$NODE_TOKEN" --name "$NODE_NAME" --hub "$HUB_URL" --id "$NODE_ID"'
```

### Verify Agent Service Status
```bash
sudo systemctl status oci-agent.service --no-pager
```

> **Note:** Container resource stats on guest VMs use `python3` to read `/var/run/docker.sock` directly (respects `unix://` `DOCKER_HOST`). Without `python3`, container metadata/health still reports normally and live resource bars stay hidden.

---

## Routes & API Reference

### Pages
| Route | Auth | Description |
| :--- | :---: | :--- |
| `GET /login` | Public | Admin sign-in page |
| `GET /` | Session | Dashboard (defaults to primary `local` node) |
| `GET /nodes/:nodeId` | Session | Dedicated dashboard route per VM (accepts VM slug, name, or `nodeId`) |
| `GET /alpha` | Session | Hidden alert email routing manager (direct URL only) |
| `GET /install-agent.sh` | Public | Serves the Linux guest telemetry agent installer script |
| `GET /logo.png` | Public | Brand logo asset |

### API Endpoints
| Method & Path | Auth | Purpose |
| :--- | :---: | :--- |
| `POST /api/nodes/report` | `x-node-token` | Remote VM telemetry ingestion; returns `{ active, interval }` |
| `GET /api/nodes` | Session | List all nodes (`local` + remote) with `slug` and online status |
| `GET /api/nodes/:nodeId/stats` | Session | Live stats & history for a node (accepts `local`, VM slug, or `nodeId`) |
| `DELETE /api/nodes/:nodeId` | Session | Remove a remote node (also clears its sample & alert state) |
| `GET /api/stats` | Session | Backward-compatible primary local node stats |
| `GET /api/alerts/recipients` | Session | List locked owner emails, custom rules, and available VMs |
| `POST /api/alerts/recipients` | Session | Create a custom per-VM alert recipient |
| `PUT /api/alerts/recipients/:id` | Session | Update email, label, enabled flag, or VMs for a custom recipient |
| `DELETE /api/alerts/recipients/:id` | Session | Delete a custom recipient (`owner:*` locked with `403`) |
| `POST /api/alerts/test` | Session | Send a test email (restricted to locked owner or saved recipients) |

---

## Production Deployment

Production runs on an OCI Always-Free VM behind Nginx (Let's Encrypt SSL) forwarding to `http://127.0.0.1:3000`, managed by PM2 as process **`ociadmin`**.

Pushing to `main` triggers [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):
1. Checks out clean `package-lock.json` and runs `git pull origin main`
2. Runs `npm ci --omit=dev` (keeps lockfile reproducible and clean)
3. Restarts PM2 via `pm2 restart ociadmin --update-env && pm2 save`

### Verify Alerts After Deploying
```bash
pm2 logs ociadmin --out --lines 10 --nostream
```
You should see `[Alerts] Enabled via SMTP (...)`. You can also send a test email from the browser console while signed in:
```js
fetch('/api/alerts/test', { method: 'POST' }).then(r => r.json()).then(console.log)
```
Or use the **Test** buttons directly inside `/alpha`.

---

## Security Design

- **Loopback-only binding:** Express listens strictly on `127.0.0.1:3000` behind Nginx.
- **Hardened HTTP & cookies:** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `httpOnly` + `sameSite: lax` + `secure: auto` session cookies, and session regeneration on login.
- **Rate limiting:** Login endpoint capped at 5 attempts per 15 minutes; alert emails capped per recipient per hour.
- **Zero hardcoded secrets:** Missing secrets fail safely (disable endpoints/alerts or generate ephemeral runtime bytes via `crypto.randomBytes(32)`).
- **Safe process execution:** Docker and Git calls use `execFile` (no shell interpolation), socket reads enforce timeouts and byte limits, and all UI/email fields are HTML-escaped.
- **No open relay:** `POST /api/alerts/test` only delivers to `ALERT_TO` owner addresses or saved `/alpha` recipients.
- **Private runtime data:** `.env` and `data/` (`alert-recipients.json`) are gitignored and stored with `0600` permissions.

---

## Troubleshooting

- **Docker card shows `Permission Denied`:** Add the service user to the `docker` group (`sudo usermod -aG docker ubuntu`) and restart `ociadmin` via PM2.
- **Container stats show `Resource stats unavailable` on a remote VM:** Ensure `python3` is installed and re-run the latest `install-agent.sh` on that guest VM.
- **SMTP `535 Authentication credentials invalid`:** Confirm `SMTP_USER` / `SMTP_PASS` come from **OCI Identity → My Profile → SMTP Credentials** (not Auth Tokens), match your Email Delivery region, and contain no stray spaces or quotes in `.env`.
