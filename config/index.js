const crypto = require('crypto');
require('dotenv').config();

const parsedMemoryHoldMb = Number.parseInt(process.env.MEMORY_HOLD_MB, 10);
const memoryHoldMb = Number.isFinite(parsedMemoryHoldMb) && parsedMemoryHoldMb >= 0
    ? parsedMemoryHoldMb
    : 420;

function parseNumberEnv(key, fallback, min = 0) {
    const val = Number.parseFloat(process.env[key]);
    return Number.isFinite(val) && val >= min ? val : fallback;
}

const smtpHost = (process.env.SMTP_HOST || '').trim();
const smtpPort = Number.parseInt(process.env.SMTP_PORT, 10) || 587;
const smtpSecure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || smtpPort === 465;
const smtpUser = (process.env.SMTP_USER || '').trim();
const smtpPass = process.env.SMTP_PASS || '';
const alertFrom = (process.env.ALERT_FROM || '').trim();
const alertTo = (process.env.ALERT_TO || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
const alertsFlag = String(process.env.ALERTS_ENABLED || '').toLowerCase() === 'true';
const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass && alertFrom && alertTo.length > 0);

module.exports = {
    port: parseInt(process.env.PORT, 10) || 3000,
    host: '127.0.0.1', // Bind strictly to localhost for internal loopback security
    memoryHoldMb,
    hubPublicUrl: (process.env.HUB_PUBLIC_URL || 'https://ociadmin.xeops.in').trim().replace(/\/+$/, ''),
    sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    nodeIngestToken: process.env.NODE_INGEST_TOKEN || '',
    admin: {
        username: process.env.ADMIN_USER || 'admin',
        password: process.env.ADMIN_PASSWORD || '',
        hash: process.env.ADMIN_HASH || ''
    },
    alerts: {
        enabled: alertsFlag && smtpConfigured,
        requested: alertsFlag,
        smtpConfigured,
        smtp: {
            host: smtpHost,
            port: smtpPort,
            secure: smtpSecure,
            user: smtpUser,
            pass: smtpPass
        },
        from: alertFrom,
        to: alertTo,
        cooldownMs: parseNumberEnv('ALERT_COOLDOWN_MINUTES', 15, 1) * 60 * 1000,
        cpuThreshold: parseNumberEnv('ALERT_CPU_THRESHOLD', 85, 1),
        cpuSustainedMs: parseNumberEnv('ALERT_CPU_SUSTAINED_MINUTES', 10, 0.1) * 60 * 1000,
        ramThreshold: parseNumberEnv('ALERT_RAM_THRESHOLD', 90, 1),
        ramLowThreshold: parseNumberEnv('ALERT_RAM_LOW_THRESHOLD', 20, 0),
        diskThreshold: parseNumberEnv('ALERT_DISK_THRESHOLD', 90, 1),
        resourceSustainedMs: parseNumberEnv('ALERT_RESOURCE_SUSTAINED_MINUTES', 4, 0.1) * 60 * 1000,
        bootGraceMs: 5 * 60 * 1000,
        hubStartupGraceMs: 3 * 60 * 1000,
        offlineThresholdMs: 300 * 1000, // 5 minutes (handles 2-min idle cadence + dropped beacon)
        maxEmailsPerHour: Math.max(1, Number.parseInt(process.env.ALERT_MAX_EMAILS_PER_HOUR, 10) || 10)
    }
};
