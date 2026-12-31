'use strict';

function roundPcbAmount(numerator, denominator) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_PCB_ROUNDING_INVALID';
        throw error;
    }

    if (
        typeof numerator !== 'bigint' ||
        typeof denominator !== 'bigint' ||
        denominator <= 0n
    ) {
        invalid('Invalid PCB rounding input.');
    }

    if (numerator <= 0n) {
        return 0;
    }

    const truncatedCents = numerator / denominator;

    const roundedCents =
        ((truncatedCents + 4n) / 5n) * 5n;

    if (roundedCents > BigInt(Number.MAX_SAFE_INTEGER)) {
        invalid('PCB amount exceeds safe limits.');
    }

    return Number(roundedCents);
}

module.exports = { roundPcbAmount };