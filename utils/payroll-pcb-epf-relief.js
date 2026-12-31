'use strict';

function calculateEpfRelief({
    year,
    month,
    previousEpfCents,
    currentNormalEpfCents,
    currentAdditionalEpfCents
}) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_EPF_INVALID';
        throw error;
    }

    if (year !== 2027) {
        invalid('Unsupported EPF relief assessment year.');
    }

    if (!Number.isInteger(month) || month < 1 || month > 12) {
        invalid('Invalid assessment month.');
    }

    for (const amount of [
        previousEpfCents,
        currentNormalEpfCents,
        currentAdditionalEpfCents
    ]) {
        if (!Number.isSafeInteger(amount) || amount < 0) {
            invalid('Invalid EPF contribution amount.');
        }
    }

    const limit = 400000;
    const n = 12 - month;

    const K = Math.min(previousEpfCents, limit);

    const K1 = Math.min(
        currentNormalEpfCents,
        limit - K
    );

    const Kt = Math.min(
        currentAdditionalEpfCents,
        limit - K - K1
    );

    const remaining = limit - K - K1 - Kt;

    const K2 = n === 0
        ? 0
        : Math.min(
            K1,
            Math.floor(remaining / n)
        );

    const projectedFuture = K2 * n;

    return {
        assessment_year: year,
        assessment_month: month,
        annual_limit_cents: limit,
        remaining_months: n,
        K_cents: K,
        K1_cents: K1,
        Kt_cents: Kt,
        K2_cents: K2,
        projected_future_epf_cents: projectedFuture,
        total_qualifying_epf_cents:
            K + K1 + Kt + projectedFuture
    };
}

module.exports = { calculateEpfRelief };