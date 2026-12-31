'use strict';

function wageError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_WAGE_INVALID';
    return error;
}

function classifyEligibleWages(paymentType, grossAmount, classification) {
    const raw = String(grossAmount ?? '').trim();

    if (!/^\d{1,8}(\.\d{1,2})?$/.test(raw)) {
        throw wageError('Invalid gross amount.');
    }

    const amount = Math.round(Number(raw) * 100);

    if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw wageError('Gross amount must be positive.');
    }

    const basis = require('./payroll-payment-classification')
        .paymentBasis(paymentType, classification);

    return {
        gross_cents: amount,
        epf_wages_cents: basis.epf ? amount : 0,
        socso_wages_cents: basis.socso ? amount : 0,
        eis_wages_cents: basis.eis ? amount : 0,
        taxable_wages_cents: basis.taxable ? amount : 0,
        remuneration_type: basis.remuneration
    };
}

module.exports = { classifyEligibleWages };