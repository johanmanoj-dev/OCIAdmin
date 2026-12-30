#!/usr/bin/env bash
# ==============================================================================
# OCI Telemetry Agent Installer
# Lightweight beacon for Linux VMs (Ubuntu, Debian, Oracle Linux, CentOS, NixOS)
# ==============================================================================

set -e

# Default parameters
HUB_URL="https://ociadmin.xeops.in"
NODE_TOKEN=""
NODE_NAME="$(hostname -s 2>/dev/null || echo 'remote-vm')"
NODE_ID="node-$(cat /etc/machine-id 2>/dev/null | cut -c1-8 || hostname -s 2>/dev/null || echo 'vm')"

# Parse flags
while [[ $# -gt 0 ]]; do
  case "$1" in
    --token)
      NODE_TOKEN="$2"
      shift 2
      ;;
    --name)
      NODE_NAME="$2"
      shift 2
      ;;
    --hub)
      HUB_URL="$2"
      shift 2
      ;;
    --id)
      NODE_ID="$2"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

if [ -z "$NODE_TOKEN" ]; then
  echo "Error: --token is required."
  echo "Usage: sudo bash install-agent.sh --token \"YOUR_TOKEN\" [--name \"OCI-AMD-VM\"]"
  exit 1
fi

if [ "$EUID" -ne 0 ]; then
  echo "Error: Please run as root (use sudo) to configure the systemd service."
  exit 1
fi

echo "==> Configuring OCI Telemetry Agent on $(hostname)..."
echo "    Node ID:   $NODE_ID"
echo "    Node Name: $NODE_NAME"
echo "    Hub URL:   $HUB_URL"

# Pick a writable install path (fallback to /var/lib when /usr/local is absent or read-only, e.g. NixOS)
AGENT_BIN="/usr/local/bin/oci-telemetry-agent"
if ! mkdir -p "$(dirname "$AGENT_BIN")" 2>/dev/null || [ ! -w "$(dirname "$AGENT_BIN")" ]; then
  AGENT_BIN="/var/lib/oci-telemetry-agent/oci-telemetry-agent"
  mkdir -p "$(dirname "$AGENT_BIN")"
fi
echo "    Install Bin: $AGENT_BIN"

cat << 'EOF' > "$AGENT_BIN"
#!/usr/bin/env bash
export PATH="${PATH:-/usr/bin:/bin}:/run/wrappers/bin:/run/current-system/sw/bin:/nix/var/nix/profiles/default/bin"
CONFIG_FILE="/etc/oci-telemetry-agent.conf"
if [ -f "$CONFIG_FILE" ]; then
  source "$CONFIG_FILE"
fi

REPORT_URL="${HUB_URL%/}/api/nodes/report"
IS_ACTIVE=false
SLEEP_INTERVAL=10
LAST_NET_RX=0
LAST_NET_TX=0
LAST_NET_TIME=0
LAST_CPU_TOTAL=0
LAST_CPU_IDLE=0
DEV_STACK_TICKS=0
CACHED_DEV_STACK="[]"
CONTAINERS_TICKS=0
CACHED_CONTAINERS=""
CONTAINER_STATS_TICKS=0
CACHED_CONTAINER_STATS="{}"

