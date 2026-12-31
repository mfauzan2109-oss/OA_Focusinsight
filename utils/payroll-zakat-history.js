'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

const {
    getVerifiedTaxProfile
} = require('./payroll-tax-profile');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_ZAKAT_INVALID';
    throw error;
}

function text(value) {
    return typeof value === 'string' && value.trim();
}

function cents(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{1,10}(\.\d{1,2})?$/.test(value)
    ) {
        invalid('Invalid zakat amount.');
    }

    const [whole, fraction = ''] = value.split('.');

    const result =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (!Number.isSafeInteger(result) || result <= 0) {
        invalid('Invalid zakat amount.');
    }

    return result;
}

function aggregateZakat(
    employeeId, year, month, rows, profile
) {
    getPcbConfiguration(year);

    if (
        !text(employeeId) ||
        employeeId.length > 20 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12 ||
        !Array.isArray(rows)
    ) {
        invalid('Invalid zakat identity or period.');
    }

    if (
        !profile ||
        profile.user_id !== employeeId ||
        profile.assessment_year !== year ||
        !text(profile.verified_by) ||
        !profile.verified_at ||
        Number.isNaN(
            new Date(profile.verified_at).getTime()
        )
    ) {
        invalid('Verified tax profile required.');
    }

    let previousCompanyZakatCents = 0;
    let currentZakatCents = 0;

    const ids = new Set();
    const receipts = new Set();

    for (const row of rows) {
        if (
            !row ||
            !Number.isSafeInteger(row.id) ||
            row.id <= 0 ||
            ids.has(row.id)
        ) {
            invalid('Invalid or duplicate zakat record.');
        }

        if (
            row.employee_id !== employeeId ||
            row.assessment_year !== year ||
            !Number.isInteger(row.deduction_month) ||
            row.deduction_month < 1 ||
            row.deduction_month > month
        ) {
            invalid('Zakat identity or period mismatch.');
        }

        if (
            !text(row.receipt_reference) ||
            !text(row.verified_by) ||
            !row.verified_at ||
            Number.isNaN(
                new Date(row.verified_at).getTime()
            )
        ) {
            invalid('Unverified zakat record.');
        }

        const reference =
            row.receipt_reference.trim().toLowerCase();

        if (receipts.has(reference)) {
            invalid('Duplicate zakat receipt.');
        }

        ids.add(row.id);
        receipts.add(reference);

        const amount = cents(row.amount);

        if (row.deduction_month === month) {
            currentZakatCents += amount;
        } else {
            previousCompanyZakatCents += amount;
        }

        if (
            !Number.isSafeInteger(currentZakatCents) ||
            !Number.isSafeInteger(previousCompanyZakatCents)
        ) {
            invalid('Zakat cumulative amount overflow.');
        }
    }

    return {
        employee_id: employeeId,
        assessment_year: year,
        payroll_month: month,
        previousCompanyZakatCents,
        currentZakatCents,
        record_ids: [...ids],
        verified_by: profile.verified_by,
        verified_at: profile.verified_at,
        calculation_ready: rows.length === 0 || (profile.tax_residency === 'Resident' &&
            rows.every(row => row.rebate_source === 'TP1_D1A_EXTERNAL'))
    };
}

async function getVerifiedZakatHistory(
    connection, employeeId, year, month
) {
    const profile = await getVerifiedTaxProfile(
        connection, employeeId, year
    );

    aggregateZakat(
        employeeId, year, month, [], profile
    );

    const [rows] = await connection.query(`
        SELECT
            id,
            employee_id,
            assessment_year,
            deduction_month,
            amount,
            receipt_reference, rebate_source,
            verified_by,
            verified_at
        FROM payroll_zakat_records r
        WHERE employee_id = ?
          AND NOT EXISTS (SELECT 1 FROM payroll_record_voids v
              WHERE v.record_kind = 'Zakat' AND v.record_id = r.id)
          AND assessment_year = ?
          AND deduction_month <= ?
        ORDER BY deduction_month, id
    `, [employeeId, year, month]);

    return aggregateZakat(
        employeeId, year, month, rows, profile
    );
}

module.exports = {
    aggregateZakat,
    getVerifiedZakatHistory
};