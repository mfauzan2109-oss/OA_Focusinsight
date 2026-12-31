'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

function invalid(message) {
    const error = new Error(message);
    error.status = 409;
    error.code = 'PAYROLL_YTD_INVALID';
    throw error;
}

function toCents(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{1,10}(\.\d{1,2})?$/.test(value)
    ) {
        invalid('Invalid historical payroll amount.');
    }

    const [whole, fraction = ''] = value.split('.');

    const cents =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (!Number.isSafeInteger(cents)) {
        invalid('Historical amount overflow.');
    }

    return cents;
}

function validatePeriod(employeeId, year, month) {
    getPcbConfiguration(year);

    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.length > 20
    ) {
        invalid('Invalid employee ID.');
    }

    if (
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
    ) {
        invalid('Invalid payroll month.');
    }

    return {
        start: `${year}-01`,
        end: `${year}-${String(month).padStart(2, '0')}`
    };
}

function aggregateYtdHistory(
    employeeId,
    year,
    month,
    rows
) {
    const period = validatePeriod(
        employeeId, year, month
    );

    if (!Array.isArray(rows)) {
        invalid('Invalid historical payroll records.');
    }

    const totals = {
        previousRemunerationCents: 0,
        previousEpfCents: 0,
        previousPcbCents: 0
    };

    const paymentIds = new Set();
    const snapshotIds = new Set();
    const includedMonths = new Set();

    for (const row of rows) {
        if (!row || typeof row !== 'object') {
            invalid('Invalid historical record.');
        }

        if (row.employee_id !== employeeId) {
            invalid('Historical employee mismatch.');
        }

        if (
            typeof row.payment_period !== 'string' ||
            !/^\d{4}-(0[1-9]|1[0-2])$/.test(
                row.payment_period
            ) ||
            row.payment_period < period.start ||
            row.payment_period >= period.end
        ) {
            invalid('Historical period mismatch.');
        }

        if (
            !Number.isSafeInteger(row.payment_id) ||
            row.payment_id <= 0 ||
            paymentIds.has(row.payment_id)
        ) {
            invalid('Invalid or duplicate payment ID.');
        }

        paymentIds.add(row.payment_id);

        if (row.status === 'Rejected') {
            continue;
        }

        if (
            row.status !== 'Approved' ||
            row.payment_status !== 'Paid'
        ) {
            invalid('Unresolved historical payroll payment.');
        }

        if (row.month_entries !== row.month_version || row.month_latest !== row.month_version) {
            invalid('Historical monthly versions require reconciliation.');
        }

        if (
            !Number.isSafeInteger(row.snapshot_id) ||
            row.snapshot_id <= 0 ||
            snapshotIds.has(row.snapshot_id)
        ) {
            invalid('Missing or duplicate payroll snapshot.');
        }

        snapshotIds.add(row.snapshot_id);

        if (
            row.snapshot_payment_id !== row.payment_id ||
            row.snapshot_employee_id !== employeeId ||
            row.snapshot_period !== row.payment_period
        ) {
            invalid('Historical snapshot ownership mismatch.');
        }

        if (
            typeof row.actual_payment_date !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(
                row.actual_payment_date
            ) ||
            row.actual_payment_date.slice(0, 7) !==
                row.payment_period
        ) {
            invalid('Payment date requires tax-period reconciliation.');
        }

        const gross = toCents(row.gross_amount);
        const snapshotGross = toCents(row.snapshot_gross);
        const taxable = toCents(row.taxable_wages);
        const epf = toCents(row.epf_employee);
        const socso = toCents(row.socso_employee);
        const eis = toCents(row.eis_employee);
        const pcb = toCents(row.pcb_amount);
        const net = toCents(row.net_pay);

        if (
            gross <= 0 ||
            gross !== snapshotGross ||
            taxable > gross ||
            epf + socso + eis + pcb > gross ||
            gross - epf - socso - eis - pcb !== net
        ) {
            invalid('Historical payroll amounts do not reconcile.');
        }

        if (
            toCents(row.request_epf) !== epf ||
            toCents(row.request_socso) !== socso ||
            toCents(row.request_eis) !== eis ||
            toCents(row.request_pcb) !== pcb ||
            toCents(row.request_net) !== net
        ) {
            invalid('Payment and snapshot amounts differ.');
        }

        let details = row.calculation_details;

        if (typeof details === 'string') {
            try {
                details = JSON.parse(details);
            } catch {
                invalid('Invalid historical calculation details.');
            }
        }

        if (
            !details ||
            ![1, 2].includes(details.schema_version) ||
            details.contribution_basis !== 'Incremental' ||
            details.payment_period !== row.payment_period ||
            details.payment_type !== row.payment_type
        ) {
            invalid('Unsupported historical snapshot format.');
        }

        require('./payroll-snapshot-integrity').validateHistoricalSnapshot({
            ...row, id: row.payment_id, epf_amount: row.request_epf,
            socso_amount: row.request_socso, eis_amount: row.request_eis,
            tax_amount: row.request_pcb, net_pay: row.request_net
        }, { ...row, payroll_payment_id: row.snapshot_payment_id, gross_amount: row.snapshot_gross }, {
            id: row.month_id, employee_id: row.snapshot_employee_id,
            payroll_month: row.snapshot_period, calculation_version: row.month_version
        });

        totals.previousRemunerationCents += taxable;
        totals.previousEpfCents += epf;
        totals.previousPcbCents += pcb;

        includedMonths.add(row.payment_period);

        for (const amount of Object.values(totals)) {
            if (!Number.isSafeInteger(amount)) {
                invalid('Historical cumulative amount overflow.');
            }
        }
    }

    return {
        employee_id: employeeId,
        assessment_year: year,
        payroll_month: month,
        payment_count: snapshotIds.size,
        snapshot_ids: [...snapshotIds],
        included_months: [...includedMonths].sort(),
        ...totals
    };
}

