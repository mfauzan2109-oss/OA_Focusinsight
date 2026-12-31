'use strict';

const {
    calculateNormalPcb
} = require('./payroll-pcb-normal');

const {
    calculateChargeableIncome
} = require('./payroll-pcb-chargeable-income');

const {
    calculateResidentTaxAfterRebate
} = require('./payroll-pcb-resident-tax');

const {
    roundPcbAmount
} = require('./payroll-pcb-rounding');

function calculateAdditionalPcb(input) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_ADDITIONAL_INVALID';
        throw error;
    }

    if (
        !Number.isSafeInteger(
            input.currentAdditionalRemunerationCents
        ) ||
        input.currentAdditionalRemunerationCents <= 0
    ) {
        invalid('Positive additional remuneration is required.');
    }

    // Step 1: Normal remuneration PCB.
    const normal = calculateNormalPcb(input);

    const months =
        normal.remaining_months_including_current;

    const projectedNormalPcb =
        BigInt(input.previousPcbCents) +
        BigInt(normal.pcb_before_zakat_cents) *
        BigInt(months);

    // Step 2: Include additional remuneration.
    const income = calculateChargeableIncome({
        ...input,
        includeAdditional: true
    });

    // Step 3: Annual tax including additional remuneration.
    const tax = calculateResidentTaxAfterRebate(
        input.year,
        income.chargeable_income_cents,
        input.category
    );

    // Step 4: Additional remuneration PCB.
    const additionalTax =
        BigInt(tax.net_tax_numerator) -
        (
            projectedNormalPcb +
            BigInt(input.previousZakatCents)
        ) * 100n;

    const calculatedAdditionalPcb = roundPcbAmount(
        additionalTax,
        100n
    );

    const additionalBeforeZakat =
        calculatedAdditionalPcb < 1000
            ? 0
            : calculatedAdditionalPcb;

    const unusedZakat = Math.max(
        0,
        input.currentZakatCents -
        normal.pcb_before_zakat_cents
    );

    const additionalPcb = roundPcbAmount(
        BigInt(additionalBeforeZakat) -
        BigInt(unusedZakat),
        1n
    );

    // Step 5: Combine normal and additional PCB.
    const totalPcb =
        normal.pcb_cents + additionalPcb;

    if (
        !Number.isSafeInteger(totalPcb) ||
        projectedNormalPcb >
            BigInt(Number.MAX_SAFE_INTEGER)
    ) {
        invalid('PCB calculation exceeds safe limits.');
    }

    return {
        assessment_year: input.year,
        assessment_month: input.month,
        employee_category: input.category,
        normal_pcb_cents: normal.pcb_cents,
        projected_normal_pcb_cents:
            Number(projectedNormalPcb),
        chargeable_income_with_additional_cents:
            income.chargeable_income_cents,
        calculated_additional_pcb_cents:
            calculatedAdditionalPcb,
        additional_pcb_before_zakat_cents:
            additionalBeforeZakat,
        unused_current_zakat_cents: unusedZakat,
        additional_pcb_cents: additionalPcb,
        pcb_cents: totalPcb,
        normal_breakdown: normal,
        income_breakdown: income,
        tax_breakdown: tax
    };
}

module.exports = { calculateAdditionalPcb };