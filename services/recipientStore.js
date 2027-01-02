const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');

const DEFAULT_STORE_PATH = path.join(__dirname, '..', 'data', 'alert-recipients.json');
const MAX_CUSTOM_RECIPIENTS = 25;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function toSlug(name) {
    const raw = String(name || '').trim().toLowerCase();
    const slug = raw
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || 'node';
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
    const normalized = normalizeEmail(email);
    return normalized.length >= 5 && normalized.length <= 254 && EMAIL_REGEX.test(normalized);
}

function normalizeVmEntry(entry) {
    if (!entry) return null;
    if (typeof entry === 'string') {
        const ref = entry.trim();
        if (!ref) return null;
        return {
            id: ref.slice(0, 80),
            slug: toSlug(ref),
            name: ref.slice(0, 80)
        };
    }
    if (typeof entry !== 'object') return null;

    const rawId = String(entry.id || entry.slug || entry.name || '').trim();
    const rawName = String(entry.name || entry.id || entry.slug || '').trim();
    const rawSlug = String(entry.slug || toSlug(rawName || rawId)).trim();
    if (!rawId && !rawSlug) return null;

    return {
        id: (rawId || rawSlug).slice(0, 80),
        slug: toSlug(rawSlug || rawName || rawId),
        name: (rawName || rawSlug || rawId).slice(0, 80)
    };
}

