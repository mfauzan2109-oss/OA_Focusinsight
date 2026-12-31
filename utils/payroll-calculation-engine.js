'use strict';

const { paymentBasis } = require('./payroll-payment-classification');

const {
    getVerifiedPayrollProfile
} = require('./payroll-employee-profile');

const {
    lockMonthlyRecord
} = require('./payroll-monthly-record');

const {
    getMonthlyHistory
} = require('./payroll-monthly-history');

const {
    calculateMonthlyContributions
} = require('./payroll-monthly-contributions');

const {
    aggregatePreviousContributions
} = require('./payroll-previous-contributions');

const {
    calculateIncrementalContributions
} = require('./payroll-incremental-contributions');

const {
    calculateVerifiedPcb
} = require('./payroll-verified-pcb');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_ENGINE_INVALID';
    throw error;
}

async function calculatePayroll(connection, payment) {
    if (
        !payment ||
        typeof payment !== 'object' ||
        Array.isArray(payment)
    ) {
        invalid('Invalid payroll payment.');
    }

    const {
        employee_id,
        payment_period,
        payment_type,
        gross_amount
    } = payment;

    if (
        typeof employee_id !== 'string' ||
        !employee_id.trim() ||
        employee_id.length > 20 ||
        typeof payment_period !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(payment_period)
    ) {
        invalid('Invalid employee or payment period.');
    }

    const basis = paymentBasis(payment_type, payment.classification);

    if (
        typeof gross_amount !== 'string' ||
        !/^\d{1,8}(\.\d{1,2})?$/.test(gross_amount)
    ) {
        invalid('Invalid gross amount.');
    }

    const [whole, fraction = ''] = gross_amount.split('.');

    const grossCents =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (!Number.isSafeInteger(grossCents) || grossCents <= 0) {
        invalid('Invalid gross amount.');
    }

    const [year, month] = payment_period
        .split('-')
        .map(Number);

    // Serialize all months and profile verification for the same employee.
    const [[employee]] = await connection.query(
        'SELECT user_id FROM users WHERE user_id = ? FOR UPDATE', [employee_id]
    );
    if (employee?.user_id !== employee_id) invalid('Invalid employee ID.');
    const [later] = await connection.query(`
        SELECT id FROM payroll_payment_requests
        WHERE employee_id = ? AND payment_period > ? AND status <> 'Rejected'
        LIMIT 1 FOR UPDATE
    `, [employee_id, payment_period]);
    if (later.length) invalid('A later payroll period already exists for this employee.');
    const [[revision]] = await connection.query(`
        SELECT id, effective_period FROM payroll_profile_revisions
        WHERE employee_id = ? ORDER BY id DESC LIMIT 1
    `, [employee_id]);
    if (revision && revision.effective_period > payment_period) {
        invalid('The verified profile takes effect after this payroll month.');
    }

    const profile = await getVerifiedPayrollProfile(
        connection,
        employee_id
    );

    const monthlyRecord = await lockMonthlyRecord(
        connection,
        employee_id,
        payment_period
    );

    const history = await getMonthlyHistory(
        connection,
        monthlyRecord
    );

    if (history.length && payment_type === 'Salary') {
        invalid('Duplicate monthly salary is not supported.');
    }

    if (payment_type !== 'Salary') {
        const salaries = history.filter(
            item => item.payment.payment_type === 'Salary'
        );

        if (salaries.length !== 1) {
            invalid('Additional remuneration requires one completed monthly salary.');
        }

        for (const item of history) {
            if (item.payment.payment_status !== 'Paid') {
                invalid('Existing payroll requires reconciliation.');
            }
        }

        const [dates] = await connection.query(`
            SELECT
                id,
                DATE_FORMAT(
                    actual_payment_date, '%Y-%m'
                ) AS paid_month
            FROM payroll_payment_requests
            WHERE employee_id = ?
              AND payment_period = ?
              AND status = 'Approved'
            FOR UPDATE
        `, [employee_id, payment_period]);

        if (
            dates.length !== history.length ||
            dates.some(row => row.paid_month !== payment_period)
        ) {
            invalid('Existing payroll payment dates require reconciliation.');
        }
    }

    const priorPayments = history.map(item => ({
        id: Number(item.payment.id),
        payment_type: item.payment.payment_type,
        gross_amount: String(item.payment.gross_amount),
        classification: item.details.classification
    }));

    const nextId = Math.max(
        0, ...priorPayments.map(item => item.id)
    ) + 1;

    const currentPayment = {
        id: nextId,
        payment_type,
        gross_amount,
        classification: basis.classification
    };

    const monthly = await calculateMonthlyContributions(
        connection,
        profile,
        payment_period,
        [...priorPayments, currentPayment]
    );

    const currentWages = require(
        './payroll-monthly-aggregation'
    ).aggregateMonthlyWages([currentPayment]);

    const previous = aggregatePreviousContributions(
        history
    );

    const incremental = calculateIncrementalContributions(
        monthly,
        previous,
        grossCents
    );

    const normalPayments = [...priorPayments, currentPayment]
        .filter(p => paymentBasis(p.payment_type, p.classification).remuneration === 'Normal');

    const normalContributions =
        await calculateMonthlyContributions(
            connection,
            profile,
            payment_period,
            normalPayments
        );

    const normalEpf =
        normalContributions.epf.employee_cents;

    const additionalEpf =
        monthly.epf.employee_cents - normalEpf;

    if (
        !Number.isSafeInteger(additionalEpf) ||
        additionalEpf < 0
    ) {
        invalid('Invalid additional EPF allocation.');
    }

    const pcb = await calculateVerifiedPcb(
        connection,
        {
            employeeId: employee_id,
            year,
            month,
            currentNormalRemunerationCents:
                monthly.wages.normal_remuneration_cents,
            currentAdditionalRemunerationCents:
                monthly.wages.additional_remuneration_cents,
            currentNormalEpfCents: normalEpf,
            currentAdditionalEpfCents: additionalEpf
        }
    );

    if (
        !Number.isSafeInteger(pcb.pcb_cents) ||
        pcb.pcb_cents < 0
    ) {
        invalid('Invalid calculated PCB.');
    }

    const incrementalPcb =
        pcb.pcb_cents - previous.pcb_cents;

    if (
        !Number.isSafeInteger(incrementalPcb) ||
        incrementalPcb < 0
    ) {
        invalid('PCB adjustment requires manual reconciliation.');
    }

    const netCents =
        incremental.net_before_pcb_cents -
        incrementalPcb;

    if (!Number.isSafeInteger(netCents) || netCents < 0) {
        invalid('Deductions exceed gross salary.');
    }

    return {
        employee_id,
        payment_period,
        payment_type,
        monthly_record: monthlyRecord,
        wages: currentWages,
        contributions: incremental,
        pcb_cents: incrementalPcb,
        gross_cents: grossCents,
        net_pay_cents: netCents,
        calculation_details: {
            payment_period,
            payment_type,
            classification: basis.classification,
            basis,
            receipt_verified: basis.classification === 'OfficialParkingCost' &&
                payment.receipt_verified === true,
            profile_revision: revision?.id ?? null,
            profile_verified_at: profile.verified_at,
            eligibility: monthly.eligibility,
            monthly_wages: monthly.wages,
            epf_bonus_exception: monthly.epf_bonus_exception,
            normal_epf_cents: normalEpf,
            additional_epf_cents: additionalEpf,
            previous_pcb_cents: previous.pcb_cents,
            incremental_pcb_cents: incrementalPcb,
            pcb
        }
    };
}

module.exports = {
    calculatePayroll
};