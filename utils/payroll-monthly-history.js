'use strict';

const { validateHistoricalSnapshot } = require('./payroll-snapshot-integrity');

function historyError(message) {
    const error = new Error(message);
    error.status = 409;
    error.code = 'PAYROLL_HISTORY_CONFLICT';
    return error;
}

// Caller must hold the monthly record lock
// on the same transaction connection.
async function getMonthlyHistory(connection, monthlyRecord) {
    const [rows] = await connection.query(`
        SELECT
            id,
            employee_id,
            payment_period,
            payment_type, classification,
            epf_amount, socso_amount, eis_amount, skbbk_amount, tax_amount, net_pay,
            gross_amount,
            status,
            payment_status
        FROM payroll_payment_requests
        WHERE employee_id = ?
          AND payment_period = ?
        ORDER BY id
        FOR UPDATE
    `, [
        monthlyRecord.employee_id,
        monthlyRecord.payroll_month.slice(0, 7)
    ]);

    const [[ledger]] = await connection.query(`
        SELECT COUNT(*) AS entries, MAX(s.calculation_version) AS latest,
               COUNT(DISTINCT s.payroll_payment_id) AS requests
        FROM payroll_calculation_snapshots s
        WHERE s.monthly_record_id = ?
    `, [monthlyRecord.id]);
    if (ledger.entries !== monthlyRecord.calculation_version ||
        ledger.entries !== ledger.requests ||
        (ledger.entries && ledger.latest !== monthlyRecord.calculation_version)) {
        throw historyError('Payroll ledger versions require reconciliation.');
    }

    const approved = [];

    for (const row of rows) {
        if (row.status === 'Rejected') {
            continue;
        }

        if (row.status === 'Pending') {
            throw historyError(
                'Another payroll request is pending for this month.'
            );
        }

        if (row.status !== 'Approved') {
            throw historyError('Unexpected payroll request status.');
        }

        const [snapshots] = await connection.query(`
            SELECT *
            FROM payroll_calculation_snapshots
            WHERE monthly_record_id = ?
              AND payroll_payment_id = ?
            ORDER BY calculation_version DESC
            FOR UPDATE
        `, [monthlyRecord.id, row.id]);

        if (snapshots.length !== 1) {
            throw historyError(
                'Approved payroll request requires reconciliation: ' +
                row.id
            );
        }

        const snapshot = snapshots[0];

        if (
            snapshot.calculation_version >
            monthlyRecord.calculation_version
        ) {
            throw historyError(
                'Invalid payroll snapshot version.'
            );
        }

        if (
            Number(snapshot.gross_amount) !==
            Number(row.gross_amount)
        ) {
            throw historyError(
                'Payroll snapshot gross amount mismatch.'
            );
        }

        const details = validateHistoricalSnapshot(row, snapshot, monthlyRecord);
        approved.push({ payment: row, snapshot, details });
    }

    return approved;
}

module.exports = { getMonthlyHistory };