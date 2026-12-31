'use strict';

const {
    aggregateMonthlyWages
} = require('./payroll-monthly-aggregation');

const {
    calculateContribution
} = require('./payroll-contribution-calculator');

const {
    validateEmployeeEligibility
} = require('./payroll-employee-eligibility');

function contributionError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_MONTHLY_CALCULATION_INVALID';
    return error;
}

async function calculateMonthlyContributions(
    connection,
    profile,
    paymentPeriod,
    payments
) {
    const eligibility = validateEmployeeEligibility(
        profile,
        paymentPeriod
    );

    const wages = aggregateMonthlyWages(payments);
    const effectiveDate = paymentPeriod + '-01';

    const hasBonus = payments.some(
        p => p.payment_type === 'Bonus'
    );

    const regularPayments = payments.filter(
        p => p.payment_type !== 'Bonus'
    );

    if (hasBonus && !regularPayments.length) {
        throw contributionError(
            'Bonus requires regular monthly wages.'
        );
    }

    const regularEpfWages = hasBonus
        ? aggregateMonthlyWages(
            regularPayments
        ).epf_wages_cents
        : wages.epf_wages_cents;

    const bonusThreshold =
        hasBonus &&
        regularEpfWages <= 500000 &&
        wages.epf_wages_cents > 500000;

    let epf = await calculateContribution(
        connection,
        'EPF',
        eligibility.epf_category,
        wages.epf_wages_cents,
        effectiveDate
    );

    let epfBonusException = null;

    // KWSP Third Schedule October 2025. Parts E and F have no RM5,000 step.
    if (bonusThreshold && ['EPF_PART_A', 'EPF_PART_C'].includes(eligibility.epf_category)) {
        const perThousand = eligibility.epf_category === 'EPF_PART_A' ? 130n : 65n;
        const employerCents = Number(
            (
                (BigInt(wages.epf_wages_cents) * perThousand + 99999n)
                / 100000n
            ) * 100n
        );

        epfBonusException = {
            category: eligibility.epf_category,
            regular_wages_cents: regularEpfWages,
            combined_wages_cents: wages.epf_wages_cents,
            employer_rate_percent: Number(perThousand) / 10,
            standard_employer_cents: epf.employer_cents,
            adjusted_employer_cents: employerCents,
            source: 'KWSP Third Schedule October 2025'
        };

        epf = {
            ...epf,
            employer_cents: employerCents
        };
    }

    const socso = await calculateContribution(
        connection,
        'SOCSO',
        eligibility.socso_category,
        wages.socso_wages_cents,
        effectiveDate
    );

    const eis = eligibility.eis_eligible
        ? await calculateContribution(
            connection,
            'EIS',
            'EIS_STANDARD',
            wages.eis_wages_cents,
            effectiveDate
        )
        : {
            employee_cents: 0,
            employer_cents: 0,
            rate_id: null
        };

    const skbbk = eligibility.skbbk_eligible
        ? await calculateContribution(
            connection,
            'SKBBK',
            'SKBBK_STANDARD',
            wages.socso_wages_cents,
            effectiveDate
        )
        : {
            employee_cents: 0,
            employer_cents: 0,
            rate_id: null
        };

    if (skbbk.employer_cents !== 0) {
        throw contributionError(
            'Unexpected SKBBK employer contribution.'
        );
    }

    const employeeTotal =
        epf.employee_cents +
        socso.employee_cents +
        eis.employee_cents + skbbk.employee_cents;

    const employerTotal =
        epf.employer_cents +
        socso.employer_cents +
        eis.employer_cents + skbbk.employer_cents;

    const netBeforePcb =
        wages.gross_cents - employeeTotal;

    if (
        !Number.isSafeInteger(employeeTotal) ||
        !Number.isSafeInteger(employerTotal) ||
        !Number.isSafeInteger(netBeforePcb) ||
        netBeforePcb < 0
    ) {
        throw contributionError(
            'Invalid monthly contribution totals.'
        );
    }

    return {
        payment_period: paymentPeriod,
        effective_date: effectiveDate,
        eligibility,
        wages,
        epf_bonus_exception: epfBonusException,
        epf,
        socso,
        eis,
        skbbk,
        employee_contributions_cents: employeeTotal,
        employer_contributions_cents: employerTotal,
        net_before_pcb_cents: netBeforePcb
    };
}

module.exports = { calculateMonthlyContributions };