probe_docker_stats() {
  local sock="/var/run/docker.sock"
  if [ -n "${DOCKER_HOST:-}" ] && [[ "$DOCKER_HOST" == unix://* ]]; then
    sock="${DOCKER_HOST#unix://}"
  fi
  if [ ! -S "$sock" ] || [ ! -r "$sock" ] || [ ! -w "$sock" ]; then
    printf '{}'
    return
  fi
  if [ -z "$CACHED_CONTAINERS" ]; then
    printf '{}'
    return
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    printf '{}'
    return
  fi

  DOCKER_SOCK="$sock" CACHED_CONTAINERS_JSON="$CACHED_CONTAINERS" python3 - << 'PYEOF' 2>/dev/null || printf '{}'
import json, os, socket, time

sock_path = os.environ.get("DOCKER_SOCK", "/var/run/docker.sock")
try:
    meta = json.loads(os.environ.get("CACHED_CONTAINERS_JSON", "{}"))
    items = meta.get("items") or []
except Exception:
    print("{}")
    raise SystemExit(0)

running_ids = [c.get("id") for c in items if c.get("state") == "running" and c.get("id")]
if not running_ids:
    print("{}")
    raise SystemExit(0)

def fetch_raw_stats(cid):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(1.5)
    try:
        s.connect(sock_path)
        req = f"GET /containers/{cid}/stats?stream=false&one-shot=true HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
        s.sendall(req.encode("ascii"))
        chunks = []
        total = 0
        while True:
            data = s.recv(16384)
            if not data:
                break
            total += len(data)
            if total > 524288:
                return None
            chunks.append(data)
        raw = b"".join(chunks)
        sep = raw.find(b"\r\n\r\n")
        if sep == -1:
            return None
        header = raw[:sep].decode("latin1", errors="ignore")
        first_line = header.split("\r\n", 1)[0]
        if " 200 " not in first_line:
            return None
        body = raw[sep + 4:]
        if "transfer-encoding: chunked" in header.lower():
            decoded = bytearray()
            idx = 0
            blen = len(body)
            while idx < blen:
                end = body.find(b"\r\n", idx)
                if end == -1:
                    break
                size_str = body[idx:end].split(b";", 1)[0].strip()
                try:
                    chunk_len = int(size_str, 16)
                except ValueError:
                    break
                if chunk_len == 0:
                    break
                idx = end + 2
                decoded.extend(body[idx:idx + chunk_len])
                idx += chunk_len + 2
            body = bytes(decoded)
        return json.loads(body.decode("utf-8", errors="ignore"))
    except Exception:
        return None
    finally:
        try:
            s.close()
        except Exception:
            pass

out = {}
now_ms = int(time.time() * 1000)
for cid in running_ids:
    d = fetch_raw_stats(cid)
    if not isinstance(d, dict):
        continue
    cpu = d.get("cpu_stats") or {}
    pre = d.get("precpu_stats") or {}
    mem = d.get("memory_stats") or {}
    mdet = mem.get("stats") or {}
    per_cpu = (cpu.get("cpu_usage") or {}).get("percpu_usage")
    online = int(cpu.get("online_cpus") or (len(per_cpu) if isinstance(per_cpu, list) and per_cpu else 1) or 1)
    mem_cache = mdet.get("inactive_file")
    if mem_cache is None:
        mem_cache = mdet.get("cache") or 0
    net_rx = 0
    net_tx = 0
    nets = d.get("networks")
    if isinstance(nets, dict):
        for iface in nets.values():
            if isinstance(iface, dict):
                net_rx += int(iface.get("rx_bytes") or 0)
                net_tx += int(iface.get("tx_bytes") or 0)
    blk_read = 0
    blk_write = 0
    io_recs = (d.get("blkio_stats") or {}).get("io_service_bytes_recursive")
    if isinstance(io_recs, list):
        for entry in io_recs:
            if not isinstance(entry, dict):
                continue
            op = str(entry.get("op") or "").lower()
            val = int(entry.get("value") or 0)
            if op == "read":
                blk_read += val
            elif op == "write":
                blk_write += val
    out[cid] = {
        "cpuTotal": int((cpu.get("cpu_usage") or {}).get("total_usage") or 0),
        "sysCpu": int(cpu.get("system_cpu_usage") or 0),
        "preCpuTotal": int((pre.get("cpu_usage") or {}).get("total_usage") or 0),
        "preSysCpu": int(pre.get("system_cpu_usage") or 0),
        "onlineCpus": online,
        "memUsage": int(mem.get("usage") or 0),
        "memCache": int(mem_cache or 0),
        "memLimit": int(mem.get("limit") or 0),
        "netRx": net_rx,
        "netTx": net_tx,
        "blkRead": blk_read,
        "blkWrite": blk_write,
        "pids": int((d.get("pids_stats") or {}).get("current") or 0),
        "ts": now_ms,
    }

print(json.dumps(out, separators=(",", ":")))
PYEOF
}

probe_docker_containers() {
  if ! command -v docker >/dev/null 2>&1; then
    printf '{"status":"not_installed","error":"","items":[]}'
    return
  fi

  local ps_out rc
  ps_out=$(docker ps -a --no-trunc --format '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}' 2>&1)
  rc=$?

  if [ $rc -ne 0 ]; then
    local lower_err
    lower_err=$(printf '%s' "$ps_out" | tr '[:upper:]' '[:lower:]')
    if printf '%s' "$lower_err" | grep -q 'permission denied'; then
      printf '{"status":"permission_denied","error":"Permission denied accessing /var/run/docker.sock","items":[]}'
    elif printf '%s' "$lower_err" | grep -qE 'cannot connect to the docker daemon|is the docker daemon running|error during connect'; then
      printf '{"status":"inactive","error":"Docker daemon is not running","items":[]}'
    else
      local first_line
      first_line=$(printf '%s' "$ps_out" | head -n 1 | tr -d '\r\n"' | cut -c1-180)
      printf '{"status":"error","error":"%s","items":[]}' "$first_line"
    fi
    return
  fi

  if [ -z "$ps_out" ]; then
    printf '{"status":"ok","error":"","items":[]}'
    return
  fi

  if command -v python3 >/dev/null 2>&1; then
    DOCKER_PS_OUT="$ps_out" python3 - << 'PYEOF' 2>/dev/null
import json, os, re, subprocess

ps_lines = [l for l in os.environ.get("DOCKER_PS_OUT", "").splitlines() if l.strip()]
ps_map = {}
ids = []
for line in ps_lines:
    parts = line.split("\t")
    cid = parts[0] if len(parts) > 0 else ""
    if not cid:
        continue
    ids.append(cid)
    ps_map[cid] = {
        "name": parts[1] if len(parts) > 1 else "",
        "image": parts[2] if len(parts) > 2 else "",
        "state": parts[3] if len(parts) > 3 else "",
        "statusText": parts[4] if len(parts) > 4 else "",
        "ports": parts[5] if len(parts) > 5 else "",
    }

def norm_ts(ts):
    if not ts or not isinstance(ts, str) or ts.startswith("0001-01-01"):
        return ""
    return ts

def tag_commit(img_ref):
    if not img_ref:
        return ""
    no_digest = img_ref.split("@")[0]
    tail = no_digest.rsplit("/", 1)[-1]
    if ":" not in tail:
        return ""
    tag = tail.split(":", 1)[1].strip()
    m = re.match(r"^(?:sha[-_]|git[-_])?([0-9a-f]{7,40})$", tag, re.I)
    return m.group(1) if m else ""

git_cache = {}
def read_compose_git(work_dir):
    if not work_dir:
        return None
    if work_dir in git_cache:
        return git_cache[work_dir]
    res = None
    if os.path.isdir(work_dir):
        try:
            out = subprocess.check_output(
                ["git", "-C", work_dir, "log", "-1", "--format=%H%n%h%n%s%n%D"],
                stderr=subprocess.DEVNULL, timeout=1.5, text=True
            ).strip().splitlines()
            if out and out[0].strip():
                dec = out[3] if len(out) > 3 else ""
                m = re.search(r"HEAD\s*->\s*([^,]+)", dec)
                branch = m.group(1).strip() if m else (dec.split(",")[0].strip().removeprefix("origin/") if dec else "")
                res = {
                    "commitFull": out[0].strip(),
                    "commit": (out[1] if len(out) > 1 else out[0][:7]).strip(),
                    "commitMessage": (out[2] if len(out) > 2 else "").strip(),
                    "commitBranch": branch,
                }
        except Exception:
            res = None
    git_cache[work_dir] = res
    return res

try:
    insp = json.loads(subprocess.check_output(["docker", "inspect", *ids], stderr=subprocess.DEVNULL, timeout=3, text=True))
except Exception as e:
    print(json.dumps({"status": "error", "error": str(e)[:180], "items": []}))
    raise SystemExit(0)

img_ids = list({r.get("Image") for r in insp if r.get("Image")})
img_map = {}
if img_ids:
    try:
        imgs = json.loads(subprocess.check_output(["docker", "image", "inspect", *img_ids], stderr=subprocess.DEVNULL, timeout=3, text=True))
        for im in imgs:
            if im.get("Id"):
                img_map[im["Id"]] = im
    except Exception:
        pass

items = []
for rec in insp:
    full_id = rec.get("Id", "")
    ps_row = ps_map.get(full_id, {})
    im = img_map.get(rec.get("Image", ""), {})
    labels = {}
    labels.update((im.get("Config") or {}).get("Labels") or {})
    labels.update((rec.get("Config") or {}).get("Labels") or {})

    image_name = (rec.get("Config") or {}).get("Image") or ps_row.get("image") or ""
    state_obj = rec.get("State") or {}
    health_obj = state_obj.get("Health") or {}
    h_logs = health_obj.get("Log") or []
    latest_log = h_logs[-1] if h_logs else None
    h_output = ""
    if latest_log:
        out_txt = (latest_log.get("Output") or "").strip()[:400]
        h_output = f"[Exit {latest_log.get('ExitCode', '')}] {out_txt}".strip()

    commit_full = (
        labels.get("org.opencontainers.image.revision")
        or labels.get("org.label-schema.vcs-ref")
        or labels.get("com.git.commit")
        or labels.get("git.commit")
        or labels.get("vcs-ref")
        or ""
    ).strip()
    label_msg = (
        labels.get("com.git.commit_message")
        or labels.get("git.commit.message")
        or labels.get("org.opencontainers.image.description")
        or ""
    ).strip()
    label_branch = (
        labels.get("org.opencontainers.image.ref.name")
        or labels.get("com.git.branch")
        or labels.get("git.branch")
        or ""
    ).strip()
    repo_url = (
        labels.get("org.opencontainers.image.source")
        or labels.get("org.label-schema.vcs-url")
        or ""
    ).strip()

    if commit_full:
        commit_short, commit_src = commit_full[:7], "oci-label"
    else:
        t_commit = tag_commit(image_name)
        if t_commit:
            commit_full, commit_short, commit_src = t_commit, t_commit[:7], "image-tag"
        else:
            git_info = read_compose_git(labels.get("com.docker.compose.project.working_dir", ""))
            if git_info:
                commit_full = git_info["commitFull"]
                commit_short = git_info["commit"]
                label_msg = git_info["commitMessage"] or label_msg
                label_branch = git_info["commitBranch"] or label_branch
                commit_src = "compose-git"
            else:
                commit_full, commit_short, commit_src = "", "", "none"

    items.append({
        "id": full_id[:12],
        "name": (rec.get("Name") or ps_row.get("name") or full_id[:12]).lstrip("/"),
        "image": image_name,
        "state": state_obj.get("Status") or ps_row.get("state") or "unknown",
        "statusText": ps_row.get("statusText") or state_obj.get("Status") or "unknown",
        "health": health_obj.get("Status") or "none",
        "healthFailingStreak": int(health_obj.get("FailingStreak") or 0),
        "healthLog": h_output,
        "restartCount": int(rec.get("RestartCount") or 0),
        "ports": ps_row.get("ports") or "",
        "createdAt": norm_ts(rec.get("Created")),
        "startedAt": norm_ts(state_obj.get("StartedAt")),
        "rebuiltAt": norm_ts(im.get("Created") or labels.get("org.opencontainers.image.created") or rec.get("Created")),
        "composeProject": (labels.get("com.docker.compose.project") or "").strip(),
        "composeService": (labels.get("com.docker.compose.service") or "").strip(),
        "commit": commit_short,
        "commitFull": commit_full,
        "commitMessage": label_msg,
        "commitBranch": label_branch,
        "commitSource": commit_src,
        "repoUrl": repo_url,
    })

items.sort(key=lambda x: (0 if x["state"] == "running" else 1, x["name"]))
print(json.dumps({"status": "ok", "error": "", "items": items}, separators=(",", ":")))
PYEOF
    return
  fi

  # Fallback without python3 using Docker's native Go template JSON formatter
  local items="" first=1 cid cname cimg cstate cstatus cports row img_id rebuilt_at commit_full commit_short commit_src
  while IFS=$'\t' read -r cid cname cimg cstate cstatus cports; do
    [ -z "$cid" ] && continue
    row=$(docker inspect --format '{"id":{{json (printf "%.12s" .Id)}},"name":{{json .Name}},"image":{{json .Config.Image}},"state":{{json .State.Status}},"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}"none"{{end}},"healthFailingStreak":{{if .State.Health}}{{.State.Health.FailingStreak}}{{else}}0{{end}},"restartCount":{{.RestartCount}},"createdAt":{{json .Created}},"startedAt":{{json .State.StartedAt}},"commitFull":{{if .Config.Labels}}{{json (index .Config.Labels "org.opencontainers.image.revision")}}{{else}}""{{end}},"commitMessage":{{if .Config.Labels}}{{json (index .Config.Labels "com.git.commit_message")}}{{else}}""{{end}},"commitBranch":{{if .Config.Labels}}{{json (index .Config.Labels "org.opencontainers.image.ref.name")}}{{else}}""{{end}},"repoUrl":{{if .Config.Labels}}{{json (index .Config.Labels "org.opencontainers.image.source")}}{{else}}""{{end}},"composeProject":{{if .Config.Labels}}{{json (index .Config.Labels "com.docker.compose.project")}}{{else}}""{{end}},"composeService":{{if .Config.Labels}}{{json (index .Config.Labels "com.docker.compose.service")}}{{else}}""{{end}}}' "$cid" 2>/dev/null)
    [ -z "$row" ] && continue
    img_id=$(docker inspect --format '{{.Image}}' "$cid" 2>/dev/null)
    rebuilt_at=""
    if [ -n "$img_id" ]; then
      rebuilt_at=$(docker image inspect --format '{{.Created}}' "$img_id" 2>/dev/null || echo "")
    fi
    commit_full=$(docker inspect --format '{{if .Config.Labels}}{{index .Config.Labels "org.opencontainers.image.revision"}}{{end}}' "$cid" 2>/dev/null)
    commit_short=$(printf '%s' "$commit_full" | cut -c1-7)
    commit_src="none"
    [ -n "$commit_short" ] && commit_src="oci-label"
    row="${row%\}},\"statusText\":$(printf '%s' "$cstatus" | awk '{gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); printf "\"%s\"", $0}'),\"ports\":$(printf '%s' "$cports" | awk '{gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); printf "\"%s\"", $0}'),\"rebuiltAt\":\"$rebuilt_at\",\"healthLog\":\"\",\"commit\":\"$commit_short\",\"commitSource\":\"$commit_src\"}"
    if [ $first -eq 1 ]; then first=0; else items="${items},"; fi
    items="${items}${row}"
  done <<< "$ps_out"

  printf '{"status":"ok","error":"","items":[%s]}' "$items"
}

