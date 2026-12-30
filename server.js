const app = require('./app');
const config = require('./config');
const { initMemoryHold } = require('./services/memoryHold');
const { getSystemStats } = require('./services/telemetryService');
const nodeManager = require('./services/nodeManager');
const alertService = require('./services/alertService');

const ALERT_CHECK_INTERVAL_MS = 120000; // 2 minutes idle check cadence for Hub VM & offline sweep
const LOCAL_NODE_NAME = 'ARM Primary (130.210.115.179)';

// 1. Maintain memory hold for Oracle Always-Free compliance (~420MB by default; set MEMORY_HOLD_MB=0 to pause)
if (config.memoryHoldMb > 0) {
    initMemoryHold(config.memoryHoldMb);
} else {
    console.log('[MemoryHold] Disabled (MEMORY_HOLD_MB=0).');
}

// 2. Log alert subsystem status & start lightweight 24/7 monitor loop when enabled
alertService.logStartupStatus();
if (alertService.isEnabled()) {
    let checkInFlight = false;
    const alertTimer = setInterval(async () => {
        if (checkInFlight) return;
        checkInFlight = true;
        try {
            // Skip polling local stats if an active web viewer is already feeding them every 5s
            if (!nodeManager.isDashboardActive()) {
                const stats = await getSystemStats();
                alertService.evaluateNode({
                    nodeId: 'local',
                    nodeName: LOCAL_NODE_NAME,
                    nodeSlug: nodeManager.toNodeSlug(LOCAL_NODE_NAME),
                    stats
                });
            }
            alertService.checkOfflineNodes(nodeManager.getRemoteNodesList());
        } catch (err) {
            console.error('[Alerts] Background monitor tick failed:', err?.message || err);
        } finally {
            checkInFlight = false;
        }
    }, ALERT_CHECK_INTERVAL_MS);
    if (typeof alertTimer.unref === 'function') alertTimer.unref();
}

// 3. Bind server internally to localhost (127.0.0.1)
app.listen(config.port, config.host, () => {
    console.log(`OCI Telemetry Hub listening internally on http://${config.host}:${config.port}`);
});
