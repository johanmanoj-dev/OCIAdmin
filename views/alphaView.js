function renderAlphaPage() {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Alert Routing | OCI Telemetry Console</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg">
    <style>
        *, *::before, *::after {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        ::selection {
            background: #ffffff;
            color: #000000;
        }

        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            background-color: #000000;
            color: #ffffff;
            min-height: 100vh;
            display: flex;
            justify-content: center;
            align-items: flex-start;
            padding: 32px 16px 48px;
            -webkit-font-smoothing: antialiased;
        }

        .container {
            width: 100%;
            max-width: 920px;
            display: flex;
            flex-direction: column;
            gap: 18px;
        }

        .top-bar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            padding: 16px 20px;
            background-color: #050505;
            border: 1px solid #1a1a1a;
            border-radius: 14px;
            flex-wrap: wrap;
        }

        .brand-cluster {
            display: flex;
            align-items: center;
            gap: 12px;
        }

        .brand-logo {
            width: 28px;
            height: 28px;
            object-fit: contain;
        }

        .brand-title {
            font-size: 15px;
            font-weight: 700;
            letter-spacing: -0.01em;
            color: #ffffff;
        }

        .brand-sub {
            font-size: 11px;
            color: #71717a;
            margin-top: 1px;
        }

        .header-actions {
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .btn-link {
            color: #a1a1aa;
            text-decoration: none;
            font-size: 12px;
            font-weight: 500;
            border: 1px solid #262626;
            padding: 6px 12px;
            border-radius: 7px;
            background-color: #0a0a0a;
            transition: all 150ms ease;
            cursor: pointer;
            font-family: inherit;
        }

        .btn-link:hover {
            color: #ffffff;
            border-color: #404040;
            background-color: #171717;
        }

        .btn-primary {
            background-color: #ffffff;
            color: #000000;
            border: 1px solid #ffffff;
            border-radius: 8px;
            padding: 9px 16px;
            font-size: 12px;
            font-weight: 700;
            cursor: pointer;
            transition: background-color 150ms ease, opacity 150ms ease;
            font-family: inherit;
        }

        .btn-primary:hover {
            background-color: #e4e4e7;
        }

        .btn-primary:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .btn-danger {
            background-color: rgba(239, 68, 68, 0.08);
            color: #f87171;
            border: 1px solid rgba(239, 68, 68, 0.28);
            border-radius: 7px;
            padding: 6px 10px;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
            font-family: inherit;
            transition: all 150ms ease;
        }

        .btn-danger:hover {
            background-color: rgba(239, 68, 68, 0.16);
            border-color: rgba(239, 68, 68, 0.5);
        }

        .btn-sm {
            padding: 5px 10px;
            font-size: 11px;
            border-radius: 7px;
        }

        .card {
            background-color: #050505;
            border: 1px solid #1a1a1a;
            border-radius: 14px;
            padding: 20px 22px;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }

        .card-head {
            display: flex;
            justify-content: space-between;
            align-items: baseline;
            gap: 10px;
            flex-wrap: wrap;
        }

        .card-eyebrow {
            font-size: 10px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: #71717a;
            font-weight: 700;
        }

        .card-title {
            font-size: 16px;
            font-weight: 700;
            letter-spacing: -0.01em;
            color: #ffffff;
            margin-top: 2px;
        }

        .card-meta {
            font-size: 11px;
            color: #71717a;
            font-variant-numeric: tabular-nums;
        }

        .banner {
            display: none;
            padding: 10px 14px;
            border-radius: 10px;
            font-size: 12px;
            font-weight: 500;
            line-height: 1.4;
        }

        .banner.show {
            display: block;
        }

        .banner.ok {
            background-color: rgba(34, 197, 94, 0.08);
            border: 1px solid rgba(34, 197, 94, 0.25);
            color: #4ade80;
        }

        .banner.err {
            background-color: rgba(239, 68, 68, 0.08);
            border: 1px solid rgba(239, 68, 68, 0.28);
            color: #f87171;
        }

        .banner.warn {
            background-color: rgba(234, 179, 8, 0.08);
            border: 1px solid rgba(234, 179, 8, 0.28);
            color: #facc15;
        }

        .recipient-row {
            background-color: #020202;
            border: 1px solid #161616;
            border-radius: 10px;
            padding: 14px 16px;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }

        .recipient-row.locked {
            border-color: rgba(56, 189, 248, 0.22);
            background-color: rgba(56, 189, 248, 0.02);
        }

        .recipient-row.paused {
            opacity: 0.65;
        }

        .recipient-top {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 12px;
            flex-wrap: wrap;
        }

        .recipient-identity {
            display: flex;
            flex-direction: column;
            gap: 3px;
            min-width: 0;
        }

        .recipient-email {
            font-size: 14px;
            font-weight: 700;
            color: #ffffff;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            word-break: break-all;
        }

        .recipient-label {
            font-size: 11px;
            color: #71717a;
        }

        .recipient-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
        }

        .chips {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            align-items: center;
        }

        .chip {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            font-size: 11px;
            font-weight: 600;
            padding: 3px 9px;
            border-radius: 999px;
            background-color: #0a0a0a;
            border: 1px solid #222222;
            color: #d4d4d8;
        }

        .chip.locked {
            background-color: rgba(56, 189, 248, 0.1);
            border-color: rgba(56, 189, 248, 0.28);
            color: #38bdf8;
        }

        .chip.active {
            background-color: rgba(34, 197, 94, 0.1);
            border-color: rgba(34, 197, 94, 0.28);
            color: #4ade80;
        }

        .chip.paused {
            background-color: rgba(234, 179, 8, 0.08);
            border-color: rgba(234, 179, 8, 0.25);
            color: #facc15;
        }

        .chip.offline {
            color: #71717a;
            border-style: dashed;
        }

        .dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background-color: #22c55e;
            flex-shrink: 0;
        }

        .dot.off {
            background-color: #52525b;
        }

        .form-grid {
            display: grid;
            grid-template-columns: 1fr;
            gap: 12px;
        }

        @media (min-width: 600px) {
            .form-grid {
                grid-template-columns: 1.4fr 1fr;
            }
        }

        .field {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }

        .field-label {
            font-size: 11px;
            color: #a1a1aa;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .field-input {
            width: 100%;
            height: 38px;
            background-color: #000000;
            border: 1px solid #262626;
            border-radius: 8px;
            padding: 0 12px;
            font-size: 13px;
            color: #ffffff;
            outline: none;
            transition: border-color 150ms ease;
        }

        .field-input:focus {
            border-color: #ffffff;
        }

        .vm-picker {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }

        .vm-option {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            background-color: #000000;
            border: 1px solid #222222;
            border-radius: 999px;
            padding: 6px 12px;
            font-size: 12px;
            color: #d4d4d8;
            cursor: pointer;
            user-select: none;
            transition: all 150ms ease;
        }

        .vm-option:hover {
            border-color: #404040;
        }

        .vm-option input {
            accent-color: #ffffff;
            cursor: pointer;
        }

        .vm-option.checked {
            background-color: #111111;
            border-color: #ffffff;
            color: #ffffff;
            font-weight: 600;
        }

        .picker-links {
            display: inline-flex;
            gap: 10px;
            font-size: 10px;
            text-transform: none;
            letter-spacing: 0;
        }

        .picker-link-btn {
            background: none;
            border: none;
            color: #38bdf8;
            cursor: pointer;
            font-size: 11px;
            font-weight: 600;
            padding: 0;
            font-family: inherit;
        }

        .picker-link-btn:hover {
            text-decoration: underline;
        }

        .empty-state {
            text-align: center;
            padding: 20px 12px;
            color: #52525b;
            font-size: 12px;
            background-color: #020202;
            border: 1px dashed #1f1f1f;
            border-radius: 10px;
        }

        .modal-overlay {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.85);
            backdrop-filter: blur(8px);
            display: flex;
            justify-content: center;
            align-items: center;
            padding: 20px;
            z-index: 9999;
            opacity: 0;
            pointer-events: none;
            transition: opacity 160ms ease;
        }

        .modal-overlay.open {
            opacity: 1;
            pointer-events: auto;
        }

        .modal-card {
            background-color: #080808;
            border: 1px solid #1f1f1f;
            border-radius: 16px;
            width: 100%;
            max-width: 560px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 14px;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.95);
        }

        .modal-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .modal-close {
            background: transparent;
            border: none;
            color: #71717a;
            font-size: 22px;
            line-height: 1;
            cursor: pointer;
            padding: 2px 6px;
        }

        .modal-close:hover {
            color: #ffffff;
        }

        .modal-footer {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            margin-top: 4px;
        }
    </style>
