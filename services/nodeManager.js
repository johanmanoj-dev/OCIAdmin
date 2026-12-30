const { computeContainerMetrics, pruneContainerSamples } = require('./dockerService');
const alertService = require('./alertService');
const config = require('../config');

// In-Memory Multi-Node Registry & Telemetry Store
const remoteNodes = new Map();
// Per-node Map of containerId -> previous raw counters for delta CPU% and RX/TX rate math
const remoteContainerSamples = new Map();

const MAX_HISTORY = 24; // ~2 minutes of rolling history at 5s intervals
const OFFLINE_THRESHOLD_MS = config.alerts?.offlineThresholdMs || 300000; // 5 minutes without beacon marks node offline (handles 2-min idle cadence)
const IDLE_REPORT_INTERVAL_SEC = 120; // 2 minutes idle telemetry cadence when no web client is open
const ACTIVE_REPORT_INTERVAL_SEC = 3; // 3 seconds live streaming when web UI is open
const VIEWER_TIMEOUT_MS = 12000; // 12 seconds inactivity means no viewer on dashboard

function getNodeSampleMap(nodeId) {
    let map = remoteContainerSamples.get(nodeId);
    if (!map) {
        map = new Map();
        remoteContainerSamples.set(nodeId, map);
    }
    return map;
}

function sanitizePrecomputedStats(s) {
    if (!s || typeof s !== 'object') return null;
    const cpuPercent = Number(s.cpuPercent);
    const memUsedBytes = Number(s.memUsedBytes);
    const memLimitBytes = Number(s.memLimitBytes);
    const memPercent = Number(s.memPercent);
    const netRxBytes = Number(s.netRxBytes);
    const netTxBytes = Number(s.netTxBytes);
    const netRxSec = Number(s.netRxSec);
    const netTxSec = Number(s.netTxSec);
    const blockReadBytes = Number(s.blockReadBytes);
    const blockWriteBytes = Number(s.blockWriteBytes);
    const pids = Number(s.pids);

    return {
        cpuPercent: Number.isFinite(cpuPercent) && cpuPercent >= 0 ? Math.round(cpuPercent * 10) / 10 : 0,
        memUsedBytes: Number.isFinite(memUsedBytes) && memUsedBytes >= 0 ? Math.round(memUsedBytes) : 0,
        memLimitBytes: Number.isFinite(memLimitBytes) && memLimitBytes >= 0 ? Math.round(memLimitBytes) : 0,
        memPercent: Number.isFinite(memPercent) && memPercent >= 0 ? Math.min(100, Math.round(memPercent * 10) / 10) : 0,
        netRxBytes: Number.isFinite(netRxBytes) && netRxBytes >= 0 ? Math.round(netRxBytes) : 0,
        netTxBytes: Number.isFinite(netTxBytes) && netTxBytes >= 0 ? Math.round(netTxBytes) : 0,
        netRxSec: Number.isFinite(netRxSec) && netRxSec >= 0 ? Math.round(netRxSec) : 0,
        netTxSec: Number.isFinite(netTxSec) && netTxSec >= 0 ? Math.round(netTxSec) : 0,
        blockReadBytes: Number.isFinite(blockReadBytes) && blockReadBytes >= 0 ? Math.round(blockReadBytes) : 0,
        blockWriteBytes: Number.isFinite(blockWriteBytes) && blockWriteBytes >= 0 ? Math.round(blockWriteBytes) : 0,
        pids: Number.isFinite(pids) && pids >= 0 ? Math.floor(pids) : 0
    };
}

let lastDashboardActivity = 0;

function formatSpeed(bytesPerSec) {
    const n = parseFloat(bytesPerSec) || 0;
    if (n <= 0) return '0 B/s';
    if (n < 1024) return n.toFixed(0) + ' B/s';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB/s';
    return (n / (1024 * 1024)).toFixed(1) + ' MB/s';
}

function formatBytes(bytes) {
    const n = parseFloat(bytes) || 0;
    if (n <= 0) return '0 B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
}

function touchDashboardActivity() {
    lastDashboardActivity = Date.now();
}

function isDashboardActive() {
    return (Date.now() - lastDashboardActivity) < VIEWER_TIMEOUT_MS;
}

