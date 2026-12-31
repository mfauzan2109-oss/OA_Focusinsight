'use strict';

const {
    calculateChargeableIncome
} = require('./payroll-pcb-chargeable-income');

const {
    calculateResidentTaxAfterRebate
} = require('./payroll-pcb-resident-tax');

const {
    roundPcbAmount
} = require('./payroll-pcb-rounding');

function calculateNormalPcb(input) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_NORMAL_INVALID';
        throw error;
    }

    for (const field of [
        'previousPcbCents',
        'previousZakatCents',
        'currentZakatCents'
    ]) {
        if (
            !Number.isSafeInteger(input[field]) ||
            input[field] < 0
        ) {
            invalid(`Invalid ${field}.`);
        }
    }

    const income = calculateChargeableIncome({
        ...input,
        includeAdditional: false
    });

    const tax = calculateResidentTaxAfterRebate(
        input.year,
        income.chargeable_income_cents,
        input.category
    );

    const months = income.remaining_months + 1;

    const annualTax = BigInt(tax.net_tax_numerator);

    const previousCredits =
        (
            BigInt(input.previousPcbCents) +
            BigInt(input.previousZakatCents)
        ) * 100n;

    const outstandingTax = annualTax - previousCredits;

    const calculatedPcb = roundPcbAmount(
        outstandingTax,
        100n * BigInt(months)
    );

    const pcbBeforeZakat = calculatedPcb < 1000
        ? 0
        : calculatedPcb;

    const netPcb = roundPcbAmount(
        BigInt(pcbBeforeZakat) -
        BigInt(input.currentZakatCents),
        1n
    );

    return {
        assessment_year: input.year,
        assessment_month: input.month,
        employee_category: input.category,
        remaining_months_including_current: months,
        chargeable_income_cents:
            income.chargeable_income_cents,
        previous_pcb_cents: input.previousPcbCents,
        previous_zakat_cents: input.previousZakatCents,
        current_zakat_cents: input.currentZakatCents,
        calculated_pcb_cents: calculatedPcb,
        pcb_before_zakat_cents: pcbBeforeZakat,
        pcb_cents: netPcb,
        income_breakdown: income,
        tax_breakdown: tax
    };
}

module.exports = { calculateNormalPcb };