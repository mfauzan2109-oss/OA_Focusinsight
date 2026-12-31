'use strict';

const {
    findContributionRate
} = require('./payroll-contribution-rates');

function calculationError(message) {
    const error = new Error(message);
    error.status = 503;
    error.code = 'PAYROLL_CALCULATION_UNAVAILABLE';
    return error;
}

function toCents(value) {
    const raw = String(value ?? '');

    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
        throw calculationError('Invalid contribution amount.');
    }

    const cents = Math.round(Number(raw) * 100);

    if (!Number.isSafeInteger(cents)) {
        throw calculationError('Contribution amount exceeds limit.');
    }

    return cents;
}

async function calculateContribution(
    connection,
    contributionType,
    employeeCategory,
    wageCents,
    effectiveDate
) {
    if (!['EPF', 'SOCSO', 'EIS', 'SKBBK'].includes(contributionType)) {
        throw calculationError('Unsupported contribution type.');
    }

    if (!Number.isSafeInteger(wageCents) || wageCents < 0) {
        throw calculationError('Invalid eligible wages.');
    }

    if (wageCents === 0) {
        return {
            employee_cents: 0,
            employer_cents: 0,
            rate_id: null
        };
    }

    const rate = await findContributionRate(
        connection,
        contributionType,
        employeeCategory,
        (wageCents / 100).toFixed(2),
        effectiveDate
    );

    if (rate.calculation_method === 'Percentage') {
        if (
            contributionType !== 'EPF' ||
            !['EPF_PART_A', 'EPF_PART_C',
              'EPF_PART_E', 'EPF_PART_F'].includes(employeeCategory)
        ) {
            throw calculationError(
                'Unsupported percentage contribution.'
            );
        }

        if (
            employeeCategory !== 'EPF_PART_F' &&
            wageCents <= 2000000
        ) {
            throw calculationError(
                'Invalid EPF percentage wage bracket.'
            );
        }

        function percentageContribution(value) {
            const raw = String(value ?? '');

            if (!/^(0(\.\d{1,6})?|1(\.0{1,6})?)$/.test(raw)) {
                throw calculationError(
                    'Invalid contribution percentage.'
                );
            }

            const [whole, fraction = ''] = raw.split('.');
            const units =
                BigInt(whole) * 1000000n +
                BigInt(fraction.padEnd(6, '0'));

            const numerator = BigInt(wageCents) * units;
            const denominator = 100000000n;

            const ringgit =
                (numerator + denominator - 1n) / denominator;

            const cents = Number(ringgit * 100n);

            if (!Number.isSafeInteger(cents)) {
                throw calculationError(
                    'Contribution amount exceeds limit.'
                );
            }

            return cents;
        }

        return {
            employee_cents:
                percentageContribution(rate.employee_rate),
            employer_cents:
                percentageContribution(rate.employer_rate),
            rate_id: rate.id
        };
    }

    if (rate.calculation_method !== 'Fixed') {
        throw calculationError(
            'Unsupported contribution calculation method.'
        );
    }

    return {
        employee_cents: toCents(rate.employee_amount),
        employer_cents: toCents(rate.employer_amount),
        rate_id: rate.id
    };
}

module.exports = { calculateContribution };