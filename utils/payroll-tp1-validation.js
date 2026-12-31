'use strict';

const {
    getTp1Configuration
} = require('./payroll-tp1-rates');

const supportedCodes = new Set([
    'C1A', 'C1B', 'C1C',
    'C2',
    'C3A', 'C3B', 'C3C',
    'C4A', 'C4B', 'C4C', 'C4D',
    'C4E', 'C4F', 'C4G', 'C4H',
    'C5',
    'C6',
    'C7',
    'C8',
    'C9',
    'C10A', 'C10B',
    'C11',
    'C12',
    'C13A', 'C13B',
    'C14',
    'C15A', 'C15B',
    'C16'
]);

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_TP1_INVALID';
    throw error;
}

function validateAmount(amount) {
    if (
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        amount > 999999999999
    ) {
        invalid('Invalid TP1 amount.');
    }
}

function validateTp1Claims(year, claims) {
    const config = getTp1Configuration(year);

    if (!Array.isArray(claims)) {
        invalid('TP1 claims must be an array.');
    }

    const categories = {};
    const subcategories = {};
    const seen = new Set();

    let total = 0;

    for (const claim of claims) {
        if (!claim || typeof claim !== 'object') {
            invalid('Invalid TP1 claim.');
        }

        if (
            !Number.isSafeInteger(claim.id) ||
            claim.id <= 0 ||
            seen.has(claim.id)
        ) {
            invalid('Invalid or duplicate TP1 claim ID.');
        }

        seen.add(claim.id);

        if (claim.assessment_year !== year) {
            invalid('TP1 assessment year mismatch.');
        }

        if (
            !Number.isInteger(claim.deduction_month) ||
            claim.deduction_month < 1 ||
            claim.deduction_month > 12
        ) {
            invalid('Invalid TP1 deduction month.');
        }

        if (claim.status !== 'Approved') {
            invalid('Only approved TP1 claims are accepted.');
        }

        if (
            !String(claim.verified_by ?? '').trim() ||
            !String(claim.verified_at ?? '').trim() ||
            !String(claim.form_reference ?? '').trim()
        ) {
            invalid('TP1 verification information missing.');
        }

        const code = claim.category_code;

        if (!supportedCodes.has(code)) {
            invalid('Unsupported TP1 category.');
        }

        validateAmount(claim.claimed_amount_cents);
        validateAmount(claim.approved_amount_cents);

        const amount = claim.approved_amount_cents;

        if (amount > claim.claimed_amount_cents) {
            invalid('Approved amount exceeds claimed amount.');
        }

        const category = code.replace(/[A-Z]$/, '');

        categories[category] =
            (categories[category] || 0) + amount;

        subcategories[code] =
            (subcategories[code] || 0) + amount;

        if (
            categories[category] >
            config.categories[category]
        ) {
            invalid(`${category} annual limit exceeded.`);
        }

        if (
            config.sublimits[code] !== undefined &&
            subcategories[code] > config.sublimits[code]
        ) {
            invalid(`${code} sub-limit exceeded.`);
        }

        if (subcategories.C15A && subcategories.C15B) {
            invalid('Conflicting housing loan price bands.');
        }

        total += amount;

        if (!Number.isSafeInteger(total)) {
            invalid('TP1 total exceeds supported range.');
        }
    }

    return {
        assessment_year: year,
        claim_count: claims.length,
        category_totals_cents: categories,
        subcategory_totals_cents: subcategories,
        total_approved_cents: total,
        special_validation_required: Object.keys(categories)
            .filter(code =>
                config.requires_special_validation.includes(code)
            )
    };
}

module.exports = { validateTp1Claims };