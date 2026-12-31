'use strict';

const {
    calculatePcb
} = require('./payroll-pcb-calculator');

const {
    calculatePersonalReliefs
} = require('./payroll-pcb-personal-reliefs');

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

function calculatePcbFromProfile(input, profile) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_PROFILE_INPUT_INVALID';
        throw error;
    }

    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        !profile ||
        typeof profile !== 'object' ||
        Array.isArray(profile)
    ) {
        invalid('Invalid PCB input or employee profile.');
    }

    getPcbConfiguration(input.year);

    if (
        typeof input.employeeId !== 'string' ||
        !input.employeeId.trim() ||
        input.employeeId !== profile.user_id
    ) {
        invalid('Employee tax profile does not match employee.');
    }

    if (profile.assessment_year !== input.year) {
        invalid('Employee tax profile year does not match.');
    }

    for (const field of [
        'verified_at',
        'verified_by',
        'payroll_verified_at',
        'payroll_verified_by'
    ]) {
        if (!profile[field] || !String(profile[field]).trim()) {
            invalid('Verified employee tax profile required.');
        }
    }

    if (
        !['Resident', 'Non-Resident']
            .includes(profile.tax_residency)
    ) {
        invalid('Invalid tax residency.');
    }

    if (profile.tax_scheme !== 'Standard') {
        const error = new Error(
            'Unsupported or unverified tax scheme.'
        );

        error.status = 503;
        error.code = 'PAYROLL_PCB_SCHEME_UNAVAILABLE';
        throw error;
    }

    const optionalReliefs =
        input.verifiedOptionalReliefsCents;

    if (
        !Number.isSafeInteger(optionalReliefs) ||
        optionalReliefs < 0
    ) {
        invalid('Verified optional relief amount is required.');
    }

    let personalReliefs = null;
    let combinedReliefs = 0;

    if (profile.tax_residency === 'Resident') {
        personalReliefs = calculatePersonalReliefs(
            input.year,
            profile
        );

        combinedReliefs =
            personalReliefs.additional_personal_reliefs_cents +
            optionalReliefs;

        if (!Number.isSafeInteger(combinedReliefs)) {
            invalid('Combined relief amount exceeds supported range.');
        }
    } else if (optionalReliefs !== 0) {
        invalid('Resident optional reliefs cannot be applied to non-residents.');
    }

    const result = calculatePcb({
        ...input,
        taxResidency: profile.tax_residency,
        taxScheme: profile.tax_scheme,
        category: profile.employee_category,
        verifiedOtherReliefsCents: combinedReliefs
    });

    return {
        ...result,
        employee_id: profile.user_id,
        personal_reliefs: personalReliefs,
        optional_reliefs_cents: optionalReliefs,
        combined_other_reliefs_cents: combinedReliefs
    };
}

module.exports = { calculatePcbFromProfile };