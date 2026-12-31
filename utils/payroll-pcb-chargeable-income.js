'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

const {
    calculateEpfRelief
} = require('./payroll-pcb-epf-relief');

function calculateChargeableIncome(input) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_INCOME_INVALID';
        throw error;
    }

    const config = getPcbConfiguration(input.year);

    const fields = [
        'previousRemunerationCents',
        'currentNormalRemunerationCents',
        'currentAdditionalRemunerationCents',
        'previousEpfCents',
        'currentNormalEpfCents',
        'currentAdditionalEpfCents',
        'verifiedOtherReliefsCents'
    ];

    for (const field of fields) {
        if (
            !Number.isSafeInteger(input[field]) ||
            input[field] < 0
        ) {
            invalid(`Invalid ${field}.`);
        }
    }

    if (typeof input.includeAdditional !== 'boolean') {
        invalid('Additional remuneration mode is required.');
    }

    const additional = input.includeAdditional
        ? input.currentAdditionalRemunerationCents
        : 0;

    const epf = calculateEpfRelief({
        year: input.year,
        month: input.month,
        previousEpfCents: input.previousEpfCents,
        currentNormalEpfCents: input.currentNormalEpfCents,
        currentAdditionalEpfCents: input.includeAdditional
            ? input.currentAdditionalEpfCents
            : 0
    });

    const futureRemuneration =
        input.currentNormalRemunerationCents *
        epf.remaining_months;

    const projectedGross =
        input.previousRemunerationCents +
        input.currentNormalRemunerationCents +
        additional +
        futureRemuneration;

    const totalReliefs =
        config.individual_relief_cents +
        input.verifiedOtherReliefsCents;

    if (
        !Number.isSafeInteger(projectedGross) ||
        !Number.isSafeInteger(totalReliefs)
    ) {
        invalid('Projected amount exceeds safe limits.');
    }

    const chargeableIncome = Math.max(
        0,
        projectedGross -
        epf.total_qualifying_epf_cents -
        totalReliefs
    );

    return {
        assessment_year: input.year,
        assessment_month: input.month,
        include_additional: input.includeAdditional,
        remaining_months: epf.remaining_months,
        previous_remuneration_cents:
            input.previousRemunerationCents,
        current_normal_remuneration_cents:
            input.currentNormalRemunerationCents,
        current_additional_remuneration_cents:
            additional,
        projected_future_remuneration_cents:
            futureRemuneration,
        projected_annual_remuneration_cents:
            projectedGross,
        individual_relief_cents:
            config.individual_relief_cents,
        other_reliefs_cents:
            input.verifiedOtherReliefsCents,
        total_reliefs_cents: totalReliefs,
        qualifying_epf_cents:
            epf.total_qualifying_epf_cents,
        chargeable_income_cents: chargeableIncome,
        epf_breakdown: epf
    };
}

module.exports = { calculateChargeableIncome };