function normalizeRemoteContainers(nodeId, incoming, fallback, containerStatsMap) {
    const nodeSampleMap = getNodeSampleMap(nodeId);
    const hasStatsOverlay = containerStatsMap && typeof containerStatsMap === 'object' && !Array.isArray(containerStatsMap);

    if (incoming && typeof incoming === 'object' && Array.isArray(incoming.items)) {
        const activeIds = new Set();
        const items = incoming.items.map(c => {
            const commitFull = String(c.commitFull || c.commit || '').trim();
            const commit = String(c.commit || (commitFull ? commitFull.slice(0, 7) : '')).trim();
            const id = String(c.id || '').slice(0, 12);
            const state = String(c.state || 'unknown');
            const startedAt = (c.startedAt && !String(c.startedAt).startsWith('0001-01-01')) ? String(c.startedAt) : '';
            const createdAt = (c.createdAt && !String(c.createdAt).startsWith('0001-01-01')) ? String(c.createdAt) : '';
            const rebuiltAt = (c.rebuiltAt && !String(c.rebuiltAt).startsWith('0001-01-01')) ? String(c.rebuiltAt) : '';

            let stats = null;
            if (state === 'running' && id) {
                activeIds.add(id);
                const rawOverlay = hasStatsOverlay ? containerStatsMap[id] : null;
                if (rawOverlay && typeof rawOverlay === 'object') {
                    stats = computeContainerMetrics(rawOverlay, id, nodeSampleMap);
                } else if (c.rawStats && typeof c.rawStats === 'object') {
                    stats = computeContainerMetrics(c.rawStats, id, nodeSampleMap);
                } else if (c.stats && typeof c.stats === 'object') {
                    stats = sanitizePrecomputedStats(c.stats);
                }
            }

            return {
                id,
                name: String(c.name || id).replace(/^\/+/, ''),
                image: String(c.image || ''),
                state,
                statusText: String(c.statusText || c.state || 'unknown'),
                health: String(c.health || 'none'),
                healthFailingStreak: Number(c.healthFailingStreak) || 0,
                healthLog: String(c.healthLog || ''),
                restartCount: Number(c.restartCount) || 0,
                ports: String(c.ports || ''),
                createdAt,
                startedAt,
                rebuiltAt,
                composeProject: String(c.composeProject || ''),
                composeService: String(c.composeService || ''),
                commit,
                commitFull,
                commitMessage: String(c.commitMessage || ''),
                commitBranch: String(c.commitBranch || ''),
                commitSource: String(c.commitSource || (commit ? 'oci-label' : 'none')),
                repoUrl: String(c.repoUrl || ''),
                stats
            };
        });

        pruneContainerSamples(nodeSampleMap, activeIds);
        return {
            status: String(incoming.status || 'ok'),
            error: String(incoming.error || ''),
            items
        };
    }

    if (fallback && typeof fallback === 'object' && Array.isArray(fallback.items)) {
        if (!hasStatsOverlay) return fallback;
        const activeIds = new Set();
        const items = fallback.items.map(c => {
            if (c.state !== 'running' || !c.id) return { ...c, stats: null };
            activeIds.add(c.id);
            const rawOverlay = containerStatsMap[c.id];
            if (rawOverlay && typeof rawOverlay === 'object') {
                return { ...c, stats: computeContainerMetrics(rawOverlay, c.id, nodeSampleMap) };
            }
            return c;
        });
        pruneContainerSamples(nodeSampleMap, activeIds);
        return { ...fallback, items };
    }

    pruneContainerSamples(nodeSampleMap, new Set());
    return { status: 'unavailable', error: '', items: [] };
}

