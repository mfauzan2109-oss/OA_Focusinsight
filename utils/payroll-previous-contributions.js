'use strict';

function historyError(message) {
    const error = new Error(message);
    error.status = 409;
    error.code = 'PAYROLL_PREVIOUS_CONTRIBUTIONS_INVALID';
    return error;
}

function toCents(value) {
    const raw = String(value ?? '');

    if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) {
        throw historyError('Invalid historical contribution amount.');
    }

    const cents = Math.round(Number(raw) * 100);

    if (!Number.isSafeInteger(cents)) {
        throw historyError('Historical contribution exceeds limit.');
    }

    return cents;
}

function aggregatePreviousContributions(history) {
    if (!Array.isArray(history)) {
        throw historyError('Invalid payroll history.');
    }

    const result = {
        epf: {
            employee_cents: 0,
            employer_cents: 0
        },
        socso: {
            employee_cents: 0,
            employer_cents: 0
        },
        eis: {
            employee_cents: 0,
            employer_cents: 0
        },
        skbbk: {
            employee_cents: 0,
            employer_cents: 0
        },
        pcb_cents: 0
    };

    const seen = new Set();

    function add(current, value) {
        const total = current + toCents(value);

        if (!Number.isSafeInteger(total)) {
            throw historyError('Historical total exceeds limit.');
        }

        return total;
    }

    for (const entry of history) {
        const payment = entry?.payment;
        const snapshot = entry?.snapshot;

        if (!payment || !snapshot) {
            throw historyError('Missing payment or snapshot.');
        }

        if (
            !Number.isSafeInteger(payment.id) ||
            payment.id <= 0
        ) {
            throw historyError('Invalid historical payment ID.');
        }

        if (seen.has(payment.id)) {
            throw historyError('Duplicate historical payment.');
        }

        if (payment.status !== 'Approved') {
            throw historyError('Historical payment is not approved.');
        }

        if (snapshot.payroll_payment_id !== payment.id) {
            throw historyError('Snapshot payment mismatch.');
        }

        seen.add(payment.id);

        for (const type of ['epf', 'socso', 'eis']) {
            result[type].employee_cents = add(
                result[type].employee_cents,
                snapshot[type + '_employee']
            );

            result[type].employer_cents = add(
                result[type].employer_cents,
                snapshot[type + '_employer']
            );
        }

        const period = payment.payment_period;

        if (
            typeof period !== 'string' ||
            !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)
        ) {
            throw historyError('Invalid historical payroll period.');
        }

        const legacySkbbk =
            snapshot.skbbk_employee == null &&
            snapshot.skbbk_employer == null;

        if (legacySkbbk) {
            if (period >= '2026-06') {
                throw historyError(
                    'Historical SKBBK requires reconciliation.'
                );
            }
        } else {
            const employee = toCents(snapshot.skbbk_employee);
            const employer = toCents(snapshot.skbbk_employer);

            if (
                employer !== 0 ||
                (period < '2026-06' && employee !== 0)
            ) {
                throw historyError(
                    'Invalid historical SKBBK contribution.'
                );
            }

            result.skbbk.employee_cents = add(
                result.skbbk.employee_cents,
                snapshot.skbbk_employee
            );
        }

        result.pcb_cents = add(
            result.pcb_cents,
            snapshot.pcb_amount
        );
    }

    return result;
}

module.exports = { aggregatePreviousContributions };