async function getPayrollYtdHistory(
    connection,
    employeeId,
    year,
    month
) {
    const period = validatePeriod(
        employeeId, year, month
    );

    const [rows] = await connection.query(`
        SELECT
            p.id AS payment_id,
            p.employee_id,
            p.payment_period,
            p.payment_type, p.classification,
            m.id AS month_id, m.calculation_version AS month_version,
            (SELECT COUNT(*) FROM payroll_calculation_snapshots a
             WHERE a.monthly_record_id = m.id) AS month_entries,
            (SELECT MAX(a.calculation_version) FROM payroll_calculation_snapshots a
             WHERE a.monthly_record_id = m.id) AS month_latest,
            s.monthly_record_id, s.calculation_version,
            s.epf_eligible_wages, s.socso_eligible_wages, s.eis_eligible_wages,
            s.epf_employer, s.socso_employer, s.eis_employer,
            p.status,
            p.payment_status,
            DATE_FORMAT(
                p.actual_payment_date, '%Y-%m-%d'
            ) AS actual_payment_date,
            p.gross_amount,
            p.epf_amount AS request_epf,
            p.socso_amount AS request_socso,
            p.eis_amount AS request_eis,
            p.tax_amount AS request_pcb,
            p.net_pay AS request_net,

            s.id AS snapshot_id,
            s.payroll_payment_id AS snapshot_payment_id,
            s.gross_amount AS snapshot_gross,
            s.taxable_wages,
            s.epf_employee,
            s.socso_employee,
            s.eis_employee,
            s.pcb_amount,
            s.net_pay,
            s.calculation_details,

            m.employee_id AS snapshot_employee_id,
            DATE_FORMAT(
                m.payroll_month, '%Y-%m'
            ) AS snapshot_period

        FROM payroll_payment_requests p

        LEFT JOIN payroll_calculation_snapshots s
            ON s.payroll_payment_id = p.id

        LEFT JOIN payroll_monthly_records m
            ON m.id = s.monthly_record_id

        WHERE p.employee_id = ?
          AND p.payment_period >= ?
          AND p.payment_period < ?

        ORDER BY p.payment_period, p.id, s.id
    `, [
        employeeId,
        period.start,
        period.end
    ]);

    return aggregateYtdHistory(
        employeeId, year, month, rows
    );
}

module.exports = {
    aggregateYtdHistory,
    getPayrollYtdHistory
};