function deduplicateVms(vms) {
    if (!Array.isArray(vms)) return [];
    const seen = new Set();
    const result = [];
    for (const entry of vms) {
        const norm = normalizeVmEntry(entry);
        if (!norm) continue;
        const key = `${norm.id.toLowerCase()}::${norm.slug}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(norm);
    }
    return result;
}

function createRecipientStore(options = {}) {
    const storePath = options.storePath || DEFAULT_STORE_PATH;
    const getLockedEmailsFn = options.getLockedEmailsFn || (() => Array.isArray(config.alerts?.to) ? config.alerts.to : []);

    let cache = null;

    function getLockedEmailSet() {
        const set = new Set();
        for (const e of getLockedEmailsFn()) {
            const norm = normalizeEmail(e);
            if (norm) set.add(norm);
        }
        return set;
    }

    function readFromDisk() {
        try {
            if (!fs.existsSync(storePath)) return [];
            const raw = fs.readFileSync(storePath, 'utf8');
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .filter(item => item && typeof item === 'object' && item.id && isValidEmail(item.email))
                .map(item => ({
                    id: String(item.id),
                    email: normalizeEmail(item.email),
                    label: String(item.label || '').trim().slice(0, 60),
                    enabled: item.enabled !== false,
                    vms: deduplicateVms(item.vms),
                    createdAt: item.createdAt || new Date().toISOString(),
                    updatedAt: item.updatedAt || item.createdAt || new Date().toISOString()
                }));
        } catch {
            return [];
        }
    }

    function load() {
        if (!cache) {
            cache = readFromDisk();
        }
        return cache;
    }

    function persist(items) {
        const dir = path.dirname(storePath);
        fs.mkdirSync(dir, { recursive: true });
        const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(items, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpPath, storePath);
        try {
            fs.chmodSync(storePath, 0o600);
        } catch {
            // Ignore chmod errors on Windows
        }
        cache = items;
    }

    function getLockedRecipients() {
        const seen = new Set();
        const result = [];
        for (const rawEmail of getLockedEmailsFn()) {
            const email = normalizeEmail(rawEmail);
            if (!email || seen.has(email)) continue;
            seen.add(email);
            result.push({
                id: `owner:${email}`,
                email,
                label: 'Primary Owner',
                enabled: true,
                locked: true,
                allVms: true,
                vms: []
            });
        }
        return result;
    }

    function getCustomRecipients() {
        const locked = getLockedEmailSet();
        return load()
            .filter(item => !locked.has(item.email))
            .map(item => ({
                ...item,
                locked: false,
                allVms: false,
                vms: item.vms.map(v => ({ ...v }))
            }));
    }

    function addRecipient({ email, label = '', enabled = true, vms = [] } = {}) {
        const normEmail = normalizeEmail(email);
        if (!isValidEmail(normEmail)) {
            const err = new Error('Please enter a valid email address.');
            err.statusCode = 400;
            throw err;
        }

        if (getLockedEmailSet().has(normEmail)) {
            const err = new Error('This primary owner email is locked and already receives alerts for all VMs.');
            err.statusCode = 403;
            throw err;
        }

        const items = [...load()];
        if (items.some(i => i.email === normEmail)) {
            const err = new Error('This email address is already configured.');
            err.statusCode = 409;
            throw err;
        }

        if (items.length >= MAX_CUSTOM_RECIPIENTS) {
            const err = new Error(`Maximum of ${MAX_CUSTOM_RECIPIENTS} additional recipients allowed.`);
            err.statusCode = 400;
            throw err;
        }

        const normVms = deduplicateVms(vms);
        if (normVms.length === 0) {
            const err = new Error('Select at least one VM for this recipient.');
            err.statusCode = 400;
            throw err;
        }

        const nowIso = new Date().toISOString();
        const entry = {
            id: `rcp_${crypto.randomBytes(6).toString('hex')}`,
            email: normEmail,
            label: String(label || '').trim().slice(0, 60),
            enabled: Boolean(enabled),
            vms: normVms,
            createdAt: nowIso,
            updatedAt: nowIso
        };

        items.push(entry);
        persist(items);
        return { ...entry, locked: false, allVms: false, vms: entry.vms.map(v => ({ ...v })) };
    }

    function updateRecipient(id, patch = {}) {
        const targetId = String(id || '').trim();
        if (!targetId || targetId.startsWith('owner:')) {
            const err = new Error('Primary owner email is locked and cannot be modified.');
            err.statusCode = 403;
            throw err;
        }

        const items = [...load()];
        const idx = items.findIndex(i => i.id === targetId);
        if (idx === -1) {
            const err = new Error('Recipient not found.');
            err.statusCode = 404;
            throw err;
        }

        const current = items[idx];
        let nextEmail = current.email;
        if (patch.email !== undefined) {
            const candidate = normalizeEmail(patch.email);
            if (!isValidEmail(candidate)) {
                const err = new Error('Please enter a valid email address.');
                err.statusCode = 400;
                throw err;
            }
            if (getLockedEmailSet().has(candidate)) {
                const err = new Error('Cannot change to the locked primary owner email.');
                err.statusCode = 403;
                throw err;
            }
            if (items.some((item, i) => i !== idx && item.email === candidate)) {
                const err = new Error('Another recipient already uses this email address.');
                err.statusCode = 409;
                throw err;
            }
            nextEmail = candidate;
        }

        const nextVms = patch.vms !== undefined ? deduplicateVms(patch.vms) : current.vms;
        if (nextVms.length === 0) {
            const err = new Error('Select at least one VM for this recipient.');
            err.statusCode = 400;
            throw err;
        }

        const updated = {
            ...current,
            email: nextEmail,
            label: patch.label !== undefined ? String(patch.label || '').trim().slice(0, 60) : current.label,
            enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
            vms: nextVms,
            updatedAt: new Date().toISOString()
        };

        items[idx] = updated;
        persist(items);
        return { ...updated, locked: false, allVms: false, vms: updated.vms.map(v => ({ ...v })) };
    }

    function deleteRecipient(id) {
        const targetId = String(id || '').trim();
        if (!targetId || targetId.startsWith('owner:')) {
            const err = new Error('Primary owner email is locked and cannot be deleted.');
            err.statusCode = 403;
            throw err;
        }

        const items = load();
        const next = items.filter(i => i.id !== targetId);
        if (next.length === items.length) {
            const err = new Error('Recipient not found.');
            err.statusCode = 404;
            throw err;
        }

        persist(next);
        return true;
    }

    function matchesNode(vmEntry, { nodeId, nodeSlug, nodeName }) {
        if (!vmEntry) return false;
        const targetId = String(nodeId || '').trim().toLowerCase();
        const targetSlug = toSlug(nodeSlug || nodeName || nodeId);
        const nameSlug = nodeName ? toSlug(nodeName) : '';

        if (targetId && vmEntry.id.toLowerCase() === targetId) return true;
        if (targetSlug && vmEntry.slug === targetSlug) return true;
        if (nameSlug && vmEntry.slug === nameSlug) return true;
        return false;
    }

    function getRecipientsForNode({ nodeId, nodeSlug, nodeName } = {}) {
        const seen = new Set();
        const result = [];

        // Always include locked owner emails (covers all current + future VMs)
        for (const owner of getLockedRecipients()) {
            if (!seen.has(owner.email)) {
                seen.add(owner.email);
                result.push(owner.email);
            }
        }

        // Include enabled custom recipients assigned to this VM
        for (const item of getCustomRecipients()) {
            if (!item.enabled || seen.has(item.email)) continue;
            if (item.vms.some(vm => matchesNode(vm, { nodeId, nodeSlug, nodeName }))) {
                seen.add(item.email);
                result.push(item.email);
            }
        }

        return result;
    }

    function isKnownRecipientEmail(email) {
        const norm = normalizeEmail(email);
        if (!norm) return false;
        if (getLockedEmailSet().has(norm)) return true;
        return load().some(i => i.email === norm);
    }

    function findRecipientById(id) {
        const targetId = String(id || '').trim();
        if (!targetId) return null;
        if (targetId.startsWith('owner:')) {
            return getLockedRecipients().find(r => r.id === targetId) || null;
        }
        return getCustomRecipients().find(r => r.id === targetId) || null;
    }

    return {
        getLockedRecipients,
        getCustomRecipients,
        addRecipient,
        updateRecipient,
        deleteRecipient,
        getRecipientsForNode,
        isKnownRecipientEmail,
        findRecipientById,
        isValidEmail,
        MAX_CUSTOM_RECIPIENTS
    };
}

const recipientStore = createRecipientStore();

module.exports = {
    ...recipientStore,
    createRecipientStore,
    normalizeEmail,
    isValidEmail
};
