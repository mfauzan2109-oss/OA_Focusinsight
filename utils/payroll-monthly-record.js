'use strict';

function monthlyError(message) {
    const error = new Error(message);
    error.status = 409;
    error.code = 'PAYROLL_MONTHLY_CONFLICT';
    return error;
}

// Caller must use an active transaction on the same connection.
async function lockMonthlyRecord(connection, employeeId, paymentPeriod) {
    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.length > 20
    ) {
        throw monthlyError('Invalid employee ID.');
    }

    if (
        typeof paymentPeriod !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(paymentPeriod)
    ) {
        throw monthlyError('Invalid payroll period.');
    }

    const [[transaction]] = await connection.query(
        `
        SELECT COUNT(*) AS active
        FROM performance_schema.events_transactions_current e
        JOIN performance_schema.threads t
            ON t.THREAD_ID = e.THREAD_ID
        WHERE t.PROCESSLIST_ID = CONNECTION_ID()
          AND e.STATE = 'ACTIVE'
          AND e.AUTOCOMMIT = 'NO'
        `
    );

    if (Number(transaction.active) !== 1) {
        throw monthlyError('Active payroll transaction required.');
    }

    const month = paymentPeriod + '-01';

    await connection.query(`
        INSERT INTO payroll_monthly_records
            (employee_id, payroll_month)
        VALUES (?, ?)
        ON DUPLICATE KEY UPDATE id = id
    `, [employeeId, month]);

    const [rows] = await connection.query(`
        SELECT
            id,
            employee_id,
            DATE_FORMAT(payroll_month, '%Y-%m-%d') AS payroll_month,
            status,
            calculation_version
        FROM payroll_monthly_records
        WHERE employee_id = ?
          AND payroll_month = ?
        FOR UPDATE
    `, [employeeId, month]);

    if (rows.length !== 1) {
        throw monthlyError('Monthly payroll record unavailable.');
    }

    const record = rows[0];

    if (record.status !== 'Open') {
        throw monthlyError('Payroll month has been finalized.');
    }

    return record;
}

module.exports = { lockMonthlyRecord };