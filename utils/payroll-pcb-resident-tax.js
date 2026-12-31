'use strict';

const {
    calculateAnnualResidentTax
} = require('./payroll-pcb-annual-tax');

function calculateResidentTaxAfterRebate(
    year,
    chargeableIncomeCents,
    category
) {
    if (![1, 2, 3].includes(category)) {
        const error = new Error('Invalid PCB employee category.');
        error.status = 422;
        error.code = 'PAYROLL_PCB_CATEGORY_INVALID';
        throw error;
    }

    const annual = calculateAnnualResidentTax(
        year,
        chargeableIncomeCents
    );

    const rebateCents =
        chargeableIncomeCents <= 3500000
            ? (category === 2 ? 80000 : 40000)
            : 0;

    const grossTax = BigInt(annual.tax_numerator);
    const rebate = BigInt(rebateCents) * 100n;
    const netTax = grossTax - rebate;

    return {
        ...annual,
        employee_category: category,
        applicable_rebate_cents: rebateCents,
        net_tax_numerator: (
            netTax > 0n ? netTax : 0n
        ).toString(),
        tax_denominator: 100
    };
}

module.exports = {
    calculateResidentTaxAfterRebate
};