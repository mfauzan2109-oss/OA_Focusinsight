'use strict';

document.addEventListener('DOMContentLoaded', () => {
    const $ = id => document.getElementById(id);

    let records = [];
    let selected = null;
    let processing = false;
    let detailVersion = 0;
    let leavingFinance = false;

    const dialog = $('paymentDialog');

    const money = value => {
        if (value === null || value === undefined || value === '') {
            return '—';
        }

        const number = Number(value);

        return Number.isFinite(number)
            ? number.toLocaleString('en-MY', {
                style: 'currency',
                currency: 'MYR'
            })
            : '—';
    };

    const formatDate = value => {
        if (!value) return '—';

        const date = new Date(value);

        return Number.isFinite(date.getTime())
            ? date.toLocaleDateString('en-GB', {
                timeZone: 'Asia/Kuala_Lumpur'
            })
            : '—';
    };

    const formatTime = value => {
        if (!value) return '—';

        const date = new Date(value);

        return Number.isFinite(date.getTime())
            ? date.toLocaleString('en-GB', {
                timeZone: 'Asia/Kuala_Lumpur',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: true
            })
            : '—';
    };

    const today = () => new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kuala_Lumpur',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());

    const requestCode = id =>
        `REQ-PAYROLL-PAYMENT-${id}`;

    function showMessage(id, message, type = '') {
        const element = $(id);

        element.textContent = message;
        element.className = type;
        element.hidden = !message;
    }

    function leaveFinance(status) {
        if (leavingFinance) return;
        leavingFinance = true;

        // Remove displayed data immediately, even if navigation is slow.
        document.body.hidden = true;
        $('financeContent').hidden = true;
        detailVersion++;
        records = [];
        selected = null;
        if (dialog.open) dialog.close();
        $('payrollTableBody').replaceChildren();
        renderMetrics();

        if (status === 401) sessionStorage.clear();
        location.replace(status === 401 ? '/index.html' : '/dashboard.html');
    }

    async function api(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            credentials: 'same-origin',
            cache: 'no-store'
        });

        // Authorization failures may arrive without a JSON body.
        if (response.status === 401 ||
            (response.status === 403 && url.startsWith('/api/finance/'))) {
            leaveFinance(response.status);
            throw new Error('Payroll access ended.');
        }

        const result = await response.json();
        if (leavingFinance) throw new Error('Payroll access ended.');

        if (!response.ok || !result?.success) {
            const error = new Error(
                result?.message || 'Request failed.'
            );

            error.status = response.status;
            throw error;
        }

        return result;
    }

    function renderFields(id, fields) {
        const container = $(id);
        container.replaceChildren();

        fields.forEach(([label, value]) => {
            const wrapper = document.createElement('div');
            const term = document.createElement('dt');
            const description = document.createElement('dd');

            term.textContent = label;
            description.textContent =
                value === null || value === undefined || value === ''
                    ? '—' : String(value);

            wrapper.append(term, description);
            container.append(wrapper);
        });
    }

    function renderMetrics() {
        const paid = records.filter(
            record => record.payment_status === 'Paid'
        );

        $('unpaidCount').textContent = records.filter(
            record => record.payment_status === 'Unpaid'
        ).length;

        $('paidCount').textContent = paid.length;

        const total = paid.reduce(
            (sum, record) => sum + (Number(record.net_pay) || 0),
            0
        );

        $('totalPaid').textContent = money(total);
    }

    function renderTable() {
        const tbody = $('payrollTableBody');
        const query = $('searchInput').value.trim().toLowerCase();
        const status = $('statusFilter').value;

        const filtered = records.filter(record => {
            const matchesStatus =
                status === 'all' || record.payment_status === status;

            const searchable = [
                requestCode(record.id),
                record.employee_id,
                record.payee_name,
                record.payment_type,
                record.payment_period,
                record.payment_reference
            ].join(' ').toLowerCase();

            return matchesStatus && searchable.includes(query);
        });

        tbody.replaceChildren();

        if (!filtered.length) {
            const row = tbody.insertRow();
            const cell = row.insertCell();

            cell.colSpan = 7;
            cell.textContent = 'No matching Payroll requests.';
            return;
        }

        filtered.forEach(record => {
            const row = tbody.insertRow();

            [
                requestCode(record.id),
                record.payee_name,
                record.payment_type,
                record.payment_period,
                money(record.net_pay)
            ].forEach(value => {
                row.insertCell().textContent = value || '—';
            });

            const statusCell = row.insertCell();
            const badge = document.createElement('span');

            badge.className = 'status-badge ' +
                (record.payment_status === 'Paid' ? 'paid' : 'unpaid');

            badge.textContent = record.payment_status;
            statusCell.append(badge);

            const actionCell = row.insertCell();
            const button = document.createElement('button');

            button.type = 'button';
            button.className = 'secondary-button';

            button.textContent = record.payment_status === 'Paid'
                ? 'View' : 'Process';

            button.addEventListener('click', () => {
                openDetails(record.id);
            });

            actionCell.append(button);
        });
    }

    async function loadRecords() {
        $('refreshButton').disabled = true;

        try {
            const result = await api('/api/finance/payroll', {
                signal: AbortSignal.timeout(15000)
            });

            if (!Array.isArray(result.data) || result.data.some(row =>
                !row || !Number.isSafeInteger(Number(row.id)) || Number(row.id) <= 0 ||
                row.status !== 'Approved' ||
                !['Paid', 'Unpaid'].includes(row.payment_status)
            )) {
                throw new Error('Invalid Payroll response.');
            }

            records = result.data;
            renderMetrics();
            renderTable();
            showMessage('pageMessage', '');
            $('financeContent').hidden = false;
            $('financeLoadingScreen').style.display = 'none';

        } finally {
            $('refreshButton').disabled = false;
        }
    }

    function renderTimeline(steps) {
        const container = $('approvalTimeline');
        container.replaceChildren();

        (steps || []).forEach(step => {
            const item = document.createElement('div');
            const heading = document.createElement('strong');
            const actor = document.createElement('p');
            const remarks = document.createElement('p');

            item.className = 'timeline-item';

            heading.textContent =
                `${step.step_order}. ${step.step_label} — ${step.status}`;

            actor.textContent =
                `${step.acted_by || '—'} | ${formatTime(step.acted_at)}`;

            remarks.textContent = step.remarks || '';

            item.append(heading, actor, remarks);
            container.append(item);
        });
    }

    function renderDetails(record) {
        selected = record;

        $('detailTitle').textContent = requestCode(record.id);

        renderFields('payrollDetails', [
            ['Requester ID', record.requested_by],
            ['Requester Position', record.requester_position],
            ['Request Date', formatDate(record.request_date)],
            ['Employee Name', record.payee_name],
            ['Employee ID', record.employee_id],
            ['Payment Type', record.payment_type],
            ['Classification', record.classification || 'Legacy record'],
            ['Payment Period', record.payment_period],
            ['Gross Amount', money(record.gross_amount)],
            ['EPF', money(record.epf_amount)],
            ['SOCSO', money(record.socso_amount)],
            ['EIS', money(record.eis_amount)],
            ['SKBBK', record.skbbk_amount == null ? 'N/A' : money(record.skbbk_amount)],
            ['Tax', money(record.tax_amount)],
            ['Net Pay', money(record.net_pay)],
            ['Requested Payment Date', formatDate(record.requested_payment_date)],
            ['Cost Center', record.cost_center],
            ['Payment Description', record.payment_description],
            ['Remarks', record.remarks],
            ['Approval Status', record.status],
            ['Payment Status', record.payment_status]
        ]);

        renderFields('bankDetails', [
            ['Bank Name', record.bank_name],
            ['Bank Account Number', record.bank_account_number]
        ]);

        const documentContainer = $('supportingDocument');
        documentContainer.replaceChildren();

        const documentLink = document.createElement('a');

        documentLink.href =
            `/api/payroll-payment/${encodeURIComponent(record.id)}/document`;

        documentLink.textContent = 'Download Supporting Document';
        documentLink.className = 'secondary-button';
        documentLink.download = '';

        documentContainer.append(documentLink);

        renderTimeline(record.approval_steps);

        const paid = record.payment_status === 'Paid';

        $('paymentAuditSection').hidden = !paid;

        renderFields('paymentAudit', paid ? [
            ['Paid By', record.paid_by],
            ['Recorded At', formatTime(record.paid_at)],
            ['Actual Payment Date', formatDate(record.actual_payment_date)],
            ['Payment Reference', record.payment_reference],
            ['Payment Remarks', record.payment_remarks]
        ] : []);

        const canPay =
            record.status === 'Approved' &&
            record.payment_status === 'Unpaid' &&
            record.can_pay === true;

        $('paymentForm').reset();
        $('paymentForm').hidden = !canPay;
        $('actualPaymentDate').max = today();
        $('actualPaymentDate').value = today();
        $('confirmPaymentButton').disabled = !canPay || processing;
    }

    async function openDetails(id) {
        if (processing) return;

        const version = ++detailVersion;

        try {
            showMessage('pageMessage', '');

            const result = await api(
                `/api/finance/payroll/${encodeURIComponent(id)}`
            );

            if (version !== detailVersion) return;

            showMessage('detailMessage', '');
            renderDetails(result.data);

            if (!dialog.open) dialog.showModal();

        } catch (error) {
            if (version === detailVersion) {
                showMessage('pageMessage', error.message, 'error');
            }
        }
    }

    $('paymentForm').addEventListener('submit', async event => {
        event.preventDefault();

        if (
            processing ||
            !selected ||
            selected.status !== 'Approved' ||
            selected.payment_status !== 'Unpaid' ||
            selected.can_pay !== true
        ) return;

        const id = selected.id;

        const body = {
            actual_payment_date: $('actualPaymentDate').value,
            payment_reference: $('paymentReference').value.trim(),
            payment_remarks: $('paymentRemarks').value.trim()
        };

        if (!body.actual_payment_date || !body.payment_reference) {
            showMessage(
                'detailMessage',
                'Payment date and reference are required.',
                'error'
            );
            return;
        }

        if (!window.confirm(
            `Confirm completed payment for ${requestCode(id)}? ` +
            'This records the payment and cannot be undone here.'
        )) return;

        processing = true;
        $('confirmPaymentButton').disabled = true;
        $('closeDialogButton').disabled = true;

        let paymentConfirmed = false;

        try {
            await api(
                `/api/finance/payroll/${encodeURIComponent(id)}/pay`,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(body)
                }
            );

            paymentConfirmed = true;
            selected.can_pay = false;
            $('paymentForm').hidden = true;

            const updated = await api(
                `/api/finance/payroll/${encodeURIComponent(id)}`
            );

            renderDetails(updated.data);
            await loadRecords();

            showMessage(
                'detailMessage',
                'Payment confirmed successfully.',
                'success'
            );

        } catch (error) {
            if (leavingFinance) return;
            selected.can_pay = false;
            $('paymentForm').hidden = true;

            showMessage(
                'detailMessage',
                paymentConfirmed
                    ? 'Payment recorded. Refresh to view the updated details.'
                    : `${error.message} Close and reopen the request to verify its current status.`,
                'error'
            );

        } finally {
            processing = false;
            $('closeDialogButton').disabled = false;
            $('confirmPaymentButton').disabled = true;
        }
    });

    $('closeDialogButton').addEventListener('click', () => {
        if (!processing) dialog.close();
    });

    dialog.addEventListener('cancel', event => {
        if (processing) event.preventDefault();
    });

    dialog.addEventListener('close', () => {
        detailVersion++;
        selected = null;
        $('paymentForm').reset();
        $('paymentForm').hidden = true;

        [
            'payrollDetails',
            'bankDetails',
            'supportingDocument',
            'approvalTimeline',
            'paymentAudit'
        ].forEach(id => $(id).replaceChildren());
    });

    $('searchInput').addEventListener('input', renderTable);
    $('statusFilter').addEventListener('change', renderTable);

    $('refreshButton').addEventListener('click', () => {
        loadRecords().catch(error => {
            if (leavingFinance) return;
            showMessage('pageMessage', error.message, 'error');
        });
    });

    $('logoutButton').addEventListener('click', async () => {
        try {
            await api('/api/logout', { method: 'POST' });
            sessionStorage.clear();
            location.replace('/index.html');
        } catch (error) {
            if (!leavingFinance) alert('Sign out failed. Please try again.');
        }
    });

    async function initialize() {
        const role = window.OARoleAccess.getRoleAccess();

        if (!sessionStorage.getItem('userId')) {
            location.replace('/index.html');
            return;
        }

        if (!role.isFinance) {
            location.replace('/dashboard.html');
            return;
        }

        $('sidebarName').textContent =
            sessionStorage.getItem('username') ||
            sessionStorage.getItem('userId');

        $('sidebarMeta').textContent =
            `${sessionStorage.getItem('userId')} · Finance`;

        document.body.hidden = false;

        try {
            await loadRecords();
        } catch (error) {
            if (leavingFinance) return;

            $('financeContent').hidden = true;
            $('financeLoadingTitle').textContent = 'Unable to load Payroll';
            $('financeLoadingMessage').textContent =
                'Please check your connection and try again.';
            $('financeLoadingActions').hidden = false;
        }
    }

    initialize();
});