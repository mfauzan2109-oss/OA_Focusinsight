'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

function taxError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_PCB_TAX_INVALID';
    return error;
}

function calculateAnnualResidentTax(
    year,
    chargeableIncomeCents
) {
    if (
        !Number.isSafeInteger(chargeableIncomeCents) ||
        chargeableIncomeCents < 0
    ) {
        throw taxError('Invalid chargeable income.');
    }

    const config = getPcbConfiguration(year);

    const income = BigInt(chargeableIncomeCents);

    let previous = 0n;
    let taxNumerator = 0n;

    const breakdown = [];

    for (const bracket of config.resident_brackets) {
        const upper = bracket.upper_cents === null
            ? income
            : BigInt(bracket.upper_cents);

        const taxableUpper = income < upper
            ? income
            : upper;

        if (taxableUpper <= previous) {
            break;
        }

        const taxable = taxableUpper - previous;

        const tax =
            taxable * BigInt(bracket.rate_percent);

        taxNumerator += tax;

        breakdown.push({
            taxable_cents: Number(taxable),
            rate_percent: bracket.rate_percent,
            tax_numerator: tax.toString()
        });

        previous = taxableUpper;

        if (previous >= income) {
            break;
        }
    }

    return {
        assessment_year: year,
        chargeable_income_cents: chargeableIncomeCents,
        tax_numerator: taxNumerator.toString(),
        tax_denominator: 100,
        breakdown
    };
}

module.exports = { calculateAnnualResidentTax };