</head>
<body>
    <main class="container">
        <header class="top-bar">
            <div class="brand-cluster">
                <img class="brand-logo" src="/logo.png" alt="Logo" />
                <div>
                    <h1 class="brand-title">Alert Email Routing</h1>
                    <div class="brand-sub" id="rateLimitSub">Separate email per recipient &bull; Full VM &amp; container alerts</div>
                </div>
            </div>
            <div class="header-actions">
                <a href="/" class="btn-link">&larr; Dashboard</a>
                <a href="/logout" class="btn-link">Sign Out</a>
            </div>
        </header>

        <div class="banner warn" id="smtpBanner">
            SMTP alerts are currently disabled on the server. Add <code>ALERTS_ENABLED=true</code> and SMTP vars in <code>.env</code> to send emails.
        </div>
        <div class="banner" id="toastBanner"></div>

        <!-- Locked Primary Owner Recipients -->
        <section class="card">
            <div class="card-head">
                <div>
                    <div class="card-eyebrow">Protected &bull; From .env (ALERT_TO)</div>
                    <h2 class="card-title">Primary Owner Email</h2>
                </div>
                <span class="card-meta">Receives all VMs including future VMs</span>
            </div>
            <div id="lockedList" style="display:flex;flex-direction:column;gap:10px;">
                <div class="empty-state">Loading...</div>
            </div>
        </section>

        <!-- Add Recipient Form -->
        <section class="card">
            <div class="card-head">
                <div>
                    <div class="card-eyebrow">Add New</div>
                    <h2 class="card-title">Add Recipient</h2>
                </div>
                <span class="card-meta" id="quotaMeta">--</span>
            </div>

            <form id="addForm" style="display:flex;flex-direction:column;gap:14px;">
                <div class="form-grid">
                    <div class="field">
                        <label class="field-label" for="addEmail">Email Address</label>
                        <input class="field-input" id="addEmail" type="email" placeholder="teammate@example.com" required />
                    </div>
                    <div class="field">
                        <label class="field-label" for="addLabel">Label (optional)</label>
                        <input class="field-input" id="addLabel" type="text" placeholder="e.g. Ops / Client" maxlength="60" />
                    </div>
                </div>

                <div class="field">
                    <div class="field-label">
                        <span>Select VMs to Notify</span>
                        <span class="picker-links">
                            <button type="button" class="picker-link-btn" id="btnAddSelectAll">Select All</button>
                            <button type="button" class="picker-link-btn" id="btnAddClearAll">Clear</button>
                        </span>
                    </div>
                    <div class="vm-picker" id="addVmPicker"></div>
                </div>

                <div>
                    <button type="submit" class="btn-primary" id="btnAddSubmit">Add Recipient</button>
                </div>
            </form>
        </section>

        <!-- Custom Recipients List -->
        <section class="card">
            <div class="card-head">
                <div>
                    <div class="card-eyebrow">Configured Routing Rules</div>
                    <h2 class="card-title">Additional Recipients</h2>
                </div>
                <span class="card-meta" id="customCountMeta">0 configured</span>
            </div>
            <div id="customList" style="display:flex;flex-direction:column;gap:10px;">
                <div class="empty-state">Loading...</div>
            </div>
        </section>
    </main>

    <!-- Edit Modal -->
    <div class="modal-overlay" id="editModal" aria-hidden="true">
        <div class="modal-card" role="dialog" aria-labelledby="editModalTitle">
            <div class="modal-header">
                <h2 class="card-title" id="editModalTitle">Edit Recipient</h2>
                <button type="button" class="modal-close" id="btnCloseEdit">&times;</button>
            </div>
            <form id="editForm" style="display:flex;flex-direction:column;gap:14px;">
                <input type="hidden" id="editId" />
                <div class="field">
                    <label class="field-label" for="editEmail">Email Address</label>
                    <input class="field-input" id="editEmail" type="email" required />
                </div>
                <div class="field">
                    <label class="field-label" for="editLabel">Label (optional)</label>
                    <input class="field-input" id="editLabel" type="text" maxlength="60" />
                </div>
                <div class="field">
                    <div class="field-label">
                        <span>Select VMs to Notify</span>
                        <span class="picker-links">
                            <button type="button" class="picker-link-btn" id="btnEditSelectAll">Select All</button>
                            <button type="button" class="picker-link-btn" id="btnEditClearAll">Clear</button>
                        </span>
                    </div>
                    <div class="vm-picker" id="editVmPicker"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-link" id="btnCancelEdit">Cancel</button>
                    <button type="submit" class="btn-primary" id="btnSaveEdit">Save Changes</button>
                </div>
            </form>
        </div>
    </div>

    <script>
        let state = {
            locked: [],
            custom: [],
            availableVms: [],
            alertsEnabled: false,
            maxEmailsPerHour: 10,
            maxCustomRecipients: 25
        };

        let toastTimer = null;

        function escapeHtml(val) {
            return String(val == null ? '' : val)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function showToast(msg, type = 'ok') {
            const el = document.getElementById('toastBanner');
            if (!el) return;
            el.className = 'banner show ' + type;
            el.innerText = msg;
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => {
                el.classList.remove('show');
            }, 4500);
        }

        function mergeVmsWithSaved(savedVms) {
            const map = new Map();
            (state.availableVms || []).forEach(vm => {
                map.set(vm.id, { ...vm, known: true });
            });
            (savedVms || []).forEach(vm => {
                const exists = Array.from(map.values()).some(
                    a => a.id === vm.id || (a.slug && a.slug === vm.slug)
                );
                if (!exists) {
                    map.set(vm.id, {
                        id: vm.id,
                        slug: vm.slug,
                        name: vm.name || vm.id,
                        isOnline: false,
                        known: false
                    });
                }
            });
            return Array.from(map.values());
        }

        function isVmSelected(vm, selectedList) {
            return (selectedList || []).some(
                s => s.id === vm.id || (s.slug && vm.slug && s.slug === vm.slug)
            );
        }

        function renderVmPicker(containerId, selectedVms = [], includeSaved = []) {
            const container = document.getElementById(containerId);
            if (!container) return;
            const options = mergeVmsWithSaved(includeSaved);
            if (options.length === 0) {
                container.innerHTML = '<div class="empty-state" style="width:100%;">No VMs detected yet.</div>';
                return;
            }
            container.innerHTML = options.map(vm => {
                const checked = isVmSelected(vm, selectedVms);
                const payload = escapeHtml(JSON.stringify({ id: vm.id, slug: vm.slug || vm.id, name: vm.name || vm.id }));
                const dotCls = vm.isOnline ? 'dot' : 'dot off';
                const extra = vm.known ? '' : ' (unseen)';
                return '<label class="vm-option' + (checked ? ' checked' : '') + '">' +
                    '<input type="checkbox" value="' + payload + '"' + (checked ? ' checked' : '') + ' />' +
                    '<span class="' + dotCls + '"></span>' +
                    '<span>' + escapeHtml((vm.name || vm.id) + extra) + '</span>' +
                '</label>';
            }).join('');

            container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                cb.addEventListener('change', () => {
                    cb.closest('.vm-option')?.classList.toggle('checked', cb.checked);
                });
            });
        }

        function getSelectedVms(containerId) {
            const container = document.getElementById(containerId);
            if (!container) return [];
            const selected = [];
            container.querySelectorAll('input[type="checkbox"]:checked').forEach(cb => {
                try {
                    selected.push(JSON.parse(cb.value));
                } catch {}
            });
            return selected;
        }

        function setAllVms(containerId, checked) {
            const container = document.getElementById(containerId);
            if (!container) return;
            container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                cb.checked = checked;
                cb.closest('.vm-option')?.classList.toggle('checked', checked);
            });
        }

        function renderLocked() {
            const container = document.getElementById('lockedList');
            if (!container) return;
            if (!state.locked.length) {
                container.innerHTML = '<div class="empty-state">No ALERT_TO email configured in .env yet.</div>';
                return;
            }
            container.innerHTML = state.locked.map(r => (
                '<div class="recipient-row locked">' +
                    '<div class="recipient-top">' +
                        '<div class="recipient-identity">' +
                            '<span class="recipient-email">' + escapeHtml(r.email) + '</span>' +
                            '<span class="recipient-label">Primary Owner &bull; Cannot be edited or removed here</span>' +
                        '</div>' +
                        '<div class="recipient-actions">' +
                            '<button type="button" class="btn-link btn-sm" data-test-id="' + escapeHtml(r.id) + '">Send Test</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="chips">' +
                        '<span class="chip locked">Locked</span>' +
                        '<span class="chip active">All VMs (incl. future VMs)</span>' +
                    '</div>' +
                '</div>'
            )).join('');
        }

        function renderCustom() {
            const container = document.getElementById('customList');
            const countMeta = document.getElementById('customCountMeta');
            if (!container) return;
            if (countMeta) countMeta.innerText = state.custom.length + ' configured';

            if (!state.custom.length) {
                container.innerHTML = '<div class="empty-state">No additional recipients configured yet. Use the form above to add one.</div>';
                return;
            }

            container.innerHTML = state.custom.map(r => {
                const statusChip = r.enabled
                    ? '<span class="chip active">Active</span>'
                    : '<span class="chip paused">Paused</span>';
                const vmChips = (r.vms || []).map(vm => {
                    const live = state.availableVms.find(a => a.id === vm.id || (a.slug && a.slug === vm.slug));
                    const cls = live ? (live.isOnline ? 'chip' : 'chip offline') : 'chip offline';
                    const dot = live && live.isOnline ? 'dot' : 'dot off';
                    const suffix = live ? (live.isOnline ? '' : ' (offline)') : ' (unseen)';
                    return '<span class="' + cls + '"><span class="' + dot + '"></span>' + escapeHtml((live?.name || vm.name || vm.id) + suffix) + '</span>';
                }).join('');

                return '<div class="recipient-row' + (r.enabled ? '' : ' paused') + '">' +
                    '<div class="recipient-top">' +
                        '<div class="recipient-identity">' +
                            '<span class="recipient-email">' + escapeHtml(r.email) + '</span>' +
                            '<span class="recipient-label">' + escapeHtml(r.label || 'Additional Recipient') + '</span>' +
                        '</div>' +
                        '<div class="recipient-actions">' +
                            '<button type="button" class="btn-link btn-sm" data-toggle-id="' + escapeHtml(r.id) + '">' + (r.enabled ? 'Pause' : 'Resume') + '</button>' +
                            '<button type="button" class="btn-link btn-sm" data-edit-id="' + escapeHtml(r.id) + '">Edit</button>' +
                            '<button type="button" class="btn-link btn-sm" data-test-id="' + escapeHtml(r.id) + '">Test</button>' +
                            '<button type="button" class="btn-danger" data-delete-id="' + escapeHtml(r.id) + '">Delete</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="chips">' + statusChip + vmChips + '</div>' +
                '</div>';
            }).join('');
        }

        function renderAll() {
            const smtpBanner = document.getElementById('smtpBanner');
            if (smtpBanner) smtpBanner.classList.toggle('show', !state.alertsEnabled);

            const rateSub = document.getElementById('rateLimitSub');
            if (rateSub) {
                rateSub.innerText = 'Separate email per recipient • ' + state.maxEmailsPerHour + ' emails/hr limit per recipient • Full VM & container alerts';
            }
            const quotaMeta = document.getElementById('quotaMeta');
            if (quotaMeta) {
                quotaMeta.innerText = state.custom.length + ' / ' + state.maxCustomRecipients + ' slots used';
            }

            renderLocked();
            renderCustom();

            // Preserve any currently checked VMs in the Add form during refreshes
            const currentChecked = getSelectedVms('addVmPicker');
            renderVmPicker('addVmPicker', currentChecked, []);
        }

        async function loadData() {
            try {
                const res = await fetch('/api/alerts/recipients');
                if (res.status === 401 || res.redirected) {
                    window.location.href = '/login';
                    return;
                }
                if (!res.ok) {
                    showToast('Failed to load recipient settings.', 'err');
                    return;
                }
                state = await res.json();
                renderAll();
            } catch (e) {
                showToast('Network error loading recipients.', 'err');
            }
        }

        function openEditModal(id) {
            const r = state.custom.find(item => item.id === id);
            if (!r) return;
            document.getElementById('editId').value = r.id;
            document.getElementById('editEmail').value = r.email;
            document.getElementById('editLabel').value = r.label || '';
            renderVmPicker('editVmPicker', r.vms || [], r.vms || []);
            const modal = document.getElementById('editModal');
            modal.classList.add('open');
            modal.setAttribute('aria-hidden', 'false');
        }

        function closeEditModal() {
            const modal = document.getElementById('editModal');
            modal.classList.remove('open');
            modal.setAttribute('aria-hidden', 'true');
        }

        document.getElementById('btnAddSelectAll').addEventListener('click', () => setAllVms('addVmPicker', true));
        document.getElementById('btnAddClearAll').addEventListener('click', () => setAllVms('addVmPicker', false));
        document.getElementById('btnEditSelectAll').addEventListener('click', () => setAllVms('editVmPicker', true));
        document.getElementById('btnEditClearAll').addEventListener('click', () => setAllVms('editVmPicker', false));
        document.getElementById('btnCloseEdit').addEventListener('click', closeEditModal);
        document.getElementById('btnCancelEdit').addEventListener('click', closeEditModal);
        document.getElementById('editModal').addEventListener('click', (e) => {
            if (e.target.id === 'editModal') closeEditModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeEditModal();
        });

        document.getElementById('addForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = document.getElementById('addEmail').value.trim();
            const label = document.getElementById('addLabel').value.trim();
            const vms = getSelectedVms('addVmPicker');
            if (!vms.length) {
                showToast('Please select at least one VM.', 'err');
                return;
            }
            const btn = document.getElementById('btnAddSubmit');
            btn.disabled = true;
            try {
                const res = await fetch('/api/alerts/recipients', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, label, enabled: true, vms })
                });
                const data = await res.json();
                if (!res.ok) {
                    showToast(data.error || 'Could not add recipient.', 'err');
                    return;
                }
                document.getElementById('addEmail').value = '';
                document.getElementById('addLabel').value = '';
                setAllVms('addVmPicker', false);
                showToast('Added ' + data.recipient.email + ' successfully.', 'ok');
                await loadData();
            } catch {
                showToast('Network error adding recipient.', 'err');
            } finally {
                btn.disabled = false;
            }
        });

        document.getElementById('editForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const id = document.getElementById('editId').value;
            const email = document.getElementById('editEmail').value.trim();
            const label = document.getElementById('editLabel').value.trim();
            const vms = getSelectedVms('editVmPicker');
            if (!vms.length) {
                showToast('Please select at least one VM.', 'err');
                return;
            }
            const btn = document.getElementById('btnSaveEdit');
            btn.disabled = true;
            try {
                const res = await fetch('/api/alerts/recipients/' + encodeURIComponent(id), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, label, vms })
                });
                const data = await res.json();
                if (!res.ok) {
                    showToast(data.error || 'Could not update recipient.', 'err');
                    return;
                }
                closeEditModal();
                showToast('Updated ' + data.recipient.email + '.', 'ok');
                await loadData();
            } catch {
                showToast('Network error updating recipient.', 'err');
            } finally {
                btn.disabled = false;
            }
        });

        async function handleActionClick(e) {
            const testBtn = e.target.closest('button[data-test-id]');
            if (testBtn) {
                const id = testBtn.dataset.testId;
                testBtn.disabled = true;
                try {
                    const res = await fetch('/api/alerts/test', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ recipientId: id })
                    });
                    const data = await res.json();
                    if (res.ok && data.sent) {
                        showToast('Test email sent to ' + ((data.sentTo || []).join(', ') || 'recipient') + '.', 'ok');
                    } else {
                        showToast(data.error || data.reason || 'Test email failed.', 'err');
                    }
                } catch {
                    showToast('Network error sending test email.', 'err');
                } finally {
                    testBtn.disabled = false;
                }
                return;
            }

            const editBtn = e.target.closest('button[data-edit-id]');
            if (editBtn) {
                openEditModal(editBtn.dataset.editId);
                return;
            }

            const toggleBtn = e.target.closest('button[data-toggle-id]');
            if (toggleBtn) {
                const id = toggleBtn.dataset.toggleId;
                const r = state.custom.find(item => item.id === id);
                if (!r) return;
                toggleBtn.disabled = true;
                try {
                    const res = await fetch('/api/alerts/recipients/' + encodeURIComponent(id), {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ enabled: !r.enabled })
                    });
                    const data = await res.json();
                    if (!res.ok) {
                        showToast(data.error || 'Could not update status.', 'err');
                        return;
                    }
                    showToast((data.recipient.enabled ? 'Resumed ' : 'Paused ') + data.recipient.email + '.', 'ok');
                    await loadData();
                } catch {
                    showToast('Network error updating status.', 'err');
                } finally {
                    toggleBtn.disabled = false;
                }
                return;
            }

            const delBtn = e.target.closest('button[data-delete-id]');
            if (delBtn) {
                const id = delBtn.dataset.deleteId;
                const r = state.custom.find(item => item.id === id);
                if (!r) return;
                if (!window.confirm('Remove alerts for ' + r.email + '?')) return;
                delBtn.disabled = true;
                try {
                    const res = await fetch('/api/alerts/recipients/' + encodeURIComponent(id), {
                        method: 'DELETE'
                    });
                    const data = await res.json();
                    if (!res.ok) {
                        showToast(data.error || 'Could not delete recipient.', 'err');
                        return;
                    }
                    showToast('Removed ' + r.email + '.', 'ok');
                    await loadData();
                } catch {
                    showToast('Network error deleting recipient.', 'err');
                } finally {
                    delBtn.disabled = false;
                }
            }
        }

        document.getElementById('lockedList').addEventListener('click', handleActionClick);
        document.getElementById('customList').addEventListener('click', handleActionClick);

        loadData();
    </script>
</body>
</html>`;
}

module.exports = { renderAlphaPage };
