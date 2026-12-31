'use strict';

const {
    getPayrollYtdHistory
} = require('./payroll-ytd-history');

const {
    getVerifiedTp3History
} = require('./payroll-tp3-history');

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_PCB_HISTORY_INVALID';
    throw error;
}

function amount(value) {
    if (!Number.isSafeInteger(value) || value < 0) {
        invalid('Invalid cumulative payroll amount.');
    }

    return value;
}

function add(a, b) {
    return amount(amount(a) + amount(b));
}

function combinePcbHistory(
    employeeId,
    year,
    month,
    ytd,
    tp3,
    zakat
) {
    getPcbConfiguration(year);

    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.length > 20 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
    ) {
        invalid('Invalid payroll identity or period.');
    }

    for (const record of [ytd, tp3, zakat]) {
        if (
            !record ||
            record.employee_id !== employeeId ||
            record.assessment_year !== year ||
            record.payroll_month !== month
        ) {
            invalid('Payroll history identity mismatch.');
        }
    }

    if (tp3.calculation_ready !== true) {
        invalid('TP3 history requires further validation.');
    }

    if (
        zakat.calculation_ready !== true ||
        typeof zakat.verified_by !== 'string' ||
        !zakat.verified_by.trim() ||
        !zakat.verified_at ||
        Number.isNaN(
            new Date(zakat.verified_at).getTime()
        )
    ) {
        invalid('Verified zakat history is required.');
    }

    const previousRemunerationCents = add(
        ytd.previousRemunerationCents,
        tp3.taxable_remuneration_cents
    );

    const previousEpfCents = add(
        ytd.previousEpfCents,
        tp3.employee_epf_cents
    );

    const previousPcbCents = add(
        ytd.previousPcbCents,
        tp3.pcb_paid_cents
    );

    const previousZakatCents = add(
        zakat.previousCompanyZakatCents,
        tp3.zakat_paid_cents
    );

    const currentZakatCents = amount(
        zakat.currentZakatCents
    );

    if (
        month === 1 &&
        (
            previousRemunerationCents !== 0 ||
            previousEpfCents !== 0 ||
            previousPcbCents !== 0 ||
            previousZakatCents !== 0
        )
    ) {
        invalid('January cannot contain prior-month amounts.');
    }

    return {
        employeeId,
        year,
        month,
        previousRemunerationCents,
        previousEpfCents,
        previousPcbCents,
        previousZakatCents,
        currentZakatCents,
        history_details: {
            ytd_snapshot_ids: ytd.snapshot_ids,
            tp3_record_ids: tp3.record_ids,
            zakat_verified_by: zakat.verified_by,
            zakat_verified_at: zakat.verified_at
        }
    };
}

async function getCombinedPcbHistory(
    connection,
    employeeId,
    year,
    month,
    verifiedZakat
) {
    const ytd = await getPayrollYtdHistory(
        connection, employeeId, year, month
    );

    const tp3 = await getVerifiedTp3History(
        connection, employeeId, year, month
    );

    return combinePcbHistory(
        employeeId,
        year,
        month,
        ytd,
        tp3,
        verifiedZakat
    );
}

module.exports = {
    combinePcbHistory,
    getCombinedPcbHistory
};