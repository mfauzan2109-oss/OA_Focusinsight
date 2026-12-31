'use strict';

function snapshotError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_SNAPSHOT_INVALID';
    return error;
}

function validateCents(value) {
    if (
        !Number.isSafeInteger(value) ||
        value < 0 ||
        value > 999999999999
    ) {
        throw snapshotError('Invalid snapshot amount.');
    }

    return value;
}

function decimal(value) {
    return (validateCents(value) / 100).toFixed(2);
}

function prepareSnapshotData(
    wages,
    incremental,
    pcbCents,
    details
) {
    if (!wages || !incremental || !details) {
        throw snapshotError('Missing calculation data.');
    }

    const gross = validateCents(wages.gross_cents);

    if (
        gross === 0 ||
        gross !== incremental.gross_cents
    ) {
        throw snapshotError('Invalid snapshot gross amount.');
    }

    for (const field of [
        'epf_wages_cents',
        'socso_wages_cents',
        'eis_wages_cents',
        'taxable_wages_cents'
    ]) {
        if (validateCents(wages[field]) > gross) {
            throw snapshotError(
                'Eligible wages exceed gross amount.'
            );
        }
    }

    const snapshot = {
        gross_amount: decimal(gross),
        epf_eligible_wages: decimal(wages.epf_wages_cents),
        socso_eligible_wages: decimal(wages.socso_wages_cents),
        eis_eligible_wages: decimal(wages.eis_wages_cents),
        taxable_wages: decimal(wages.taxable_wages_cents)
    };

    if (
        typeof details.eligibility?.skbbk_eligible !== 'boolean' ||
        !incremental.skbbk ||
        incremental.skbbk.employer_cents !== 0 ||
        (!details.eligibility.skbbk_eligible &&
            incremental.skbbk.employee_cents !== 0)
    ) {
        throw snapshotError('Invalid SKBBK calculation data.');
    }

    snapshot.skbbk_eligible_wages = decimal(
        details.eligibility.skbbk_eligible
            ? wages.socso_wages_cents
            : 0
    );

    let employeeTotal = 0;
    let employerTotal = 0;

    for (const type of ['epf', 'socso', 'eis', 'skbbk']) {
        const contribution = incremental[type];

        if (!contribution) {
            throw snapshotError('Missing contribution data.');
        }

        const employee = validateCents(
            contribution.employee_cents
        );

        const employer = validateCents(
            contribution.employer_cents
        );

        snapshot[type + '_employee'] = decimal(employee);
        snapshot[type + '_employer'] = decimal(employer);

        employeeTotal += employee;
        employerTotal += employer;
    }

    validateCents(employeeTotal);
    validateCents(employerTotal);

    if (
        employeeTotal !==
            incremental.employee_contributions_cents ||
        employerTotal !==
            incremental.employer_contributions_cents
    ) {
        throw snapshotError('Contribution totals mismatch.');
    }

    const netBeforePcb = gross - employeeTotal;

    if (
        netBeforePcb !== incremental.net_before_pcb_cents
    ) {
        throw snapshotError('Net contribution amount mismatch.');
    }

    const pcb = validateCents(pcbCents);
    const net = netBeforePcb - pcb;

    if (net < 0) {
        throw snapshotError('Deductions exceed gross payment.');
    }

    snapshot.pcb_amount = decimal(pcb);
    snapshot.net_pay = decimal(net);

    try {
        snapshot.calculation_details = JSON.stringify({
            ...details,
            schema_version: 3,
            contribution_basis: 'Incremental',
            rate_ids: {
                epf: incremental.epf.rate_id ?? null,
                socso: incremental.socso.rate_id ?? null,
                eis: incremental.eis.rate_id ?? null,
                skbbk: incremental.skbbk.rate_id ?? null
            }
        });
    } catch {
        throw snapshotError('Invalid calculation details.');
    }

    return snapshot;
}

module.exports = { prepareSnapshotData };