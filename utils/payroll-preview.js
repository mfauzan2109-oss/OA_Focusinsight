'use strict';

const {
    preparePayrollCalculation
} = require('./payroll-engine-adapter');

async function previewPayroll(connection, payment) {
    // Requires a dedicated, idle database connection.
    await connection.beginTransaction();

    try {
        const prepared = await preparePayrollCalculation(
            connection,
            payment
        );

        return {
            employee_id: prepared.calculation.employee_id,
            payment_period: prepared.calculation.payment_period,
            payment_type: prepared.calculation.payment_type,
            basis: prepared.calculation.calculation_details.basis,
            deductions: prepared.deductions,
            preview_only: true,
            production_verified: false
        };
    } finally {
        await connection.rollback();
    }
}

module.exports = { previewPayroll };