'use strict';

const { classifyEligibleWages } = require('./payroll-eligible-wages');

function aggregationError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_AGGREGATION_INVALID';
    return error;
}

const wageFields = [
    'gross_cents',
    'epf_wages_cents',
    'socso_wages_cents',
    'eis_wages_cents',
    'taxable_wages_cents'
];

function aggregateMonthlyWages(payments) {
    if (!Array.isArray(payments) || payments.length === 0) {
        throw aggregationError('Payroll payments are required.');
    }

    const totals = {
        gross_cents: 0,
        epf_wages_cents: 0,
        socso_wages_cents: 0,
        eis_wages_cents: 0,
        taxable_wages_cents: 0,
        normal_remuneration_cents: 0,
        additional_remuneration_cents: 0
    };

    const seen = new Set();

    function add(field, amount) {
        const result = totals[field] + amount;

        if (!Number.isSafeInteger(result) || result < 0) {
            throw aggregationError('Monthly wage amount exceeds limit.');
        }

        totals[field] = result;
    }

    for (const payment of payments) {
        if (!payment || typeof payment !== 'object') {
            throw aggregationError('Invalid payroll payment.');
        }

        if (!Number.isSafeInteger(payment.id) || payment.id <= 0) {
            throw aggregationError('Invalid payroll payment ID.');
        }

        if (seen.has(payment.id)) {
            throw aggregationError('Duplicate payroll payment.');
        }

        seen.add(payment.id);

        const wages = classifyEligibleWages(
            payment.payment_type,
            payment.gross_amount,
            payment.classification
        );

        for (const field of wageFields) {
            add(field, wages[field]);
        }

        if (wages.remuneration_type === 'Normal') {
            add(
                'normal_remuneration_cents',
                wages.taxable_wages_cents
            );
        } else if (wages.remuneration_type === 'Additional') {
            add(
                'additional_remuneration_cents',
                wages.taxable_wages_cents
            );
        } else if (wages.remuneration_type !== 'Exempt') {
            throw aggregationError('Invalid remuneration type.');
        }
    }

    return {
        ...totals,
        payment_count: payments.length
    };
}

module.exports = { aggregateMonthlyWages };