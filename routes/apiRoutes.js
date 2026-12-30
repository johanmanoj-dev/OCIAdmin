const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { getSystemStats } = require('../services/telemetryService');
const nodeManager = require('../services/nodeManager');
const alertService = require('../services/alertService');
const config = require('../config');

const router = express.Router();

// 1. Remote Node Telemetry Ingestion (Beacon Endpoint)
router.post('/nodes/report', (req, res) => {
    const clientToken = req.headers['x-node-token'];

    if (!clientToken || !config.nodeIngestToken || clientToken !== config.nodeIngestToken) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or missing x-node-token header' });
    }

    try {
        const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
        const result = nodeManager.recordRemoteTelemetry(req.body, clientIp.split(',')[0].trim());
        return res.json({
            success: true,
            active: result.active,
            interval: result.interval,
            nodeId: result.node.id,
            timestamp: result.node.lastSeen
        });
    } catch (e) {
        return res.status(400).json({ error: e.message });
    }
});

const LOCAL_NODE_NAME = 'ARM Primary (130.210.115.179)';
const LOCAL_NODE_SLUG = nodeManager.toNodeSlug(LOCAL_NODE_NAME);

function isLocalNodeRef(ref) {
    const lower = String(ref || '').trim().toLowerCase();
    return lower === 'local' || lower === LOCAL_NODE_SLUG || lower === 'xeops-buyzen';
}

// 2. List all available nodes (Protected)
router.get('/nodes', requireAuth, (req, res) => {
    nodeManager.touchDashboardActivity();
    const remote = nodeManager.getRemoteNodesList();
    const local = {
        id: 'local',
        name: LOCAL_NODE_NAME,
        slug: LOCAL_NODE_SLUG,
        isLocal: true,
        isOnline: true
    };

    res.json({
        nodes: [local, ...remote],
        activeToken: config.nodeIngestToken
    });
});

// 3. Get specific node stats (Protected)
router.get('/nodes/:nodeId/stats', requireAuth, async (req, res) => {
    nodeManager.touchDashboardActivity();
    const { nodeId } = req.params;

    if (isLocalNodeRef(nodeId)) {
        try {
            const stats = await getSystemStats();
            alertService.evaluateNode({
                nodeId: 'local',
                nodeName: LOCAL_NODE_NAME,
                nodeSlug: LOCAL_NODE_SLUG,
                stats
            });
            return res.json({
                node: {
                    id: 'local',
                    name: LOCAL_NODE_NAME,
                    slug: LOCAL_NODE_SLUG,
                    isLocal: true,
                    isOnline: true
                },
                stats
            });
        } catch (e) {
            return res.status(500).json({ error: e.message });
        }
    }

    const remoteNode = nodeManager.getRemoteNode(nodeId);
    if (!remoteNode) {
        return res.status(404).json({ error: 'Node not found' });
    }

    return res.json({
        node: {
            id: remoteNode.id,
            name: remoteNode.name,
            slug: remoteNode.slug,
            ip: remoteNode.ip,
            isLocal: false,
            isOnline: remoteNode.isOnline,
            lastSeen: remoteNode.lastSeen
        },
        stats: remoteNode.stats,
        history: remoteNode.history
    });
});

// 4. Delete remote node (Protected)
router.delete('/nodes/:nodeId', requireAuth, (req, res) => {
    const { nodeId } = req.params;
    if (isLocalNodeRef(nodeId)) {
        return res.status(400).json({ error: 'Cannot remove primary local node' });
    }
    const removed = nodeManager.removeRemoteNode(nodeId);
    return res.json({ success: removed });
});

// 5. Send test alert email (Protected)
router.post('/alerts/test', requireAuth, async (req, res) => {
    const result = await alertService.sendTestAlert();
    return res.status(result.sent ? 200 : 400).json(result);
});

// 6. Primary Node Stats (Backward compatible fallback)
router.get('/stats', requireAuth, async (req, res) => {
    nodeManager.touchDashboardActivity();
    try {
        const stats = await getSystemStats();
        alertService.evaluateNode({
            nodeId: 'local',
            nodeName: LOCAL_NODE_NAME,
            nodeSlug: LOCAL_NODE_SLUG,
            stats
        });
        res.json(stats);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;