function recordRemoteTelemetry(payload, clientIp = '') {
    if (!payload || !payload.nodeId) {
        throw new Error('Invalid payload: nodeId is required');
    }

    const {
        nodeId,
        name = nodeId,
        standby = false
    } = payload;

    const existing = remoteNodes.get(nodeId) || {
        id: nodeId,
        name,
        ip: clientIp,
        firstSeen: Date.now(),
        history: {
            mem: [],
            cpu: []
        },
        stats: null
    };

    existing.name = name;
    if (clientIp) existing.ip = clientIp;
    existing.lastSeen = Date.now();
    existing.isStandby = Boolean(standby);

    if (!standby) {
        const {
            memPercent = 0,
            memUsedMB = 0,
            memTotalMB = 0,
            cpuPercent = 0,
            diskTotalGB = '0.0',
            diskUsedGB = '0.0',
            diskFreeGB = '0.0',
            diskUsedPercent = '0.0',
            diskFreePercent = '0.0',
            uptimeHours = '0.0',
            rxSec = 0,
            txSec = 0,
            rxTotal = 0,
            txTotal = 0
        } = payload;

        const memNum = parseFloat(memPercent) || 0;
        const cpuNum = parseFloat(cpuPercent) || 0;
        const rxNum = parseInt(rxSec, 10) || 0;
        const txNum = parseInt(txSec, 10) || 0;

        existing.stats = {
            memPercent: memNum.toFixed(1),
            memUsedMB: parseInt(memUsedMB, 10) || 0,
            memTotalMB: parseInt(memTotalMB, 10) || 0,
            cpuPercent: cpuNum.toFixed(1),
            loadAvg1m: payload.loadAvg1m != null ? String(payload.loadAvg1m) : '',
            cpuCores: parseInt(payload.cpuCores, 10) || 0,
            diskTotalGB: String(diskTotalGB),
            diskUsedGB: String(diskUsedGB),
            diskFreeGB: String(diskFreeGB),
            diskUsedPercent: String(diskUsedPercent),
            diskFreePercent: String(diskFreePercent),
            uptimeHours: String(uptimeHours),
            pgStatus: payload.pgStatus || 'N/A',
            rxSec: rxNum,
            txSec: txNum,
            rxRateStr: payload.rxRateStr || formatSpeed(rxNum),
            txRateStr: payload.txRateStr || formatSpeed(txNum),
            rxTotalStr: payload.rxTotalStr || formatBytes(rxTotal),
            txTotalStr: payload.txTotalStr || formatBytes(txTotal),
            processes: payload.processes || { byCpu: [], byMem: [] },
            devStack: (Array.isArray(payload.devStack) && payload.devStack.length > 0)
                ? payload.devStack
                : (existing.stats && Array.isArray(existing.stats.devStack) ? existing.stats.devStack : []),
            containers: normalizeRemoteContainers(nodeId, payload.containers, existing.stats?.containers, payload.containerStats)
        };

        // Maintain in-memory time-series history
        existing.history.mem.push(memNum);
        if (existing.history.mem.length > MAX_HISTORY) existing.history.mem.shift();

        existing.history.cpu.push(cpuNum);
        if (existing.history.cpu.length > MAX_HISTORY) existing.history.cpu.shift();

        existing.history.netRx = existing.history.netRx || [];
        existing.history.netTx = existing.history.netTx || [];
        existing.history.netRx.push(rxNum);
        if (existing.history.netRx.length > MAX_HISTORY) existing.history.netRx.shift();

        existing.history.netTx.push(txNum);
        if (existing.history.netTx.length > MAX_HISTORY) existing.history.netTx.shift();
    }

    remoteNodes.set(nodeId, existing);
    const active = isDashboardActive();

    if (!standby && existing.stats) {
        alertService.evaluateNode({
            nodeId: existing.id,
            nodeName: existing.name,
            nodeSlug: toNodeSlug(existing.name),
            stats: existing.stats
        });
    }

    return {
        node: existing,
        active,
        interval: active ? ACTIVE_REPORT_INTERVAL_SEC : IDLE_REPORT_INTERVAL_SEC
    };
}

function toNodeSlug(name) {
    const raw = String(name || '').trim().toLowerCase();
    const slug = raw
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || 'node';
}

function resolveRemoteNodeEntry(nodeRef) {
    const ref = String(nodeRef || '').trim();
    if (!ref) return null;

    // 1. Exact nodeId match
    if (remoteNodes.has(ref)) {
        return remoteNodes.get(ref);
    }

    // 2. Match by exact VM name (case-insensitive) or URL slug
    const refLower = ref.toLowerCase();
    const refSlug = toNodeSlug(ref);
    for (const node of remoteNodes.values()) {
        if (String(node.name || '').toLowerCase() === refLower) return node;
        if (toNodeSlug(node.name) === refSlug) return node;
    }

    return null;
}

function getRemoteNodesList() {
    const now = Date.now();
    const list = [];
    const active = isDashboardActive();

    for (const [id, node] of remoteNodes.entries()) {
        const isOnline = (now - node.lastSeen) < OFFLINE_THRESHOLD_MS;
        list.push({
            id: node.id,
            name: node.name,
            slug: toNodeSlug(node.name),
            ip: node.ip,
            isLocal: false,
            isOnline,
            isStandby: node.isStandby && !active,
            lastSeen: node.lastSeen,
            stats: node.stats
        });
    }

    return list;
}

function getRemoteNode(nodeRef) {
    const node = resolveRemoteNodeEntry(nodeRef);
    if (!node) return null;

    const now = Date.now();
    const isOnline = (now - node.lastSeen) < OFFLINE_THRESHOLD_MS;
    const active = isDashboardActive();

    return {
        ...node,
        slug: toNodeSlug(node.name),
        isOnline,
        isStandby: node.isStandby && !active
    };
}

function removeRemoteNode(nodeRef) {
    const node = resolveRemoteNodeEntry(nodeRef);
    if (!node) return false;
    remoteContainerSamples.delete(node.id);
    alertService.removeNode(node.id);
    return remoteNodes.delete(node.id);
}

module.exports = {
    recordRemoteTelemetry,
    getRemoteNodesList,
    getRemoteNode,
    removeRemoteNode,
    toNodeSlug,
    touchDashboardActivity,
    isDashboardActive
};
