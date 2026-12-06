const app = require('./app');
const config = require('./config');
const { initMemoryHold } = require('./services/memoryHold');

// 1. Maintain memory hold for Oracle Always-Free compliance (~420MB by default; set MEMORY_HOLD_MB=0 to pause)
if (config.memoryHoldMb > 0) {
    initMemoryHold(config.memoryHoldMb);
} else {
    console.log('[MemoryHold] Disabled (MEMORY_HOLD_MB=0).');
}

// 2. Bind server internally to localhost (127.0.0.1)
app.listen(config.port, config.host, () => {
    console.log(`OCI Telemetry Hub listening internally on http://${config.host}:${config.port}`);
});
