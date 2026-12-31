'use strict';

function integrityError(message) {
    const error = new Error(message);
    error.status = 409;
    error.code = 'PAYROLL_SNAPSHOT_INTEGRITY';
    return error;
}

function toCents(value) {
    const raw = String(value ?? '');

    if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) {
        throw integrityError('Invalid snapshot amount.');
    }

    return Math.round(Number(raw) * 100);
}

function validateAmounts(payment, snapshot, details) {
    const { paymentBasis } = require('./payroll-payment-classification');
    const legacy = details?.schema_version === 1 && payment.classification == null &&
        ['Salary', 'Bonus', 'Overtime'].includes(payment.payment_type);
    if (!legacy && (![2, 3].includes(details?.schema_version) ||
        !payment.classification || payment.classification !== details.classification)) {
        throw integrityError('Historical payment classification mismatch.');
    }
    const code = legacy && payment.payment_type === 'Bonus'
        ? 'AnnualBonus' : payment.classification ?? undefined;
    const basis = paymentBasis(payment.payment_type, code);
    if (code === 'OfficialParkingCost' && details.receipt_verified !== true) {
        throw integrityError('Parking reimbursement requires verified evidence.');
    }
    if (!legacy && Object.keys(basis).some(key => details.basis?.[key] !== basis[key])) {
        throw integrityError('Snapshot calculation basis mismatch.');
    }
    for (const [key, column] of Object.entries({
        epf: 'epf_eligible_wages', socso: 'socso_eligible_wages',
        eis: 'eis_eligible_wages', taxable: 'taxable_wages'
    })) {
        const expected = basis[key] ? toCents(payment.gross_amount) : 0;
        if (expected !== toCents(snapshot[column])) throw integrityError('Wage basis mismatch.');
    }
    for (const [key, column] of Object.entries({
        epf_amount: 'epf_employee', socso_amount: 'socso_employee',
        eis_amount: 'eis_employee', tax_amount: 'pcb_amount', net_pay: 'net_pay'
    })) {
        if (toCents(payment[key]) !== toCents(snapshot[column])) {
            throw integrityError('Payment deductions differ from the stored snapshot.');
        }
    }
    if (details.schema_version === 3) {
        const eligible = details.eligibility?.skbbk_eligible;

        if (typeof eligible !== 'boolean') {
            throw integrityError('Missing SKBBK eligibility.');
        }

        if (
            typeof payment.payment_period !== 'string' ||
            !/^\d{4}-(0[1-9]|1[0-2])$/.test(payment.payment_period) ||
            (payment.payment_period < '2026-06' && eligible)
        ) {
            throw integrityError('Invalid SKBBK payroll period.');
        }

        const expectedWages = eligible
            ? toCents(snapshot.socso_eligible_wages)
            : 0;

        const employee = toCents(snapshot.skbbk_employee);

        if (
            toCents(snapshot.skbbk_eligible_wages) !== expectedWages ||
            toCents(snapshot.skbbk_employer) !== 0 ||
            toCents(payment.skbbk_amount) !== employee ||
            (!eligible && employee !== 0)
        ) {
            throw integrityError('SKBBK snapshot mismatch.');
        }

        const deductions =
            toCents(snapshot.epf_employee) +
            toCents(snapshot.socso_employee) +
            toCents(snapshot.eis_employee) +
            employee +
            toCents(snapshot.pcb_amount);

        if (
            toCents(payment.gross_amount) - deductions !==
            toCents(snapshot.net_pay)
        ) {
            throw integrityError('SKBBK net pay mismatch.');
        }
    } else if (
        snapshot.skbbk_employee != null ||
        snapshot.skbbk_employer != null ||
        snapshot.skbbk_eligible_wages != null ||
        payment.skbbk_amount != null
    ) {
        throw integrityError('Unexpected legacy SKBBK data.');
    }

    return { ...details, classification: basis.classification };
}

function validateHistoricalSnapshot(payment, snapshot, month) {
    if (!payment || !snapshot || !month) {
        throw integrityError('Missing historical calculation data.');
    }

    if (
        payment.status !== 'Approved' ||
        snapshot.payroll_payment_id !== payment.id ||
        snapshot.monthly_record_id !== month.id ||
        payment.employee_id !== month.employee_id ||
        payment.payment_period !== month.payroll_month.slice(0, 7)
    ) {
        throw integrityError('Historical snapshot identity mismatch.');
    }

    if (
        !Number.isSafeInteger(snapshot.calculation_version) ||
        snapshot.calculation_version <= 0 ||
        snapshot.calculation_version > month.calculation_version
    ) {
        throw integrityError('Invalid historical calculation version.');
    }

    const gross = toCents(snapshot.gross_amount);

    if (
        gross === 0 ||
        gross !== toCents(payment.gross_amount)
    ) {
        throw integrityError('Historical gross amount mismatch.');
    }

    for (const field of [
        'epf_eligible_wages',
        'socso_eligible_wages',
        'eis_eligible_wages',
        'taxable_wages'
    ]) {
        if (toCents(snapshot[field]) > gross) {
            throw integrityError('Historical eligible wages exceed gross.');
        }
    }

    let deductions = toCents(snapshot.pcb_amount);

    if (snapshot.skbbk_employee != null) {
        deductions += toCents(snapshot.skbbk_employee);
    }

    for (const type of ['epf', 'socso', 'eis']) {
        deductions += toCents(snapshot[type + '_employee']);
        toCents(snapshot[type + '_employer']);
    }

    if (
        deductions > gross ||
        gross - deductions !== toCents(snapshot.net_pay)
    ) {
        throw integrityError('Historical net pay mismatch.');
    }

    let details;

    try {
        details =
            typeof snapshot.calculation_details === 'string'
            ? JSON.parse(snapshot.calculation_details)
            : snapshot.calculation_details;
    } catch {
        throw integrityError('Invalid historical calculation metadata.');
    }

    if (
        !details ||
        ![1, 2, 3].includes(details.schema_version) ||
        details.contribution_basis !== 'Incremental' ||
        details.payment_period !== payment.payment_period ||
        details.payment_type !== payment.payment_type
    ) {
        throw integrityError('Historical calculation metadata mismatch.');
    }

    return validateAmounts(payment, snapshot, details);
}

module.exports = { validateHistoricalSnapshot, validateAmounts };