'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

function calculatePersonalReliefs(year, profile) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_PERSONAL_RELIEF_INVALID';
        throw error;
    }

    const config = getPcbConfiguration(year);

    if (
        !profile ||
        typeof profile !== 'object' ||
        Array.isArray(profile)
    ) {
        invalid('Invalid employee tax profile.');
    }

    if (
        profile.assessment_year !== year ||
        profile.tax_residency !== 'Resident' ||
        profile.tax_scheme !== 'Standard'
    ) {
        invalid('Unsupported personal relief profile.');
    }

    if (
        !profile.verified_at ||
        !profile.verified_by ||
        !profile.payroll_verified_at ||
        !profile.payroll_verified_by
    ) {
        invalid('Verified employee tax profile required.');
    }

    const category = profile.employee_category;

    if (![1, 2, 3].includes(category)) {
        invalid('Invalid employee tax category.');
    }

    for (const field of [
        'spouse_relief_eligible',
        'employee_disabled',
        'spouse_disabled'
    ]) {
        if (![0, 1].includes(profile[field])) {
            invalid(`Invalid ${field}.`);
        }
    }

    const rawUnits = profile.qualifying_child_units;

    if (
        rawUnits === null ||
        rawUnits === undefined ||
        !/^\d{1,4}(\.\d{1,2})?$/.test(String(rawUnits))
    ) {
        invalid('Invalid qualifying child units.');
    }

    const [whole, fraction = ''] =
        String(rawUnits).split('.');

    const childUnitsHundredths =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (
        category === 1 &&
        (
            profile.spouse_relief_eligible !== 0 ||
            profile.spouse_disabled !== 0 ||
            childUnitsHundredths !== 0
        )
    ) {
        invalid('Category 1 dependant information is inconsistent.');
    }

    if (
        category === 2 &&
        profile.spouse_relief_eligible !== 1
    ) {
        invalid('Category 2 spouse relief is inconsistent.');
    }

    if (
        category === 3 &&
        profile.spouse_relief_eligible !== 0
    ) {
        invalid('Category 3 spouse relief is inconsistent.');
    }

    if (
        profile.spouse_disabled === 1 &&
        profile.spouse_relief_eligible !== 1
    ) {
        invalid('Disabled spouse relief requires eligibility review.');
    }

    const individual = config.individual_relief_cents;

    const spouse =
        profile.spouse_relief_eligible === 1
            ? 400000 : 0;

    const disabledIndividual =
        profile.employee_disabled === 1
            ? 700000 : 0;

    const disabledSpouse =
        profile.spouse_disabled === 1
            ? 600000 : 0;

    const children = childUnitsHundredths * 2000;

    const additionalPersonalReliefs =
        spouse +
        disabledIndividual +
        disabledSpouse +
        children;

    const totalPersonalReliefs =
        individual + additionalPersonalReliefs;

    if (!Number.isSafeInteger(totalPersonalReliefs)) {
        invalid('Personal relief amount exceeds supported range.');
    }

    return {
        assessment_year: year,
        employee_category: category,
        individual_relief_cents: individual,
        spouse_relief_cents: spouse,
        disabled_individual_relief_cents: disabledIndividual,
        disabled_spouse_relief_cents: disabledSpouse,
        qualifying_child_units: childUnitsHundredths / 100,
        child_relief_cents: children,
        additional_personal_reliefs_cents: additionalPersonalReliefs,
        total_personal_reliefs_cents: totalPersonalReliefs
    };
}

module.exports = { calculatePersonalReliefs };