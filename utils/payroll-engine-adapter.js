'use strict';

const {
    calculatePayroll
} = require('./payroll-calculation-engine');

const {
    saveCalculationSnapshot
} = require('./payroll-snapshot-storage');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_ADAPTER_INVALID';
    throw error;
}

function decimal(cents) {
    if (!Number.isSafeInteger(cents) || cents < 0) {
        invalid('Invalid calculated monetary amount.');
    }

    return (
        Math.floor(cents / 100) +
        '.' +
        String(cents % 100).padStart(2, '0')
    );
}

function formatPayrollDeductions(result) {
    if (
        !result ||
        !result.contributions ||
        !result.contributions.epf ||
        !result.contributions.socso ||
        !result.contributions.eis ||
        !result.contributions.skbbk
    ) {
        invalid('Incomplete payroll calculation.');
    }

    const c = result.contributions;

    const gross = decimal(result.gross_cents);
    const epf = decimal(c.epf.employee_cents);
    const socso = decimal(c.socso.employee_cents);
    const eis = decimal(c.eis.employee_cents);
    const skbbk = decimal(c.skbbk.employee_cents);

    if (c.skbbk.employer_cents !== 0) {
        invalid('Invalid SKBBK employer contribution.');
    }

    const tax = decimal(result.pcb_cents);
    const net = decimal(result.net_pay_cents);

    const deductions =
        c.epf.employee_cents +
        c.socso.employee_cents +
        c.eis.employee_cents +
        c.skbbk.employee_cents +
        result.pcb_cents;

    if (
        !Number.isSafeInteger(deductions) ||
        result.gross_cents - deductions !==
            result.net_pay_cents
    ) {
        invalid('Payroll deductions do not reconcile.');
    }

    return {
        gross_amount: gross,
        epf,
        socso,
        eis,
        skbbk,
        tax,
        net_pay: net,
        employer_epf: decimal(c.epf.employer_cents),
        employer_socso: decimal(c.socso.employer_cents),
        employer_eis: decimal(c.eis.employer_cents),
        employer_skbbk: decimal(c.skbbk.employer_cents),
        total_employee_deductions: decimal(deductions)
    };
}

async function preparePayrollCalculation(
    connection, payment
) {
    const calculation = await calculatePayroll(
        connection, payment
    );

    return {
        deductions: formatPayrollDeductions(calculation),
        calculation
    };
}

async function persistPayrollCalculation(
    connection, paymentId, prepared
) {
    if (
        !Number.isSafeInteger(paymentId) ||
        paymentId <= 0 ||
        !prepared ||
        !prepared.calculation
    ) {
        invalid('Invalid payroll snapshot request.');
    }

    const result = prepared.calculation;

    const expected = formatPayrollDeductions(result);

    for (const key of Object.keys(expected)) {
        if (
            !prepared.deductions ||
            prepared.deductions[key] !== expected[key]
        ) {
            invalid('Prepared payroll deductions were altered.');
        }
    }

    return saveCalculationSnapshot(
        connection,
        result.monthly_record,
        paymentId,
        result.wages,
        result.contributions,
        result.pcb_cents,
        result.calculation_details
    );
}

module.exports = {
    formatPayrollDeductions,
    preparePayrollCalculation,
    persistPayrollCalculation
};