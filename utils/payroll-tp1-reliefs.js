'use strict';

const {
    validateTp1Claims
} = require('./payroll-tp1-validation');

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

const {
    getVerifiedTaxProfile
} = require('./payroll-tax-profile');

const {
    calculatePcbFromProfile
} = require('./payroll-pcb-profile-calculator');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_TP1_RELIEF_INVALID';
    throw error;
}

function toCents(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{1,10}(\.\d{1,2})?$/.test(value)
    ) {
        invalid('Invalid TP1 database amount.');
    }

    const [whole, fraction = ''] = value.split('.');

    const cents =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (!Number.isSafeInteger(cents)) {
        invalid('TP1 amount exceeds supported range.');
    }

    return cents;
}

async function getVerifiedTp1Reliefs(
    connection,
    employeeId,
    year,
    month
) {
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
        invalid('Invalid deduction month.');
    }

    const [rows] = await connection.query(`
        SELECT
            id,
            employee_id,
            assessment_year,
            deduction_month,
            category_code,
            claimed_amount,
            approved_amount,
            form_reference, verification_remarks,
            status,
            verified_by,
            verified_at
        FROM payroll_tp1_claims r
        WHERE employee_id = ?
          AND NOT EXISTS (SELECT 1 FROM payroll_record_voids v
              WHERE v.record_kind = 'TP1' AND v.record_id = r.id)
          AND assessment_year = ?
          AND deduction_month <= ?
          AND status <> 'Rejected'
        ORDER BY deduction_month, id
    `, [employeeId, year, month]);

    if (!Array.isArray(rows)) {
        invalid('Invalid TP1 query result.');
    }

    const claims = rows.map(row => {
        if (
            row.employee_id !== employeeId ||
            row.assessment_year !== year ||
            row.deduction_month > month
        ) {
            invalid('TP1 employee or period mismatch.');
        }

        return {
            ...row,
            claimed_amount_cents:
                toCents(row.claimed_amount),
            approved_amount_cents:
                toCents(row.approved_amount)
        };
    });

    const validation = validateTp1Claims(year, claims);

    // 2027 TP1 C5(a) only. Unmarked historical claims still need review.
    const blockedCategories = claims.filter(claim =>
        claim.category_code !== 'C5' || claim.verification_remarks !== 'C5A_BOOKS_RECEIPT'
    ).map(claim => claim.category_code);

    let previous = 0;
    let current = 0;

    for (const claim of claims) {
        if (claim.deduction_month === month) {
            current += claim.approved_amount_cents;
        } else {
            previous += claim.approved_amount_cents;
        }
    }

    if (
        previous + current !==
        validation.total_approved_cents
    ) {
        invalid('TP1 cumulative totals do not reconcile.');
    }

    return {
        employee_id: employeeId,
        assessment_year: year,
        deduction_month: month,
        previous_reliefs_cents: previous,
        current_reliefs_cents: current,
        total_reliefs_cents: previous + current,
        claim_ids: claims.map(claim => claim.id),
        category_totals_cents:
            validation.category_totals_cents,
        special_validation_required:
            validation.special_validation_required,
        blocked_categories: blockedCategories,
        calculation_ready:
            blockedCategories.length === 0
    };
}

async function calculatePcbWithVerifiedTp1(
    connection,
    input
) {
    if (!input || typeof input !== 'object') {
        invalid('Invalid PCB input.');
    }

    const profile = await getVerifiedTaxProfile(
        connection,
        input.employeeId,
        input.year
    );

    const reliefs = await getVerifiedTp1Reliefs(
        connection,
        input.employeeId,
        input.year,
        input.month
    );

    if (!reliefs.calculation_ready) {
        const error = new Error(
            'TP1 eligibility integration is incomplete.'
        );

        error.status = 503;
        error.code = 'PAYROLL_TP1_ELIGIBILITY_UNAVAILABLE';
        throw error;
    }

    const result = calculatePcbFromProfile({
        ...input,
        verifiedOptionalReliefsCents:
            reliefs.total_reliefs_cents
    }, profile);

    return {
        ...result,
        tp1_reliefs: reliefs
    };
}

module.exports = {
    getVerifiedTp1Reliefs,
    calculatePcbWithVerifiedTp1
};