'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

const {
    roundPcbAmount
} = require('./payroll-pcb-rounding');

function calculateNonResidentPcb(input) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_NON_RESIDENT_INVALID';
        throw error;
    }

    getPcbConfiguration(input.year);

    if (
        !Number.isInteger(input.month) ||
        input.month < 1 ||
        input.month > 12
    ) {
        invalid('Invalid assessment month.');
    }

    for (const field of [
        'currentNormalRemunerationCents',
        'currentAdditionalRemunerationCents'
    ]) {
        if (
            !Number.isSafeInteger(input[field]) ||
            input[field] < 0
        ) {
            invalid(`Invalid ${field}.`);
        }
    }

    const taxableRemuneration =
        input.currentNormalRemunerationCents +
        input.currentAdditionalRemunerationCents;

    if (!Number.isSafeInteger(taxableRemuneration)) {
        invalid('Taxable remuneration exceeds safe limits.');
    }

    const rate = 30;

    const calculatedPcb = roundPcbAmount(
        BigInt(taxableRemuneration) * BigInt(rate),
        100n
    );

    return {
        assessment_year: input.year,
        assessment_month: input.month,
        tax_residency: 'Non-Resident',
        tax_rate_percent: rate,
        normal_remuneration_cents:
            input.currentNormalRemunerationCents,
        additional_remuneration_cents:
            input.currentAdditionalRemunerationCents,
        taxable_remuneration_cents:
            taxableRemuneration,
        pcb_cents: calculatedPcb
    };
}

module.exports = { calculateNonResidentPcb };