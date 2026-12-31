'use strict';

function incrementalError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_INCREMENTAL_INVALID';
    return error;
}

function validateAmount(value) {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw incrementalError('Invalid contribution amount.');
    }

    return value;
}

function calculateIncrementalContributions(
    monthly,
    previous,
    currentGrossCents
) {
    validateAmount(currentGrossCents);

    if (currentGrossCents === 0) {
        throw incrementalError('Current gross amount must be positive.');
    }

    if (!monthly || !previous) {
        throw incrementalError('Contribution totals are required.');
    }

    const result = {};
    let employeeTotal = 0;
    let employerTotal = 0;

    for (const type of ['epf', 'socso', 'eis', 'skbbk']) {
        if (!monthly[type] || !previous[type]) {
            throw incrementalError(
                'Missing contribution totals: ' + type
            );
        }

        const employee =
            validateAmount(monthly[type].employee_cents) -
            validateAmount(previous[type].employee_cents);

        const employer =
            validateAmount(monthly[type].employer_cents) -
            validateAmount(previous[type].employer_cents);

        if (employee < 0 || employer < 0) {
            throw incrementalError(
                'Negative contribution adjustment requires review.'
            );
        }

        result[type] = {
            employee_cents: employee,
            employer_cents: employer,
            rate_id: monthly[type].rate_id
        };

        employeeTotal += employee;
        employerTotal += employer;
    }

    validateAmount(employeeTotal);
    validateAmount(employerTotal);

    const netBeforePcb = currentGrossCents - employeeTotal;

    if (netBeforePcb < 0) {
        throw incrementalError(
            'Contributions exceed current gross payment.'
        );
    }

    return {
        ...result,
        gross_cents: currentGrossCents,
        employee_contributions_cents: employeeTotal,
        employer_contributions_cents: employerTotal,
        net_before_pcb_cents: netBeforePcb
    };
}

module.exports = { calculateIncrementalContributions };