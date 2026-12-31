'use strict';

const {
    getPayrollPeriod
} = require('./payroll-report');

function sourceError(message, status = 422) {
    const error = new Error(message);
    error.status = status;
    error.code = 'PAYROLL_OT_SOURCE_INVALID';
    return error;
}

function amountToCents(value) {
    const text = String(value);

    if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) {
        throw sourceError('Invalid overtime claim amount.');
    }

    const [whole, fraction = ''] = text.split('.');

    const cents =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (!Number.isSafeInteger(cents) || cents <= 0) {
        throw sourceError('Invalid overtime claim amount.');
    }

    return cents;
}

function formatAmount(cents) {
    return (cents / 100).toFixed(2);
}

async function getAvailableOvertimeSources(
    connection,
    employeeId,
    month
) {
    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.length > 20
    ) {
        throw sourceError('Invalid employee ID.', 400);
    }

    const period = getPayrollPeriod(month);

    const [rows] = await connection.query(`
        SELECT
            o.id,
            o.employee_id,
            o.employee_name,
            o.company_name,
            o.ot_date,
            o.period AS ot_hours,
            o.ot_allowance,
            o.night_allowance,
            o.meal_allowance,
            o.total_claim,
            o.status
        FROM overtime o
        WHERE o.employee_id = ?
          AND o.ot_date BETWEEN ? AND ?
          AND LOWER(TRIM(o.status)) = 'approved'
          AND NOT EXISTS (
              SELECT 1
              FROM payroll_overtime_sources s
              WHERE s.overtime_id = o.id
          )
        ORDER BY o.ot_date, o.id
    `, [
        employeeId.trim(),
        period.month_start,
        period.cutoff_date
    ]);

    let totalCents = 0;

    const claims = rows.map(row => {
        const amount = amountToCents(row.total_claim);

        totalCents += amount;

        if (!Number.isSafeInteger(totalCents)) {
            throw sourceError('Overtime total exceeds supported range.');
        }

        return {
            ...row,
            source_amount: formatAmount(amount),
            classification_review_required: true,
            review_reason:
                Number(row.night_allowance) !== 0 ||
                Number(row.meal_allowance) !== 0
                    ? 'Mixed allowance components require review.'
                    : 'Verify overtime wages and allowance breakdown.'
        };
    });

    return {
        employee_id: employeeId.trim(),
        source_period: month,
        cutoff_date: period.cutoff_date,
        claim_count: claims.length,
        total_claim_amount: formatAmount(totalCents),
        automatic_payment_ready: false,
        claims
    };
}

module.exports = {
    getAvailableOvertimeSources
};