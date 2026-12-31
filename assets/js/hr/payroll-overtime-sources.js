'use strict';

document.addEventListener('DOMContentLoaded', () => {
    const byId = id => document.getElementById(id);

    const type = byId('paymentType');
    const employee = byId('employeeId');
    const paymentPeriod = byId('paymentPeriod');
    const sourceMonth = byId('overtimeSourceMonth');
    const section = byId('overtimeSourceSection');
    const total = byId('overtimeSourceTotal');
    const status = byId('overtimeSourceStatus');
    const list = byId('overtimeSourceList');
    const refresh = byId('loadOvertimeSources');

    if ([
        type, employee, paymentPeriod, sourceMonth,
        section, total, status, list, refresh
    ].some(element => !element)) {
        return;
    }

    let controller = null;
    let version = 0;
    let timer = null;

    function clear() {
        version++;

        if (controller) controller.abort();

        controller = null;
        list.replaceChildren();
        total.value = 'RM 0.00';
        status.textContent = '';
    }

    function renderClaim(claim) {
        const row = document.createElement('div');

        row.style.padding = '12px 0';
        row.style.borderBottom = '1px solid #ddd';

        const heading = document.createElement('strong');

        heading.textContent =
            `OT #${claim.id} | ${claim.ot_date}`;

        const details = document.createElement('p');

        details.textContent =
            `${claim.ot_hours} hours | ` +
            `RM ${claim.source_amount} | Approved`;

        const breakdown = document.createElement('p');

        breakdown.className = 'helper-text';

        breakdown.textContent =
            `OT allowance: RM ${claim.ot_allowance} | ` +
            `Night allowance: ${
                Number(claim.night_allowance) ? 'Yes' : 'No'
            } | Meal allowance: ${
                Number(claim.meal_allowance) ? 'Yes' : 'No'
            }`;

        const warning = document.createElement('p');

        warning.className = 'helper-text';

        warning.textContent =
            claim.review_reason ||
            'Classification review required.';

        row.append(
            heading, details, breakdown, warning
        );

        list.appendChild(row);
    }

    async function load() {
        clear();

        section.hidden = type.value !== 'Overtime';

        if (section.hidden) return;

        const id = employee.value.trim();
        const month = sourceMonth.value;

        if (!id || !month) {
            status.textContent =
                'Enter an employee ID and source month.';
            return;
        }

        const requestVersion = version;

        controller = new AbortController();

        status.textContent =
            'Loading approved overtime claims...';

        try {
            const response = await fetch(
                '/api/hr/payroll-overtime-sources/' +
                encodeURIComponent(id) + '/' +
                encodeURIComponent(month),
                {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    signal: controller.signal
                }
            );

            const result = await response.json();

            if (requestVersion !== version) return;

            if (!response.ok || !result.success) {
                throw new Error(
                    result.message ||
                    'Unable to retrieve overtime claims.'
                );
            }

            const data = result.data;

            if (
                String(data.employee_id).toUpperCase() !==
                id.toUpperCase() ||
                data.source_period !== month ||
                !Array.isArray(data.claims)
            ) {
                throw new Error('Overtime source mismatch.');
            }

            total.value = `RM ${data.total_claim_amount}`;

            status.textContent = data.claim_count
                ? `${data.claim_count} approved claim(s). ` +
                  `Cutoff: ${data.cutoff_date}.`
                : 'No available approved overtime claims.';

            data.claims.forEach(renderClaim);

        } catch (error) {
            if (
                error.name === 'AbortError' ||
                requestVersion !== version
            ) {
                return;
            }

            status.textContent = error.message;
        }
    }

    function schedule() {
        clearTimeout(timer);
        clear();

        section.hidden = type.value !== 'Overtime';

        if (section.hidden) return;

        timer = setTimeout(load, 400);
    }

    type.addEventListener('change', () => {
        if (!sourceMonth.value) {
            sourceMonth.value = paymentPeriod.value;
        }

        schedule();
    });

    employee.addEventListener('input', schedule);
    sourceMonth.addEventListener('change', schedule);

    paymentPeriod.addEventListener('change', () => {
        if (!sourceMonth.value) {
            sourceMonth.value = paymentPeriod.value;
        }

        schedule();
    });

    refresh.addEventListener('click', () => {
        clearTimeout(timer);
        load();
    });

    section.hidden = type.value !== 'Overtime';
});