probe_dev_stack() {
  local items=()

  check_svc() {
    local key="$1" name="$2" type="$3" svc="$4" bin="$5" ver_cmd="$6"
    local status="not_installed" ver=""
    if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "${svc}.service" --no-legend 2>/dev/null | grep -q "${svc}"; then
      local act
      act=$(systemctl is-active "$svc" 2>/dev/null || echo "inactive")
      if [ "$act" = "active" ]; then status="active"; elif [ "$act" = "failed" ]; then status="failed"; else status="inactive"; fi
    elif command -v "$bin" >/dev/null 2>&1; then
      status="inactive"
    fi
    if [ "$status" != "not_installed" ] && [ -n "$ver_cmd" ]; then
      ver=$(eval "$ver_cmd" 2>/dev/null | head -n 1 | tr -d '\r\n"')
    fi
    printf '{"key":"%s","name":"%s","type":"%s","status":"%s","version":"%s"}' "$key" "$name" "$type" "$status" "$ver"
  }

  check_cli() {
    local key="$1" name="$2" type="$3" bin="$4" ver_cmd="$5"
    local status="not_installed" ver=""
    if command -v "$bin" >/dev/null 2>&1; then
      status="active"
      if [ -n "$ver_cmd" ]; then
        ver=$(eval "$ver_cmd" 2>/dev/null | head -n 1 | tr -d '\r\n"')
      fi
    fi
    printf '{"key":"%s","name":"%s","type":"%s","status":"%s","version":"%s"}' "$key" "$name" "$type" "$status" "$ver"
  }

  check_pm2() {
    local status="not_installed" ver=""
    if command -v pm2 >/dev/null 2>&1; then
      if pm2 ping 2>/dev/null | grep -q pong || pgrep -f "PM2" >/dev/null 2>&1; then
        status="active"
      else
        status="inactive"
      fi
      ver=$(pm2 -v 2>/dev/null | tail -n 1 | tr -d '\r\n ')
    fi
    printf '{"key":"pm2","name":"PM2","type":"Process Manager","status":"%s","version":"%s"}' "$status" "$ver"
  }

  check_ufw() {
    local status="not_installed" ver=""
    if command -v ufw >/dev/null 2>&1; then
      if ufw status 2>/dev/null | grep -q "Status: active"; then
        status="active"
      else
        status="inactive"
      fi
      ver=$(ufw --version 2>/dev/null | head -n 1 | awk '{print $2}' | tr -d '\r\n')
    fi
    printf '{"key":"ufw","name":"UFW Firewall","type":"Host Firewall","status":"%s","version":"%s"}' "$status" "$ver"
  }

  check_redis() {
    local status="not_installed" ver=""
    local svc="redis"
    if command -v systemctl >/dev/null 2>&1; then
      if systemctl list-unit-files redis-server.service --no-legend 2>/dev/null | grep -q redis-server; then
        svc="redis-server"
      fi
    fi
    if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "${svc}.service" --no-legend 2>/dev/null | grep -q "${svc}"; then
      local act
      act=$(systemctl is-active "$svc" 2>/dev/null || echo "inactive")
      if [ "$act" = "active" ]; then status="active"; elif [ "$act" = "failed" ]; then status="failed"; else status="inactive"; fi
    elif command -v redis-server >/dev/null 2>&1; then
      status="inactive"
    fi
    if [ "$status" != "not_installed" ]; then
      ver=$(redis-server -v 2>/dev/null | awk -F'v=' '{print $2}' | awk '{print $1}' | tr -d '\r\n')
    fi
    printf '{"key":"redis","name":"Redis","type":"In-Memory Cache","status":"%s","version":"%s"}' "$status" "$ver"
  }

  items+=("$(check_svc "nginx" "Nginx" "Web Server" "nginx" "nginx" "nginx -v 2>&1 | awk -F/ '{print \$2}' | awk '{print \$1}'")")
  items+=("$(check_svc "postgresql" "PostgreSQL" "Database Engine" "postgresql" "psql" "psql -V 2>/dev/null | awk '{print \$3}'")")
  items+=("$(check_redis)")
  items+=("$(check_svc "docker" "Docker" "Container Engine" "docker" "docker" "docker -v 2>/dev/null | awk '{print \$3}' | tr -d ','")")
  items+=("$(check_pm2)")
  items+=("$(check_svc "fail2ban" "Fail2ban" "Intrusion Shield" "fail2ban" "fail2ban-client" "fail2ban-client -v 2>/dev/null | awk '{print \$2}'")")
  items+=("$(check_ufw)")
  items+=("$(check_cli "node" "Node.js" "JavaScript Runtime" "node" "node -v 2>/dev/null | tr -d v")")
  items+=("$(check_cli "python3" "Python 3" "Language Runtime" "python3" "python3 --version 2>/dev/null | awk '{print \$2}'")")
  items+=("$(check_cli "git" "Git" "Version Control" "git" "git --version 2>/dev/null | awk '{print \$3}'")")

  local first=1
  printf '['
  for item in "${items[@]}"; do
    if [ $first -eq 1 ]; then first=0; else printf ','; fi
    printf '%s' "$item"
  done
  printf ']'
}

