const fs = require('fs');
const http = require('http');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const METADATA_CACHE_TTL_MS = 30000;
const STATS_CACHE_TTL_MS = 5000;
const DOCKER_CMD_TIMEOUT_MS = 2500;
const DOCKER_STATS_TIMEOUT_MS = 2000;
const DOCKER_STATS_MAX_BYTES = 512 * 1024;
const GIT_CMD_TIMEOUT_MS = 1000;

let cachedMetadata = null;
let lastMetadataCheck = 0;
let cachedResult = null;
let lastStatsCheck = 0;
let statsInFlight = null;

// Previous raw stat samples per container ID for delta CPU % and RX/TX rate math
const localStatSamples = new Map();

function getDockerSocketPath() {
    const dockerHost = (process.env.DOCKER_HOST || '').trim();
    if (dockerHost.startsWith('unix://')) {
        return dockerHost.slice('unix://'.length);
    }
    if (process.platform === 'win32') {
        return '\\\\.\\pipe\\docker_engine';
    }
    return '/var/run/docker.sock';
}

function emptyDockerResult(status = 'unavailable', error = '') {
    return { status, error, items: [] };
}

/**
 * Extracts compact numeric counters from a Docker Engine API stats JSON object.
 */
function extractRawDockerStats(raw, nowTs = Date.now()) {
    if (!raw || typeof raw !== 'object') return null;

    const cpuStats = raw.cpu_stats || {};
    const preCpuStats = raw.precpu_stats || {};
    const memStats = raw.memory_stats || {};
    const memDetail = memStats.stats || {};

    const perCpuLen = Array.isArray(cpuStats.cpu_usage?.percpu_usage)
        ? cpuStats.cpu_usage.percpu_usage.length
        : 0;
    const onlineCpus = Math.max(1, Number(cpuStats.online_cpus) || perCpuLen || 1);

    // Match `docker stats`: subtract inactive_file (cgroup v2) or cache (cgroup v1)
    const memCache = Number(
        memDetail.inactive_file != null ? memDetail.inactive_file : (memDetail.cache || 0)
    ) || 0;

    let netRx = 0;
    let netTx = 0;
    if (raw.networks && typeof raw.networks === 'object') {
        for (const iface of Object.values(raw.networks)) {
            if (!iface || typeof iface !== 'object') continue;
            netRx += Number(iface.rx_bytes) || 0;
            netTx += Number(iface.tx_bytes) || 0;
        }
    }

    let blkRead = 0;
    let blkWrite = 0;
    const ioRecs = raw.blkio_stats?.io_service_bytes_recursive;
    if (Array.isArray(ioRecs)) {
        for (const entry of ioRecs) {
            const op = String(entry?.op || '').toLowerCase();
            const val = Number(entry?.value) || 0;
            if (op === 'read') blkRead += val;
            else if (op === 'write') blkWrite += val;
        }
    }

    return {
        cpuTotal: Number(cpuStats.cpu_usage?.total_usage) || 0,
        sysCpu: Number(cpuStats.system_cpu_usage) || 0,
        preCpuTotal: Number(preCpuStats.cpu_usage?.total_usage) || 0,
        preSysCpu: Number(preCpuStats.system_cpu_usage) || 0,
        onlineCpus,
        memUsage: Number(memStats.usage) || 0,
        memCache,
        memLimit: Number(memStats.limit) || 0,
        netRx,
        netTx,
        blkRead,
        blkWrite,
        pids: Math.max(0, Math.floor(Number(raw.pids_stats?.current) || 0)),
        ts: Number(nowTs) || Date.now()
    };
}

/**
 * Computes display-ready container metrics from raw counters and previous sample map.
 * Always updates the sample map with the current raw counters.
 */
