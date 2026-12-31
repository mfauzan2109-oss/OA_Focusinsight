'use strict';

const {
    getVerifiedZakatHistory
} = require('./payroll-zakat-history');

const {
    getCombinedPcbHistory
} = require('./payroll-pcb-history');

const {
    calculatePcbWithVerifiedTp1
} = require('./payroll-tp1-reliefs');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_VERIFIED_PCB_INVALID';
    throw error;
}

async function calculateVerifiedPcb(connection, input) {
    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input)
    ) {
        invalid('Invalid PCB calculation input.');
    }

    const {
        employeeId,
        year,
        month
    } = input;

    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.length > 20 ||
        !Number.isInteger(year) ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
    ) {
        invalid('Invalid employee or payroll period.');
    }

    const current = {};

    const fields = [
        'currentNormalRemunerationCents',
        'currentAdditionalRemunerationCents',
        'currentNormalEpfCents',
        'currentAdditionalEpfCents'
    ];

    for (const field of fields) {
        const value = input[field];

        if (
            !Number.isSafeInteger(value) ||
            value < 0
        ) {
            invalid(`Invalid ${field}.`);
        }

        current[field] = value;
    }

    const zakat = await getVerifiedZakatHistory(
        connection, employeeId, year, month
    );

    const history = await getCombinedPcbHistory(
        connection,
        employeeId,
        year,
        month,
        zakat
    );

    const result = await calculatePcbWithVerifiedTp1(
        connection,
        {
            ...history,
            ...current
        }
    );

    if (history.currentZakatCents > 0) {
        const normal = result.calculation_details.normal_breakdown || result.calculation_details;
        if (history.currentZakatCents > normal.pcb_before_zakat_cents) {
            invalid('Zakat above normal monthly PCB requires manual reconciliation.');
        }
    }

    return {
        ...result,
        verified_history: history,
        zakat_record_ids: zakat.record_ids
    };
}

module.exports = {
    calculateVerifiedPcb
};