while true; do
  if [ "$IS_ACTIVE" = "true" ]; then
    # Active mode: collect CPU, RAM, Disk, Uptime and Network
    MEM_TOTAL_KB=$(grep MemTotal /proc/meminfo 2>/dev/null | awk '{print $2}')
    MEM_AVAIL_KB=$(grep MemAvailable /proc/meminfo 2>/dev/null | awk '{print $2}')

    if [ -n "$MEM_TOTAL_KB" ] && [ -n "$MEM_AVAIL_KB" ] && [ "$MEM_TOTAL_KB" -gt 0 ]; then
      MEM_USED_KB=$((MEM_TOTAL_KB - MEM_AVAIL_KB))
      MEM_USED_MB=$((MEM_USED_KB / 1024))
      MEM_TOTAL_MB=$((MEM_TOTAL_KB / 1024))
      MEM_PERCENT=$(awk "BEGIN {printf \"%.1f\", ($MEM_USED_KB / $MEM_TOTAL_KB) * 100}")
    else
      MEM_USED_MB=0
      MEM_TOTAL_MB=0
      MEM_PERCENT="0.0"
    fi

    # Real-time CPU utilization from /proc/stat delta (Task Manager / htop style, 0-100%)
    CPU_LOAD_1M=$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo "0.0")
    CORES=$(nproc 2>/dev/null || echo 1)
    read_proc_stat() {
      awk '/^cpu / { total=$2+$3+$4+$5+$6+$7+$8+$9; idle=$5+$6; print total, idle; exit }' /proc/stat 2>/dev/null
    }
    STAT_NOW=$(read_proc_stat)
    CURR_CPU_TOTAL=$(echo "$STAT_NOW" | awk '{print $1+0}')
    CURR_CPU_IDLE=$(echo "$STAT_NOW" | awk '{print $2+0}')

    if [ "$LAST_CPU_TOTAL" -eq 0 ] && [ "$CURR_CPU_TOTAL" -gt 0 ]; then
      # Take one quick 200ms baseline on the first active tick so initial reading is live
      LAST_CPU_TOTAL=$CURR_CPU_TOTAL
      LAST_CPU_IDLE=$CURR_CPU_IDLE
      sleep 0.2
      STAT_NOW=$(read_proc_stat)
      CURR_CPU_TOTAL=$(echo "$STAT_NOW" | awk '{print $1+0}')
      CURR_CPU_IDLE=$(echo "$STAT_NOW" | awk '{print $2+0}')
    fi

    if [ "$LAST_CPU_TOTAL" -gt 0 ] && [ "$CURR_CPU_TOTAL" -gt "$LAST_CPU_TOTAL" ]; then
      CPU_PERCENT=$(awk -v ct="$CURR_CPU_TOTAL" -v pt="$LAST_CPU_TOTAL" -v ci="$CURR_CPU_IDLE" -v pi="$LAST_CPU_IDLE" 'BEGIN {
        dt = ct - pt; di = ci - pi;
        if (dt <= 0) { printf "0.0"; exit }
        p = ((dt - di) / dt) * 100;
        if (p < 0) p = 0; if (p > 100) p = 100;
        printf "%.1f", p
      }')
    else
      CPU_PERCENT="0.0"
    fi
    LAST_CPU_TOTAL=$CURR_CPU_TOTAL
    LAST_CPU_IDLE=$CURR_CPU_IDLE

    DISK_INFO=$(df -B1 / 2>/dev/null | tail -n 1)
    DISK_TOTAL_B=$(echo "$DISK_INFO" | awk '{print $2}')
    DISK_USED_B=$(echo "$DISK_INFO" | awk '{print $3}')
    DISK_FREE_B=$(echo "$DISK_INFO" | awk '{print $4}')

    if [ -n "$DISK_TOTAL_B" ] && [ "$DISK_TOTAL_B" -gt 0 ]; then
      DISK_TOTAL_GB=$(awk "BEGIN {printf \"%.1f\", $DISK_TOTAL_B / (1024^3)}")
      DISK_USED_GB=$(awk "BEGIN {printf \"%.1f\", $DISK_USED_B / (1024^3)}")
      DISK_FREE_GB=$(awk "BEGIN {printf \"%.1f\", $DISK_FREE_B / (1024^3)}")
      DISK_USED_PERCENT=$(awk "BEGIN {printf \"%.1f\", ($DISK_USED_B / $DISK_TOTAL_B) * 100}")
      DISK_FREE_PERCENT=$(awk "BEGIN {printf \"%.1f\", ($DISK_FREE_B / $DISK_TOTAL_B) * 100}")
    else
      DISK_TOTAL_GB="0.0"
      DISK_USED_GB="0.0"
      DISK_FREE_GB="0.0"
      DISK_USED_PERCENT="0.0"
      DISK_FREE_PERCENT="0.0"
    fi

    UPTIME_SECS=$(cut -d. -f1 /proc/uptime 2>/dev/null || echo 0)
    UPTIME_HOURS=$(awk "BEGIN {printf \"%.1f\", $UPTIME_SECS / 3600}")

    # Network Throughput (/proc/net/dev)
    CURR_NET_TIME=$(date +%s)
    NET_TOTALS=$(grep -v 'lo:' /proc/net/dev 2>/dev/null | grep ':' | awk -F: '{print $2}' | awk '{rx+=$1; tx+=$9} END {print rx+0, tx+0}')
    CURR_NET_RX=$(echo "$NET_TOTALS" | awk '{print $1}')
    CURR_NET_TX=$(echo "$NET_TOTALS" | awk '{print $2}')

    if [ "$LAST_NET_TIME" -gt 0 ] && [ "$CURR_NET_TIME" -gt "$LAST_NET_TIME" ] && [ "$CURR_NET_RX" -ge "$LAST_NET_RX" ]; then
      NET_TIME_DELTA=$((CURR_NET_TIME - LAST_NET_TIME))
      RX_SEC=$(( (CURR_NET_RX - LAST_NET_RX) / NET_TIME_DELTA ))
      TX_SEC=$(( (CURR_NET_TX - LAST_NET_TX) / NET_TIME_DELTA ))
    else
      RX_SEC=0
      TX_SEC=0
    fi
    LAST_NET_RX=$CURR_NET_RX
    LAST_NET_TX=$CURR_NET_TX
    LAST_NET_TIME=$CURR_NET_TIME

    # Top 10 heavy processes by CPU and Memory (excluding measurement subshells and probes)
    PROCS_CPU=$(ps -eo pid,user,%cpu,%mem,comm --sort=-%cpu 2>/dev/null | awk 'NR>1 && $5 !~ /^(ps|head|awk|grep|sh|bash)$/ { if (c++ < 10) printf "%s{\"pid\":%d,\"user\":\"%s\",\"cpu\":%s,\"mem\":%s,\"name\":\"%s\"}", (c>1?",":""), $1, $2, $3, $4, $5 }')
    PROCS_MEM=$(ps -eo pid,user,%cpu,%mem,comm --sort=-%mem 2>/dev/null | awk 'NR>1 && $5 !~ /^(ps|head|awk|grep|sh|bash)$/ { if (c++ < 10) printf "%s{\"pid\":%d,\"user\":\"%s\",\"cpu\":%s,\"mem\":%s,\"name\":\"%s\"}", (c>1?",":""), $1, $2, $3, $4, $5 }')

    # Query dev stack every 10 ticks (30s) or on initial startup
    DEV_STACK_TICKS=$((DEV_STACK_TICKS + 1))
    if [ "$DEV_STACK_TICKS" -ge 10 ] || [ "$CACHED_DEV_STACK" = "[]" ]; then
      DEV_STACK_TICKS=0
      CACHED_DEV_STACK=$(probe_dev_stack 2>/dev/null || echo "[]")
    fi

    # Query Docker container metadata every 10 ticks (~30s) or on initial active tick
    CONTAINERS_TICKS=$((CONTAINERS_TICKS + 1))
    if [ "$CONTAINERS_TICKS" -ge 10 ] || [ -z "$CACHED_CONTAINERS" ]; then
      CONTAINERS_TICKS=0
      CACHED_CONTAINERS=$(probe_docker_containers 2>/dev/null || echo '{"status":"error","error":"Docker probe failed","items":[]}')
    fi

    # Query live container resource stats every 2 ticks (~6s) via Unix socket (zero CLI overhead)
    CONTAINER_STATS_TICKS=$((CONTAINER_STATS_TICKS + 1))
    if [ "$CONTAINER_STATS_TICKS" -ge 2 ] || [ "$CACHED_CONTAINER_STATS" = "{}" ]; then
      CONTAINER_STATS_TICKS=0
      CACHED_CONTAINER_STATS=$(probe_docker_stats 2>/dev/null || echo "{}")
    fi

    JSON_DATA=$(cat << JSON
{
  "nodeId": "$NODE_ID",
  "name": "$NODE_NAME",
  "standby": false,
  "memPercent": "$MEM_PERCENT",
  "memUsedMB": $MEM_USED_MB,
  "memTotalMB": $MEM_TOTAL_MB,
  "cpuPercent": "$CPU_PERCENT",
  "loadAvg1m": "$CPU_LOAD_1M",
  "cpuCores": $CORES,
  "diskTotalGB": "$DISK_TOTAL_GB",
  "diskUsedGB": "$DISK_USED_GB",
  "diskFreeGB": "$DISK_FREE_GB",
  "diskUsedPercent": "$DISK_USED_PERCENT",
  "diskFreePercent": "$DISK_FREE_PERCENT",
  "uptimeHours": "$UPTIME_HOURS",
  "rxSec": $RX_SEC,
  "txSec": $TX_SEC,
  "rxTotal": $CURR_NET_RX,
  "txTotal": $CURR_NET_TX,
  "processes": {
    "byCpu": [ $PROCS_CPU ],
    "byMem": [ $PROCS_MEM ]
  },
  "devStack": $CACHED_DEV_STACK,
  "containers": $CACHED_CONTAINERS,
  "containerStats": $CACHED_CONTAINER_STATS
}
JSON
)
  else
    # Standby mode: Zero metric calculations run on this machine!
    JSON_DATA="{\"nodeId\":\"$NODE_ID\",\"name\":\"$NODE_NAME\",\"standby\":true}"
  fi

  # Transmit payload and receive Hub active status
  RESPONSE=$(curl -s -m 4 -X POST "$REPORT_URL" \
    -H "Content-Type: application/json" \
    -H "x-node-token: $NODE_TOKEN" \
    -d "$JSON_DATA" 2>/dev/null || echo "{}")

  # If Hub reports active dashboard viewer, switch to active streaming (3s)
  if echo "$RESPONSE" | grep -q '"active":true'; then
    IS_ACTIVE=true
    SLEEP_INTERVAL=3
  else
    IS_ACTIVE=false
    SLEEP_INTERVAL=15
  fi

  sleep $SLEEP_INTERVAL