function computeContainerMetrics(rawCounters, sampleKey, sampleMap) {
    if (!rawCounters || typeof rawCounters !== 'object') return null;

    const currTs = Number(rawCounters.ts) || Date.now();
    const cpuTotal = Math.max(0, Number(rawCounters.cpuTotal) || 0);
    const sysCpu = Math.max(0, Number(rawCounters.sysCpu) || 0);
    const preCpuTotal = Math.max(0, Number(rawCounters.preCpuTotal) || 0);
    const preSysCpu = Math.max(0, Number(rawCounters.preSysCpu) || 0);
    const onlineCpus = Math.max(1, Number(rawCounters.onlineCpus) || 1);
    const memUsage = Math.max(0, Number(rawCounters.memUsage) || 0);
    const memCache = Math.max(0, Number(rawCounters.memCache) || 0);
    const memLimitBytes = Math.max(0, Number(rawCounters.memLimit) || 0);
    const netRxBytes = Math.max(0, Number(rawCounters.netRx) || 0);
    const netTxBytes = Math.max(0, Number(rawCounters.netTx) || 0);
    const blockReadBytes = Math.max(0, Number(rawCounters.blkRead) || 0);
    const blockWriteBytes = Math.max(0, Number(rawCounters.blkWrite) || 0);
    const pids = Math.max(0, Math.floor(Number(rawCounters.pids) || 0));

    const prev = sampleMap && sampleKey ? sampleMap.get(sampleKey) : null;

    // Task Manager scale (0-100% of total VM CPU across all cores).
    // Docker's system_cpu_usage is already aggregated across all online cores.
    let cpuPercent = 0;
    if (prev && sysCpu > prev.sysCpu && cpuTotal >= prev.cpuTotal) {
        const cpuDelta = cpuTotal - prev.cpuTotal;
        const sysDelta = sysCpu - prev.sysCpu;
        cpuPercent = sysDelta > 0 ? (cpuDelta / sysDelta) * 100 : 0;
    } else if (preSysCpu > 0 && sysCpu > preSysCpu && cpuTotal >= preCpuTotal) {
        const cpuDelta = cpuTotal - preCpuTotal;
        const sysDelta = sysCpu - preSysCpu;
        cpuPercent = sysDelta > 0 ? (cpuDelta / sysDelta) * 100 : 0;
    }
    if (!Number.isFinite(cpuPercent) || cpuPercent < 0) cpuPercent = 0;
    if (cpuPercent > 100) cpuPercent = 100;

    let netRxSec = 0;
    let netTxSec = 0;
    if (prev && currTs > prev.ts) {
        const deltaSec = (currTs - prev.ts) / 1000;
        if (deltaSec >= 0.5) {
            if (netRxBytes >= prev.netRxBytes) {
                netRxSec = Math.round((netRxBytes - prev.netRxBytes) / deltaSec);
            }
            if (netTxBytes >= prev.netTxBytes) {
                netTxSec = Math.round((netTxBytes - prev.netTxBytes) / deltaSec);
            }
        }
    }

    const memUsedBytes = Math.max(0, memUsage - memCache);
    const memPercent = memLimitBytes > 0
        ? Math.min(100, (memUsedBytes / memLimitBytes) * 100)
        : 0;

    if (sampleMap && sampleKey) {
        sampleMap.set(sampleKey, {
            cpuTotal,
            sysCpu,
            netRxBytes,
            netTxBytes,
            ts: currTs
        });
    }

    return {
        cpuPercent: Math.round(cpuPercent * 10) / 10,
        memUsedBytes: Math.round(memUsedBytes),
        memLimitBytes: Math.round(memLimitBytes),
        memPercent: Math.round(memPercent * 10) / 10,
        netRxBytes: Math.round(netRxBytes),
        netTxBytes: Math.round(netTxBytes),
        netRxSec,
        netTxSec,
        blockReadBytes: Math.round(blockReadBytes),
        blockWriteBytes: Math.round(blockWriteBytes),
        pids
    };
}

/**
 * Removes cached delta samples for containers no longer present.
 */
function pruneContainerSamples(sampleMap, activeKeys) {
    if (!sampleMap) return;
    for (const key of sampleMap.keys()) {
        if (!activeKeys.has(key)) {
            sampleMap.delete(key);
        }
    }
}

/**
 * Issues a single read-only GET request to the Docker Engine Unix socket (or Windows named pipe).
 */
function fetchSingleContainerStatsFromSocket(containerId, socketPath) {
    return new Promise((resolve) => {
        if (!containerId || !socketPath) return resolve(null);

        let settled = false;
        const finish = (val) => {
            if (!settled) {
                settled = true;
                resolve(val);
            }
        };

        const req = http.request({
            socketPath,
            path: `/containers/${encodeURIComponent(containerId)}/stats?stream=false&one-shot=true`,
            method: 'GET',
            timeout: DOCKER_STATS_TIMEOUT_MS
        }, (res) => {
            if (res.statusCode !== 200) {
                res.resume();
                return finish(null);
            }

            let size = 0;
            const chunks = [];
            res.on('data', (chunk) => {
                size += chunk.length;
                if (size > DOCKER_STATS_MAX_BYTES) {
                    req.destroy();
                    return finish(null);
                }
                chunks.push(chunk);
            });
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                    finish(extractRawDockerStats(parsed, Date.now()));
                } catch {
                    finish(null);
                }
            });
            res.on('error', () => finish(null));
        });

        req.on('timeout', () => {
            req.destroy();
            finish(null);
        });
        req.on('error', () => finish(null));
        req.end();
    });
}

