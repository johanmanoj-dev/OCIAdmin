const nodemailer = require('nodemailer');
const config = require('../config');
const defaultRecipientStore = require('./recipientStore');

function escapeHtml(val) {
    return String(val == null ? '' : val)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getContainerKey(c) {
    const project = String(c?.composeProject || '').trim();
    const service = String(c?.composeService || '').trim();
    if (project && service) return `${project}/${service}`;
    const name = String(c?.name || '').trim();
    if (name) return name;
    return String(c?.id || 'unknown');
}

function formatDuration(ms) {
    const sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return `${sec}s`;
    const min = Math.round(sec / 60);
    if (min < 60) return `${min}m`;
    const hr = (min / 60).toFixed(1);
    return `${hr}h`;
}

function buildEmailContent({ kind, nodeName, nodeSlug, containerName, title, summary, details, logText, hubPublicUrl, now }) {
    const isRecovery = kind === 'recovery';
    const isTest = kind === 'test';
    const tag = isTest ? 'TEST' : (isRecovery ? 'RESOLVED' : 'ALERT');
    const accent = isTest ? '#0284c7' : (isRecovery ? '#16a34a' : '#dc2626');
    const badgeBg = isTest ? '#e0f2fe' : (isRecovery ? '#dcfce7' : '#fee2e2');
    const badgeBorder = isTest ? '#bae6fd' : (isRecovery ? '#bbf7d0' : '#fecaca');
    const target = containerName ? `${nodeName} / ${containerName}` : nodeName;
    const subject = `[${tag}] ${target} — ${title}`;
    const nodeUrl = `${hubPublicUrl}/nodes/${encodeURIComponent(nodeSlug || 'local')}`;
    const timestamp = new Date(now).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

    const detailRows = Array.isArray(details) ? details.filter(Boolean) : [];
    const textLines = [
        `${tag}: ${title}`,
        `Target: ${target}`,
        summary ? `Summary: ${summary}` : '',
        ...detailRows.map(d => `${d.label}: ${d.value}`),
        logText ? `\nLog Output:\n${logText}` : '',
        `\nTime: ${timestamp}`,
        `Dashboard: ${nodeUrl}`
    ].filter(Boolean);

    const htmlRows = detailRows.map((d, idx) => {
        const borderTop = idx === 0 ? '' : 'border-top:1px solid #f1f5f9;';
        return `
        <tr>
            <td style="padding:10px 16px 10px 0;${borderTop}color:#64748b;font-size:13px;font-weight:500;white-space:nowrap;vertical-align:top;width:130px;">${escapeHtml(d.label)}</td>
            <td style="padding:10px 0;${borderTop}color:#0f172a;font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;word-break:break-word;vertical-align:top;">${escapeHtml(d.value)}</td>
        </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:32px 16px;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:580px;margin:0 auto;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,0.06);">
    <!-- Top Accent Bar -->
    <tr>
      <td style="height:4px;background-color:${accent};font-size:0;line-height:0;">&nbsp;</td>
    </tr>

    <!-- Header -->
    <tr>
      <td style="padding:24px 28px 18px 28px;border-bottom:1px solid #f1f5f9;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
          <tr>
            <td style="vertical-align:middle;">
              <div style="font-size:13px;font-weight:700;letter-spacing:-0.01em;color:#0f172a;">OCI Telemetry Console</div>
              <div style="font-size:11px;color:#64748b;margin-top:2px;">Infrastructure &amp; Container Alert</div>
            </td>
            <td align="right" style="vertical-align:middle;">
              <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.06em;color:${accent};background-color:${badgeBg};border:1px solid ${badgeBorder};padding:4px 10px;border-radius:999px;">
                ${escapeHtml(tag)}
              </span>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- Main Content -->
    <tr>
      <td style="padding:24px 28px;">
        <h1 style="margin:0 0 6px 0;font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#09090b;line-height:1.3;">${escapeHtml(title)}</h1>
        <div style="font-size:13px;font-weight:600;color:#475569;margin-bottom:14px;">${escapeHtml(target)}</div>
        ${summary ? `<p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(summary)}</p>` : ''}

        ${htmlRows ? `
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#fafafa;border:1px solid #e4e4e7;border-radius:8px;padding:4px 16px;margin-bottom:20px;">
          ${htmlRows}
        </table>` : ''}

        ${logText ? `
        <div style="margin-bottom:20px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;margin-bottom:6px;">Latest Log Output</div>
          <div style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.5;color:#1e293b;white-space:pre-wrap;word-break:break-word;">${escapeHtml(logText)}</div>
        </div>` : ''}

        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="border-radius:8px;background-color:#09090b;">
              <a href="${escapeHtml(nodeUrl)}" style="display:inline-block;padding:10px 18px;font-size:13px;font-weight:600;color:#ffffff;text-decoration:none;">Open Node Dashboard &rarr;</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- Footer -->
    <tr>
      <td style="padding:14px 28px;background-color:#fafafa;border-top:1px solid #f1f5f9;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
          <tr>
            <td style="font-size:11px;color:#64748b;">${escapeHtml(timestamp)}</td>
            <td align="right" style="font-size:11px;color:#94a3b8;">Automated alert &bull; ociadmin.xeops.in</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    return { subject, text: textLines.join('\n'), html };
}

function createAlertEngine(options = {}) {
    const settings = options.settings || config.alerts;
    const hubPublicUrl = (options.hubPublicUrl || config.hubPublicUrl || 'https://ociadmin.xeops.in').replace(/\/+$/, '');
    const nowFn = options.nowFn || (() => Date.now());
    const sendMailFn = options.sendMailFn || null;
    const logger = options.logger || console;
    const store = options.recipientStore || defaultRecipientStore;

    const startedAt = nowFn();
    const nodeStates = new Map();
    const sentByRecipient = new Map(); // Per-recipient rolling 1-hour rate-limit tracker

    let transporter = null;
    let initLogged = false;

    function getTransporter() {
        if (sendMailFn) return { sendMail: sendMailFn };
        if (!settings.enabled) return null;
        if (!transporter) {
            transporter = nodemailer.createTransport({
                host: settings.smtp.host,
                port: settings.smtp.port,
                secure: settings.smtp.secure,
                auth: {
                    user: settings.smtp.user,
                    pass: settings.smtp.pass
                },
                connectionTimeout: 10000,
                greetingTimeout: 10000,
                socketTimeout: 10000
            });
        }
        return transporter;
    }

    function logStartupStatus() {
        if (initLogged) return;
        initLogged = true;
        if (settings.enabled) {
            logger.log(`[Alerts] Enabled via SMTP (${settings.smtp.host}:${settings.smtp.port}) -> ${settings.to.join(', ')}`);
        } else if (settings.requested && !settings.smtpConfigured) {
            logger.log('[Alerts] Disabled (ALERTS_ENABLED=true, but SMTP_HOST/SMTP_USER/SMTP_PASS/ALERT_FROM/ALERT_TO is incomplete).');
        } else {
            logger.log('[Alerts] Disabled (set ALERTS_ENABLED=true and SMTP vars in .env to enable).');
        }
    }

    function canSendToRecipient(email, now) {
        const key = String(email || '').toLowerCase();
        const oneHourAgo = now - 60 * 60 * 1000;
        let list = sentByRecipient.get(key);
        if (!list) {
            list = [];
            sentByRecipient.set(key, list);
        }
        while (list.length > 0 && list[0] < oneHourAgo) {
            list.shift();
        }
        return list.length < settings.maxEmailsPerHour;
    }

    function recordSendForRecipient(email, now) {
        const key = String(email || '').toLowerCase();
        let list = sentByRecipient.get(key);
        if (!list) {
            list = [];
            sentByRecipient.set(key, list);
        }
        list.push(now);
    }

    function resolveRecipients(payload) {
        if (payload.explicitTo) {
            return Array.isArray(payload.explicitTo) ? payload.explicitTo : [payload.explicitTo];
        }
        if (options.recipientStore || !sendMailFn) {
            return store.getRecipientsForNode({
                nodeId: payload.nodeId,
                nodeSlug: payload.nodeSlug,
                nodeName: payload.nodeName
            });
        }
        return Array.isArray(settings.to) ? settings.to : [];
    }

    async function dispatchEmail(payload) {
        const transport = getTransporter();
        if (!transport) return { sent: false, reason: 'disabled' };

        const now = payload.now || nowFn();
        const recipients = resolveRecipients(payload);
        if (!recipients || recipients.length === 0) {
            return { sent: false, reason: 'no_recipients' };
        }

        const mail = buildEmailContent({ ...payload, hubPublicUrl, now });
        const sentTo = [];
        const skippedRateLimit = [];
        const errors = [];

        // Send one separate email per recipient so addresses stay private
        for (const recipient of recipients) {
            if (!payload.bypassRateLimit && !canSendToRecipient(recipient, now)) {
                logger.warn(`[Alerts] Per-recipient rate limit reached (${settings.maxEmailsPerHour}/hr) for ${recipient}; skipping: ${payload.title}`);
                skippedRateLimit.push(recipient);
                continue;
            }
            try {
                await transport.sendMail({
                    from: settings.from,
                    to: recipient,
                    subject: mail.subject,
                    text: mail.text,
                    html: mail.html
                });
                if (!payload.bypassRateLimit) recordSendForRecipient(recipient, now);
                sentTo.push(recipient);
            } catch (err) {
                const msg = String(err?.message || err);
                logger.error(`[Alerts] Failed to send email "${mail.subject}" to ${recipient}: ${msg}`);
                errors.push({ recipient, error: msg });
            }
        }

        if (sentTo.length > 0) {
            return {
                sent: true,
                subject: mail.subject,
                sentTo,
                skippedRateLimit,
                errors
            };
        }
        if (skippedRateLimit.length > 0 && errors.length === 0) {
            return { sent: false, reason: 'rate_limited', skippedRateLimit };
        }
        return {
            sent: false,
            reason: 'smtp_error',
            error: errors[0]?.error || 'Failed to send email',
            errors
        };
    }

    function getOrCreateNodeState(nodeId, nodeName, nodeSlug) {
        let state = nodeStates.get(nodeId);
        if (!state) {
            state = {
                initialized: false,
                name: nodeName || nodeId,
                slug: nodeSlug || nodeId,
                lastUptimeHours: null,
                bootGraceUntil: 0,
                containers: new Map(),
                timers: new Map(),
                activeAlerts: new Map()
            };
            nodeStates.set(nodeId, state);
        } else {
            if (nodeName) state.name = nodeName;
            if (nodeSlug) state.slug = nodeSlug;
        }
        return state;
    }

    function triggerAlert(state, alertKey, payload, now) {
        const prev = state.activeAlerts.get(alertKey);
        if (prev && prev.active) {
            // Already active: suppress repeats during cooldown
            if ((now - prev.lastSentAt) < settings.cooldownMs) return false;
        }
        state.activeAlerts.set(alertKey, {
            active: true,
            lastSentAt: now,
            title: payload.title
        });
        void dispatchEmail({
            kind: 'alert',
            nodeId: state.id,
            nodeName: state.name,
            nodeSlug: state.slug,
            ...payload,
            now
        });
        return true;
    }

    function resolveAlert(state, alertKey, payload, now, silent = false) {
        const prev = state.activeAlerts.get(alertKey);
        if (!prev || !prev.active) return false;
        state.activeAlerts.delete(alertKey);
        if (silent) return true;
        void dispatchEmail({
            kind: 'recovery',
            nodeId: state.id,
            nodeName: state.name,
            nodeSlug: state.slug,
            ...payload,
            now
        });
        return true;
    }

    function evaluateSustainedMetric(state, metricKey, value, opts, now) {
        if (!Number.isFinite(value)) return;
        const alertKey = `${opts.scope}::${metricKey}`;
        const active = Boolean(state.activeAlerts.get(alertKey)?.active);

        if (!active) {
            if (opts.triggerFn(value)) {
                if (!state.timers.has(metricKey)) {
                    state.timers.set(metricKey, now);
                }
                const elapsed = now - state.timers.get(metricKey);
                if (elapsed >= opts.sustainedMs) {
                    triggerAlert(state, alertKey, opts.buildAlert(value, elapsed), now);
                }
            } else {
                state.timers.delete(metricKey);
            }
        } else if (opts.recoverFn(value)) {
            state.timers.delete(metricKey);
            resolveAlert(state, alertKey, opts.buildRecovery(value), now);
        }
    }

    function clearContainerMetricKeys(state, containerKey) {
        const prefix = `container:${containerKey}:`;
        for (const k of Array.from(state.timers.keys())) {
            if (k.startsWith(prefix)) state.timers.delete(k);
        }
        const alertPrefix = `${state.id || ''}::container:${containerKey}`;
        for (const k of Array.from(state.activeAlerts.keys())) {
            if (k.startsWith(alertPrefix) || k.includes(`::container:${containerKey}:`)) {
                state.activeAlerts.delete(k);
            }
        }
    }

    function evaluateNode({ nodeId, nodeName, nodeSlug, stats, now = nowFn() }) {
        if (!nodeId || !stats || typeof stats !== 'object') return;
        const state = getOrCreateNodeState(nodeId, nodeName, nodeSlug);
        state.id = nodeId;

        // If node was marked offline, resolve immediately on fresh telemetry
        resolveAlert(state, `${nodeId}::vm:offline`, {
            title: 'VM Back Online',
            summary: 'Telemetry reporting resumed from this node.',
            details: [{ label: 'Node', value: state.name }]
        }, now);

        const currUptime = Number.parseFloat(stats.uptimeHours);
        const uptimeValid = Number.isFinite(currUptime) && currUptime >= 0;

        // Detect VM reboot silently via uptimeHours drop (NO reboot email per user preference)
        if (state.initialized && uptimeValid && state.lastUptimeHours != null && (currUptime + 0.05) < state.lastUptimeHours) {
            state.bootGraceUntil = now + settings.bootGraceMs;
            state.timers.clear();
            // Silently clear transient active container/CPU alerts while VM boots back up
            for (const key of Array.from(state.activeAlerts.keys())) {
                if (key !== `${nodeId}::vm:disk_high`) {
                    state.activeAlerts.delete(key);
                }
            }
            for (const cState of state.containers.values()) {
                cState.pendingDownCount = 0;
                cState.pendingDownSince = 0;
                cState.restartCount = null;
            }
        }
        if (uptimeValid) state.lastUptimeHours = currUptime;

        const inBootGrace = now < state.bootGraceUntil;

        // Silent first-seen baseline (no alert floods after Hub restart)
        if (!state.initialized) {
            state.initialized = true;
            if (stats.containers && stats.containers.status === 'ok' && Array.isArray(stats.containers.items)) {
                for (const c of stats.containers.items) {
                    const cKey = getContainerKey(c);
                    state.containers.set(cKey, {
                        id: c.id || '',
                        name: c.name || cKey,
                        rebuiltAt: c.rebuiltAt || '',
                        restartCount: Number(c.restartCount) || 0,
                        state: c.state || 'unknown',
                        health: c.health || 'none',
                        pendingDownCount: 0,
                        pendingDownSince: 0
                    });
                }
            }
            return;
        }

        // --- VM-level metrics (wall-clock sustained timers + hysteresis) ---
        if (!inBootGrace) {
            const cpu = Number.parseFloat(stats.cpuPercent);
            const ram = Number.parseFloat(stats.memPercent);
            const disk = Number.parseFloat(stats.diskUsedPercent);

            evaluateSustainedMetric(state, 'vm:cpu_high', cpu, {
                scope: nodeId,
                sustainedMs: settings.cpuSustainedMs,
                triggerFn: v => v >= settings.cpuThreshold,
                recoverFn: v => v <= Math.max(0, settings.cpuThreshold - 10),
                buildAlert: (v, elapsed) => ({
                    title: 'High CPU Utilization',
                    summary: `CPU has stayed at or above ${settings.cpuThreshold}% for ${formatDuration(elapsed)}.`,
                    details: [
                        { label: 'CPU', value: `${v.toFixed(1)}%` },
                        { label: 'Load Avg (1m)', value: stats.loadAvg1m || 'N/A' },
                        { label: 'Sustained', value: formatDuration(elapsed) }
                    ]
                }),
                buildRecovery: v => ({
                    title: 'CPU Utilization Recovered',
                    summary: 'CPU utilization returned to normal levels.',
                    details: [{ label: 'CPU', value: `${v.toFixed(1)}%` }]
                })
            }, now);

            evaluateSustainedMetric(state, 'vm:ram_high', ram, {
                scope: nodeId,
                sustainedMs: settings.resourceSustainedMs,
                triggerFn: v => v >= settings.ramThreshold,
                recoverFn: v => v <= Math.max(0, settings.ramThreshold - 8),
                buildAlert: (v, elapsed) => ({
                    title: 'High RAM Usage (OOM Risk)',
                    summary: `Memory usage has stayed at or above ${settings.ramThreshold}% for ${formatDuration(elapsed)}.`,
                    details: [
                        { label: 'RAM', value: `${v.toFixed(1)}% (${stats.memUsedMB || 0} / ${stats.memTotalMB || 0} MB)` },
                        { label: 'Sustained', value: formatDuration(elapsed) }
                    ]
                }),
                buildRecovery: v => ({
                    title: 'RAM Usage Recovered',
                    summary: 'Memory usage dropped back to normal.',
                    details: [{ label: 'RAM', value: `${v.toFixed(1)}% (${stats.memUsedMB || 0} / ${stats.memTotalMB || 0} MB)` }]
                })
            }, now);

            if (settings.ramLowThreshold > 0) {
                evaluateSustainedMetric(state, 'vm:ram_low', ram, {
                    scope: nodeId,
                    sustainedMs: settings.resourceSustainedMs,
                    triggerFn: v => v < settings.ramLowThreshold,
                    recoverFn: v => v >= settings.ramLowThreshold + 2,
                    buildAlert: (v, elapsed) => ({
                        title: 'RAM Below Oracle 20% Limit',
                        summary: `Active memory stayed below ${settings.ramLowThreshold}% for ${formatDuration(elapsed)} (Oracle Always-Free idle reclamation risk).`,
                        details: [
                            { label: 'RAM', value: `${v.toFixed(1)}% (${stats.memUsedMB || 0} / ${stats.memTotalMB || 0} MB)` },
                            { label: 'Sustained', value: formatDuration(elapsed) }
                        ]
                    }),
                    buildRecovery: v => ({
                        title: 'RAM Back Above Oracle 20% Limit',
                        summary: 'Active memory is safely above the reclamation threshold again.',
                        details: [{ label: 'RAM', value: `${v.toFixed(1)}%` }]
                    })
                }, now);
            }

            evaluateSustainedMetric(state, 'vm:disk_high', disk, {
                scope: nodeId,
                sustainedMs: settings.resourceSustainedMs,
                triggerFn: v => v >= settings.diskThreshold,
                recoverFn: v => v <= Math.max(0, settings.diskThreshold - 5),
                buildAlert: (v, elapsed) => ({
                    title: 'Disk Almost Full',
                    summary: `Boot volume usage stayed at or above ${settings.diskThreshold}% for ${formatDuration(elapsed)}.`,
                    details: [
                        { label: 'Disk Used', value: `${v.toFixed(1)}% (${stats.diskUsedGB || 0} / ${stats.diskTotalGB || 0} GB)` },
                        { label: 'Free Space', value: `${stats.diskFreeGB || 0} GB` }
                    ]
                }),
                buildRecovery: v => ({
                    title: 'Disk Usage Recovered',
                    summary: 'Boot volume usage dropped back below threshold.',
                    details: [{ label: 'Disk Used', value: `${v.toFixed(1)}% (${stats.diskFreeGB || 0} GB free)` }]
                })
            }, now);
        }

        // --- Container-level checks (skip completely if probe returned non-ok error!) ---
        const containers = stats.containers;
        if (!containers || containers.status !== 'ok' || !Array.isArray(containers.items)) {
            return;
        }

        const seenKeys = new Set();

        for (const c of containers.items) {
            const cKey = getContainerKey(c);
            seenKeys.add(cKey);
            const cName = c.name || cKey;
            const prevC = state.containers.get(cKey);
            const currState = String(c.state || 'unknown').toLowerCase();
            const currHealth = String(c.health || 'none').toLowerCase();
            const currRestarts = Number(c.restartCount) || 0;

            // Detect new container added after startup -> baseline silently
            if (!prevC) {
                state.containers.set(cKey, {
                    id: c.id || '',
                    name: cName,
                    rebuiltAt: c.rebuiltAt || '',
                    restartCount: currRestarts,
                    state: currState,
                    health: currHealth,
                    pendingDownCount: 0,
                    pendingDownSince: 0
                });
                continue;
            }

            // Detect planned rebuild / redeploy (same name/service, new id or rebuiltAt)
            const wasRebuilt =
                (c.id && prevC.id && c.id !== prevC.id) ||
                (c.rebuiltAt && prevC.rebuiltAt && c.rebuiltAt !== prevC.rebuiltAt);

            if (wasRebuilt) {
                clearContainerMetricKeys(state, cKey);
                state.containers.set(cKey, {
                    id: c.id || '',
                    name: cName,
                    rebuiltAt: c.rebuiltAt || '',
                    restartCount: currRestarts,
                    state: currState,
                    health: currHealth,
                    pendingDownCount: 0,
                    pendingDownSince: 0
                });
                continue;
            }

            // During VM boot grace, update baselines silently without emailing
            if (inBootGrace) {
                prevC.id = c.id || prevC.id;
                prevC.rebuiltAt = c.rebuiltAt || prevC.rebuiltAt;
                prevC.restartCount = currRestarts;
                prevC.state = currState;
                prevC.health = currHealth;
                prevC.pendingDownCount = 0;
                prevC.pendingDownSince = 0;
                continue;
            }

            const downKey = `${nodeId}::container:${cKey}:down`;
            const restartKey = `${nodeId}::container:${cKey}:restart`;
            const healthKey = `${nodeId}::container:${cKey}:unhealthy`;

            // 1. Automatic crash-restart detection (Docker only increments restartCount on daemon auto-restarts)
            const restartBaseline = prevC.restartCount;
            if (restartBaseline != null && currRestarts > restartBaseline) {
                const delta = currRestarts - restartBaseline;
                triggerAlert(state, restartKey, {
                    containerName: cName,
                    title: 'Container Crashed & Restarted',
                    summary: `Container automatically restarted (+${delta}, total ${currRestarts}).`,
                    details: [
                        { label: 'Container', value: cName },
                        { label: 'Image', value: c.image || 'unknown' },
                        { label: 'State', value: currState },
                        { label: 'Restarts', value: String(currRestarts) }
                    ],
                    logText: c.healthLog || ''
                }, now);
            }

            // 2. Container state checks (grace against brief manual `docker restart`)
            if (currState === 'running') {
                prevC.pendingDownCount = 0;
                prevC.pendingDownSince = 0;
                resolveAlert(state, downKey, {
                    containerName: cName,
                    title: 'Container Back Running',
                    summary: 'Container is running again.',
                    details: [
                        { label: 'Container', value: cName },
                        { label: 'Status', value: c.statusText || 'running' }
                    ]
                }, now);
            } else if (currState === 'dead') {
                triggerAlert(state, downKey, {
                    containerName: cName,
                    title: 'Container Dead',
                    summary: 'Container entered dead state.',
                    details: [
                        { label: 'Container', value: cName },
                        { label: 'Image', value: c.image || 'unknown' },
                        { label: 'Status', value: c.statusText || currState }
                    ],
                    logText: c.healthLog || ''
                }, now);
            } else if (prevC.state === 'running' || prevC.pendingDownCount > 0) {
                prevC.pendingDownCount = (prevC.pendingDownCount || 0) + 1;
                if (!prevC.pendingDownSince) prevC.pendingDownSince = now;
                // Alert on 2nd consecutive non-running check so a 2s manual restart doesn't false-alarm
                if (prevC.pendingDownCount >= 2) {
                    triggerAlert(state, downKey, {
                        containerName: cName,
                        title: `Container ${currState.charAt(0).toUpperCase() + currState.slice(1)}`,
                        summary: `Container has remained in "${currState}" state across consecutive checks.`,
                        details: [
                            { label: 'Container', value: cName },
                            { label: 'Image', value: c.image || 'unknown' },
                            { label: 'Status', value: c.statusText || currState },
                            { label: 'Restarts', value: String(currRestarts) }
                        ],
                        logText: c.healthLog || ''
                    }, now);
                }
            }

            // 3. Healthcheck status (ignore 'starting')
            if (currHealth === 'unhealthy') {
                triggerAlert(state, healthKey, {
                    containerName: cName,
                    title: 'Container Unhealthy',
                    summary: 'Container healthcheck is failing.',
                    details: [
                        { label: 'Container', value: cName },
                        { label: 'Failing Streak', value: String(c.healthFailingStreak || 1) },
                        { label: 'State', value: currState }
                    ],
                    logText: c.healthLog || ''
                }, now);
            } else if (currHealth === 'healthy' || (currState === 'running' && currHealth === 'none')) {
                resolveAlert(state, healthKey, {
                    containerName: cName,
                    title: 'Container Healthy Again',
                    summary: 'Container healthcheck recovered.',
                    details: [{ label: 'Container', value: cName }]
                }, now);
            }

            // 4. Container resource thresholds (CPU 0-100% Task Manager scale, RAM % of limit)
            if (currState === 'running' && c.stats && typeof c.stats === 'object') {
                const cCpu = Number.parseFloat(c.stats.cpuPercent);
                const cRam = Number.parseFloat(c.stats.memPercent);
                const hasMemLimit = Number(c.stats.memLimitBytes) > 0;

                evaluateSustainedMetric(state, `container:${cKey}:cpu_high`, cCpu, {
                    scope: nodeId,
                    sustainedMs: settings.cpuSustainedMs,
                    triggerFn: v => v >= settings.cpuThreshold,
                    recoverFn: v => v <= Math.max(0, settings.cpuThreshold - 10),
                    buildAlert: (v, elapsed) => ({
                        containerName: cName,
                        title: 'Container High CPU (Throttled)',
                        summary: `Container CPU stayed at or above ${settings.cpuThreshold}% for ${formatDuration(elapsed)}.`,
                        details: [
                            { label: 'Container', value: cName },
                            { label: 'CPU', value: `${v.toFixed(1)}%` },
                            { label: 'Sustained', value: formatDuration(elapsed) }
                        ]
                    }),
                    buildRecovery: v => ({
                        containerName: cName,
                        title: 'Container CPU Recovered',
                        summary: 'Container CPU returned to normal levels.',
                        details: [
                            { label: 'Container', value: cName },
                            { label: 'CPU', value: `${v.toFixed(1)}%` }
                        ]
                    })
                }, now);

                if (hasMemLimit) {
                    evaluateSustainedMetric(state, `container:${cKey}:ram_high`, cRam, {
                        scope: nodeId,
                        sustainedMs: settings.resourceSustainedMs,
                        triggerFn: v => v >= settings.ramThreshold,
                        recoverFn: v => v <= Math.max(0, settings.ramThreshold - 8),
                        buildAlert: (v, elapsed) => ({
                            containerName: cName,
                            title: 'Container High RAM (OOM Risk)',
                            summary: `Container memory stayed at or above ${settings.ramThreshold}% of its limit for ${formatDuration(elapsed)}.`,
                            details: [
                                { label: 'Container', value: cName },
                                { label: 'RAM', value: `${v.toFixed(1)}%` },
                                { label: 'Sustained', value: formatDuration(elapsed) }
                            ]
                        }),
                        buildRecovery: v => ({
                            containerName: cName,
                            title: 'Container RAM Recovered',
                            summary: 'Container memory dropped back below threshold.',
                            details: [
                                { label: 'Container', value: cName },
                                { label: 'RAM', value: `${v.toFixed(1)}%` }
                            ]
                        })
                    }, now);
                }
            }

            // Save updated container baseline
            prevC.id = c.id || prevC.id;
            prevC.name = cName;
            prevC.rebuiltAt = c.rebuiltAt || prevC.rebuiltAt;
            prevC.restartCount = currRestarts;
            prevC.state = currState;
            prevC.health = currHealth;
        }

        // Silently prune containers that were removed (docker rm / compose down)
        for (const oldKey of Array.from(state.containers.keys())) {
            if (!seenKeys.has(oldKey)) {
                state.containers.delete(oldKey);
                clearContainerMetricKeys(state, oldKey);
            }
        }
    }

    function checkOfflineNodes(remoteNodesList, now = nowFn()) {
        if ((now - startedAt) < settings.hubStartupGraceMs) return;
        if (!Array.isArray(remoteNodesList)) return;

        for (const node of remoteNodesList) {
            if (!node || !node.id) continue;
            const state = getOrCreateNodeState(node.id, node.name, node.slug);
            state.id = node.id;
            const ageMs = now - (node.lastSeen || 0);
            if (ageMs > settings.offlineThresholdMs) {
                triggerAlert(state, `${node.id}::vm:offline`, {
                    title: 'VM Offline',
                    summary: `No telemetry beacon received for ${formatDuration(ageMs)}.`,
                    details: [
                        { label: 'Node', value: state.name },
                        { label: 'IP', value: node.ip || 'Unknown' },
                        { label: 'Last Seen', value: `${formatDuration(ageMs)} ago` }
                    ]
                }, now);
            }
        }
    }

    function removeNode(nodeId) {
        nodeStates.delete(nodeId);
    }

    async function sendTestAlert(targetEmail = '') {
        logStartupStatus();
        if (!settings.enabled && !sendMailFn) {
            return {
                sent: false,
                reason: settings.requested
                    ? 'SMTP configuration is incomplete in .env (need SMTP_HOST, SMTP_USER, SMTP_PASS, ALERT_FROM, ALERT_TO).'
                    : 'Alerts are disabled. Set ALERTS_ENABLED=true and SMTP vars in .env.'
            };
        }

        const requested = String(targetEmail || '').trim().toLowerCase();
        let explicitTo = null;
        if (requested) {
            if (!store.isKnownRecipientEmail(requested)) {
                return {
                    sent: false,
                    reason: 'Test email target must be a configured recipient or locked owner email.'
                };
            }
            explicitTo = [requested];
        } else if (Array.isArray(settings.to) && settings.to.length > 0) {
            explicitTo = settings.to;
        }

        return dispatchEmail({
            kind: 'test',
            nodeName: 'OCI Telemetry Hub',
            nodeSlug: 'local',
            title: 'Alert Delivery Test',
            summary: 'Your OCIAdmin email alert channel is configured and working.',
            details: [
                { label: 'SMTP Host', value: `${settings.smtp.host}:${settings.smtp.port}` },
                { label: 'From', value: settings.from },
                { label: 'Cooldown', value: formatDuration(settings.cooldownMs) },
                { label: 'Rate Limit', value: `${settings.maxEmailsPerHour} emails/hr per recipient` },
                { label: 'CPU Alert', value: `>= ${settings.cpuThreshold}% for ${formatDuration(settings.cpuSustainedMs)}` }
            ],
            explicitTo,
            bypassRateLimit: true,
            now: nowFn()
        });
    }

    return {
        logStartupStatus,
        evaluateNode,
        checkOfflineNodes,
        removeNode,
        sendTestAlert,
        isEnabled: () => Boolean(settings.enabled || sendMailFn)
    };
}

const alertService = createAlertEngine();

module.exports = {
    ...alertService,
    createAlertEngine,
    getContainerKey,
    escapeHtml
};