done
EOF

chmod +x "$AGENT_BIN"

# Write configuration file
CONF_FILE="/etc/oci-telemetry-agent.conf"
cat << EOF > "$CONF_FILE"
HUB_URL="$HUB_URL"
NODE_TOKEN="$NODE_TOKEN"
NODE_ID="$NODE_ID"
NODE_NAME="$NODE_NAME"
EOF
chmod 600 "$CONF_FILE"

# Create systemd service for persistent startup
DEFAULT_EXTRA_PATHS="/run/wrappers/bin:/run/current-system/sw/bin:/nix/var/nix/profiles/default/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
SERVICE_PATH="${PATH:-/usr/bin:/bin}"
for p in ${DEFAULT_EXTRA_PATHS//:/ }; do
  case ":$SERVICE_PATH:" in
    *":$p:"*) ;;
    *) SERVICE_PATH="${SERVICE_PATH}:${p}" ;;
  esac
done
SERVICE_PATH="$(printf '%s' "$SERVICE_PATH" | tr -d '\r\n"')"
export PATH="$SERVICE_PATH"

BASH_BIN="$(command -v bash 2>/dev/null || echo '/bin/bash')"

SERVICE_DIR="/etc/systemd/system"
if ! mkdir -p "$SERVICE_DIR" 2>/dev/null || [ ! -w "$SERVICE_DIR" ]; then
  SERVICE_DIR="/run/systemd/system"
  mkdir -p "$SERVICE_DIR"
fi
SERVICE_FILE="${SERVICE_DIR}/oci-agent.service"

cat << EOF > "$SERVICE_FILE"
[Unit]
Description=OCI Telemetry Reporting Agent
After=network.target

[Service]
Type=simple
Environment="PATH=$SERVICE_PATH"
ExecStart=$BASH_BIN $AGENT_BIN
Restart=always
RestartSec=5s
StandardOutput=null
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

# Reload and restart service (cleanly restarts existing process if already running)
systemctl daemon-reload
if [ "$SERVICE_DIR" = "/etc/systemd/system" ]; then
  if ! systemctl enable oci-agent.service 2>/dev/null; then
    echo "    Note: 'systemctl enable' could not write symlink (e.g. read-only NixOS .wants); starting service now."
  fi
fi
systemctl restart oci-agent.service

echo ""
echo "========================================================="
echo " ✓ OCI Telemetry Agent installed and running persistently!"
echo "   Status: Active (Systemd: oci-agent.service)"
echo "   Mode:   Adaptive On-Demand (Standby 15s / Live 3s)"
echo "   View live stats on: $HUB_URL"
echo "========================================================="