async function fetchLocalContainerStatsMap(items) {
    const runningItems = items.filter(c => c.state === 'running' && c.id);
    const activeIds = new Set(runningItems.map(c => c.id));
    pruneContainerSamples(localStatSamples, activeIds);

    const statsMap = new Map();
    if (runningItems.length === 0) return statsMap;

    const socketPath = getDockerSocketPath();
    if (!socketPath) return statsMap;
    if (process.platform !== 'win32' && !fs.existsSync(socketPath)) return statsMap;

    const results = await Promise.all(
        runningItems.map(async (c) => {
            const raw = await fetchSingleContainerStatsFromSocket(c.id, socketPath);
            if (!raw) return [c.id, null];
            return [c.id, computeContainerMetrics(raw, c.id, localStatSamples)];
        })
    );

    for (const [id, metrics] of results) {
        statsMap.set(id, metrics);
    }
    return statsMap;
}

/**
 * Maps Docker CLI failures into structured status codes for the dashboard UI.
 */
function classifyDockerError(err) {
    const raw = `${err?.stderr || ''} ${err?.message || ''}`.trim();
    const lower = raw.toLowerCase();

    if (err?.code === 'ENOENT' || lower.includes('not found') || lower.includes('not recognized')) {
        return emptyDockerResult('not_installed');
    }
    if (lower.includes('permission denied') || err?.code === 'EACCES') {
        return emptyDockerResult('permission_denied', 'Permission denied accessing /var/run/docker.sock');
    }
    if (
        lower.includes('cannot connect to the docker daemon') ||
        lower.includes('is the docker daemon running') ||
        lower.includes('error during connect') ||
        lower.includes('docker_engine')
    ) {
        return emptyDockerResult('inactive', 'Docker daemon is not running');
    }

    const firstLine = raw.split(/\r?\n/)[0] || 'Unable to query Docker';
    return emptyDockerResult('error', firstLine.slice(0, 180));
}

function normalizeDockerTimestamp(ts) {
    if (!ts || typeof ts !== 'string') return '';
    if (ts.startsWith('0001-01-01')) return '';
    return ts;
}

function extractCommitFromTag(imageRef) {
    if (!imageRef || typeof imageRef !== 'string') return '';
    const withoutDigest = imageRef.split('@')[0];
    const lastSlash = withoutDigest.lastIndexOf('/');
    const tail = lastSlash >= 0 ? withoutDigest.slice(lastSlash + 1) : withoutDigest;
    const colonIdx = tail.indexOf(':');
    if (colonIdx === -1) return '';

    const tag = tail.slice(colonIdx + 1).trim();
    const shaMatch = tag.match(/^(?:sha[-_]|git[-_])?([0-9a-f]{7,40})$/i);
    return shaMatch ? shaMatch[1] : '';
}

