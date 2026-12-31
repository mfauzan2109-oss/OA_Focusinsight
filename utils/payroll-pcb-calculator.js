'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

const {
    calculateNormalPcb
} = require('./payroll-pcb-normal');

const {
    calculateAdditionalPcb
} = require('./payroll-pcb-additional');

const {
    calculateNonResidentPcb
} = require('./payroll-pcb-non-resident');

function calculatePcb(input) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_INPUT_INVALID';
        throw error;
    }

    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input)
    ) {
        invalid('Invalid PCB calculation input.');
    }

    getPcbConfiguration(input.year);

    if (
        !['Resident', 'Non-Resident']
            .includes(input.taxResidency)
    ) {
        invalid('Verified tax residency is required.');
    }

    if (input.taxScheme !== 'Standard') {
        const error = new Error(
            'Unsupported or unverified tax scheme.'
        );

        error.status = 503;
        error.code = 'PAYROLL_PCB_SCHEME_UNAVAILABLE';
        throw error;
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

    let method;
    let result;

    if (input.taxResidency === 'Non-Resident') {
        method = 'NonResident';

        result = calculateNonResidentPcb(input);
    } else if (
        input.currentAdditionalRemunerationCents > 0
    ) {
        method = 'ResidentAdditional';

        result = calculateAdditionalPcb(input);
    } else {
        method = 'ResidentNormal';

        result = calculateNormalPcb(input);
    }

    if (
        !Number.isSafeInteger(result.pcb_cents) ||
        result.pcb_cents < 0
    ) {
        invalid('Invalid calculated PCB amount.');
    }

    return {
        assessment_year: input.year,
        assessment_month: input.month,
        tax_residency: input.taxResidency,
        tax_scheme: input.taxScheme,
        calculation_method: method,
        pcb_cents: result.pcb_cents,
        calculation_details: result
    };
}

module.exports = { calculatePcb };