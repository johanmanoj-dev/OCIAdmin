const nodemailer = require('nodemailer');
const config = require('../config');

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
    const accent = isTest ? '#38bdf8' : (isRecovery ? '#22c55e' : '#ef4444');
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

    const htmlRows = detailRows.map(d => `
        <tr>
            <td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;white-space:nowrap;">${escapeHtml(d.label)}</td>
            <td style="padding:6px 0;color:#e4e4e7;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${escapeHtml(d.value)}</td>
        </tr>`).join('');

    const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#000000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#ffffff;">
  <div style="max-width:560px;margin:0 auto;background:#050505;border:1px solid #1f1f1f;border-radius:14px;padding:24px;">
    <div style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.06em;color:${accent};border:1px solid ${accent}44;background:${accent}14;padding:4px 10px;border-radius:999px;margin-bottom:14px;">
      ${escapeHtml(tag)}
    </div>
    <h1 style="margin:0 0 6px 0;font-size:18px;font-weight:700;color:#ffffff;">${escapeHtml(title)}</h1>
    <div style="font-size:13px;color:#a1a1aa;margin-bottom:16px;">${escapeHtml(target)}</div>
    ${summary ? `<p style="margin:0 0 16px 0;font-size:13px;line-height:1.5;color:#e4e4e7;">${escapeHtml(summary)}</p>` : ''}
    ${htmlRows ? `<table style="width:100%;border-collapse:collapse;border-top:1px solid #181818;padding-top:10px;margin-bottom:16px;">${htmlRows}</table>` : ''}
    ${logText ? `<div style="background:#000000;border:1px solid #1f1f1f;border-radius:8px;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#d4d4d8;white-space:pre-wrap;word-break:break-word;margin-bottom:16px;">${escapeHtml(logText)}</div>` : ''}
    <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid #181818;padding-top:14px;font-size:11px;color:#71717a;">
      <span>${escapeHtml(timestamp)}</span>
      <a href="${escapeHtml(nodeUrl)}" style="color:#38bdf8;text-decoration:none;font-weight:600;">Open Dashboard →</a>
    </div>
  </div>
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

    const startedAt = nowFn();
    const nodeStates = new Map();
    const sentTimestamps = []; // Global hourly rate-limit tracker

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

    function canSendGlobal(now) {
        const oneHourAgo = now - 60 * 60 * 1000;
        while (sentTimestamps.length > 0 && sentTimestamps[0] < oneHourAgo) {
            sentTimestamps.shift();
        }
        return sentTimestamps.length < settings.maxEmailsPerHour;
    }

    async function dispatchEmail(payload) {
        const transport = getTransporter();
        if (!transport) return { sent: false, reason: 'disabled' };

        const now = payload.now || nowFn();
        if (!payload.bypassRateLimit && !canSendGlobal(now)) {
            logger.warn(`[Alerts] Global rate limit reached (${settings.maxEmailsPerHour}/hr); skipping: ${payload.title}`);
            return { sent: false, reason: 'rate_limited' };
        }

        const mail = buildEmailContent({ ...payload, hubPublicUrl, now });
        try {
            await transport.sendMail({
                from: settings.from,
                to: settings.to.join(', '),
                subject: mail.subject,
                text: mail.text,
                html: mail.html
            });
            if (!payload.bypassRateLimit) sentTimestamps.push(now);
            return { sent: true, subject: mail.subject };
        } catch (err) {
            logger.error(`[Alerts] Failed to send email "${mail.subject}": ${err?.message || err}`);
            return { sent: false, reason: 'smtp_error', error: String(err?.message || err) };
        }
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

    async function sendTestAlert() {
        logStartupStatus();
        if (!settings.enabled && !sendMailFn) {
            return {
                sent: false,
                reason: settings.requested
                    ? 'SMTP configuration is incomplete in .env (need SMTP_HOST, SMTP_USER, SMTP_PASS, ALERT_FROM, ALERT_TO).'
                    : 'Alerts are disabled. Set ALERTS_ENABLED=true and SMTP vars in .env.'
            };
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
                { label: 'CPU Alert', value: `>= ${settings.cpuThreshold}% for ${formatDuration(settings.cpuSustainedMs)}` }
            ],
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