function parseBranchFromRefDecorations(decorations) {
    if (!decorations || typeof decorations !== 'string') return '';
    const headMatch = decorations.match(/HEAD\s*->\s*([^,]+)/);
    if (headMatch) return headMatch[1].trim();
    const first = decorations.split(',')[0].trim();
    return first.replace(/^origin\//, '');
}

async function readComposeGitCommit(workingDir, gitCache) {
    if (!workingDir || typeof workingDir !== 'string') return null;
    if (gitCache.has(workingDir)) return gitCache.get(workingDir);

    let result = null;
    try {
        if (fs.existsSync(workingDir)) {
            const { stdout } = await execFileAsync(
                'git',
                ['-C', workingDir, 'log', '-1', '--format=%H%n%h%n%s%n%D'],
                { timeout: GIT_CMD_TIMEOUT_MS, encoding: 'utf8' }
            );
            const lines = stdout.trim().split(/\r?\n/);
            if (lines[0]) {
                result = {
                    commitFull: lines[0].trim(),
                    commit: (lines[1] || lines[0].slice(0, 7)).trim(),
                    commitMessage: (lines[2] || '').trim(),
                    commitBranch: parseBranchFromRefDecorations(lines[3] || '')
                };
            }
        }
    } catch {
        result = null;
    }

    gitCache.set(workingDir, result);
    return result;
}

/**
 * Resolves commit metadata prioritizing OCI/CI image labels, then commit-like
 * image tags, then local Docker Compose working_dir git history.
 */
async function resolveCommitMetadata(labels, imageName, gitCache) {
    const commitFull = (
        labels['org.opencontainers.image.revision'] ||
        labels['org.label-schema.vcs-ref'] ||
        labels['com.git.commit'] ||
        labels['git.commit'] ||
        labels['vcs-ref'] ||
        ''
    ).trim();

    const labelMessage = (
        labels['com.git.commit_message'] ||
        labels['git.commit.message'] ||
        labels['org.opencontainers.image.description'] ||
        ''
    ).trim();

    const labelBranch = (
        labels['org.opencontainers.image.ref.name'] ||
        labels['com.git.branch'] ||
        labels['git.branch'] ||
        ''
    ).trim();

    const repoUrl = (
        labels['org.opencontainers.image.source'] ||
        labels['org.label-schema.vcs-url'] ||
        ''
    ).trim();

    if (commitFull) {
        return {
            commit: commitFull.slice(0, 7),
            commitFull,
            commitMessage: labelMessage,
            commitBranch: labelBranch,
            commitSource: 'oci-label',
            repoUrl
        };
    }

    const tagCommit = extractCommitFromTag(imageName);
    if (tagCommit) {
        return {
            commit: tagCommit.slice(0, 7),
            commitFull: tagCommit,
            commitMessage: labelMessage,
            commitBranch: labelBranch,
            commitSource: 'image-tag',
            repoUrl
        };
    }

    const workingDir = labels['com.docker.compose.project.working_dir'];
    const gitInfo = await readComposeGitCommit(workingDir, gitCache);
    if (gitInfo) {
        return {
            commit: gitInfo.commit,
            commitFull: gitInfo.commitFull,
            commitMessage: gitInfo.commitMessage || labelMessage,
            commitBranch: gitInfo.commitBranch || labelBranch,
            commitSource: 'compose-git',
            repoUrl
        };
    }

    return {
        commit: '',
        commitFull: '',
        commitMessage: labelMessage,
        commitBranch: labelBranch,
        commitSource: 'none',
        repoUrl
    };
}

function parseDockerPsLines(stdout) {
    const map = new Map();
    if (!stdout || !stdout.trim()) return map;

    for (const line of stdout.trim().split(/\r?\n/)) {
        const [id = '', name = '', image = '', state = '', statusText = '', ports = ''] = line.split('\t');
        if (!id) continue;
        map.set(id, { id, name, image, state, statusText, ports });
    }
    return map;
}

async function formatContainerRecord(inspectRec, psRow, imageMap, gitCache) {
    const fullId = inspectRec.Id || psRow?.id || '';
    const shortId = fullId.slice(0, 12);
    const imageInspect = imageMap.get(inspectRec.Image) || null;
    const labels = {
        ...(imageInspect?.Config?.Labels || {}),
        ...(inspectRec.Config?.Labels || {})
    };

    const imageName = inspectRec.Config?.Image || psRow?.image || '';
    const healthObj = inspectRec.State?.Health || null;
    const healthLogs = Array.isArray(healthObj?.Log) ? healthObj.Log : [];
    const latestLog = healthLogs.length > 0 ? healthLogs[healthLogs.length - 1] : null;
    const healthOutput = latestLog
        ? `[Exit ${latestLog.ExitCode}] ${(latestLog.Output || '').trim().slice(0, 400)}`.trim()
        : '';

    const commitMeta = await resolveCommitMetadata(labels, imageName, gitCache);
    const rebuiltAt = normalizeDockerTimestamp(
        imageInspect?.Created ||
        labels['org.opencontainers.image.created'] ||
        inspectRec.Created
    );

    return {
        id: shortId,
        name: (inspectRec.Name || psRow?.name || shortId).replace(/^\/+/, ''),
        image: imageName,
        state: inspectRec.State?.Status || psRow?.state || 'unknown',
        statusText: psRow?.statusText || inspectRec.State?.Status || 'unknown',
        health: healthObj?.Status || 'none',
        healthFailingStreak: Number(healthObj?.FailingStreak) || 0,
        healthLog: healthOutput,
        restartCount: Number(inspectRec.RestartCount) || 0,
        ports: psRow?.ports || '',
        createdAt: normalizeDockerTimestamp(inspectRec.Created),
        startedAt: normalizeDockerTimestamp(inspectRec.State?.StartedAt),
        rebuiltAt,
        composeProject: (labels['com.docker.compose.project'] || '').trim(),
        composeService: (labels['com.docker.compose.service'] || '').trim(),
        ...commitMeta
    };
}

async function refreshContainerMetadata(now) {
    let psMap;
    try {
        const { stdout } = await execFileAsync(
            'docker',
            ['ps', '-a', '--no-trunc', '--format', '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}'],
            { timeout: DOCKER_CMD_TIMEOUT_MS, encoding: 'utf8' }
        );
        psMap = parseDockerPsLines(stdout);
    } catch (err) {
        cachedMetadata = classifyDockerError(err);
        lastMetadataCheck = now;
        return cachedMetadata;
    }

    if (psMap.size === 0) {
        cachedMetadata = emptyDockerResult('ok');
        lastMetadataCheck = now;
        return cachedMetadata;
    }

    try {
        const containerIds = Array.from(psMap.keys());
        const { stdout: inspectOut } = await execFileAsync(
            'docker',
            ['inspect', ...containerIds],
            { timeout: DOCKER_CMD_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }
        );
        const inspectRecords = JSON.parse(inspectOut);

        const uniqueImageIds = Array.from(new Set(
            inspectRecords.map(r => r.Image).filter(Boolean)
        ));
        const imageMap = new Map();
        if (uniqueImageIds.length > 0) {
            try {
                const { stdout: imageOut } = await execFileAsync(
                    'docker',
                    ['image', 'inspect', ...uniqueImageIds],
                    { timeout: DOCKER_CMD_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }
                );
                for (const img of JSON.parse(imageOut)) {
                    if (img?.Id) imageMap.set(img.Id, img);
                }
            } catch {
                // Non-fatal: continue with container-level metadata
            }
        }

        const gitCache = new Map();
        const items = await Promise.all(
            inspectRecords.map(rec => formatContainerRecord(rec, psMap.get(rec.Id), imageMap, gitCache))
        );

        // Sort running containers first, then alphabetically by name
        items.sort((a, b) => {
            const aRun = a.state === 'running' ? 0 : 1;
            const bRun = b.state === 'running' ? 0 : 1;
            if (aRun !== bRun) return aRun - bRun;
            return a.name.localeCompare(b.name);
        });

        cachedMetadata = { status: 'ok', error: '', items };
        lastMetadataCheck = now;
        return cachedMetadata;
    } catch (err) {
        cachedMetadata = classifyDockerError(err);
        lastMetadataCheck = now;
        return cachedMetadata;
    }
}

/**
 * Fetches Docker container metadata (cached 30s) merged with live resource stats
 * from the Docker Engine Unix socket (cached 5s, non-fatal).
 */
async function getDockerContainers() {
    const now = Date.now();
    const metadataStale = !cachedMetadata || (now - lastMetadataCheck) >= METADATA_CACHE_TTL_MS;
    const statsStale = !cachedResult || (now - lastStatsCheck) >= STATS_CACHE_TTL_MS;

    if (!metadataStale && !statsStale) {
        return cachedResult;
    }

    if (metadataStale) {
        await refreshContainerMetadata(now);
    }

    if (!cachedMetadata || cachedMetadata.status !== 'ok' || cachedMetadata.items.length === 0) {
        pruneContainerSamples(localStatSamples, new Set());
        cachedResult = cachedMetadata || emptyDockerResult('unavailable');
        lastStatsCheck = Date.now();
        return cachedResult;
    }

    if (!statsStale && !metadataStale) {
        return cachedResult;
    }

    if (!statsInFlight) {
        const snapshotItems = cachedMetadata.items;
        statsInFlight = fetchLocalContainerStatsMap(snapshotItems)
            .then((statsMap) => {
                cachedResult = {
                    status: cachedMetadata.status,
                    error: cachedMetadata.error,
                    items: snapshotItems.map(item => ({
                        ...item,
                        stats: statsMap.get(item.id) || null
                    }))
                };
                lastStatsCheck = Date.now();
                return cachedResult;
            })
            .catch(() => {
                // Non-fatal: preserve container metadata if socket stats fail
                cachedResult = {
                    status: cachedMetadata.status,
                    error: cachedMetadata.error,
                    items: snapshotItems.map(item => ({ ...item, stats: null }))
                };
                lastStatsCheck = Date.now();
                return cachedResult;
            })
            .finally(() => {
                statsInFlight = null;
            });
    }

    // If we already have a cached result while a refresh is in flight, avoid blocking
    return cachedResult || statsInFlight;
}

module.exports = {
    getDockerContainers,
    extractRawDockerStats,
    computeContainerMetrics,
    pruneContainerSamples,
    resolveCommitMetadata,
    extractCommitFromTag,
    formatContainerRecord,
    classifyDockerError,
    parseDockerPsLines
};
