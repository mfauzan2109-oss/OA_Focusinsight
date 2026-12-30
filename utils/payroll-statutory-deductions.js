'use strict';

async function calculateStatutoryDeductions(connection, payroll) {
    const error = new Error(
        'Statutory deduction calculation is not configured.'
    );

    error.status = 503;
    error.code = 'PAYROLL_CALCULATION_UNAVAILABLE';

    throw error;
}

module.exports = {
    calculateStatutoryDeductions
};