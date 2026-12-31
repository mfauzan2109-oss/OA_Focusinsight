'use strict';

const {
    lockMonthlyRecord
} = require('./payroll-monthly-record');

const {
    prepareSnapshotData
} = require('./payroll-snapshot-data');

function storageError(message) {
    const error = new Error(message);
    error.status = 409;
    error.code = 'PAYROLL_SNAPSHOT_CONFLICT';
    return error;
}

async function saveCalculationSnapshot(
    connection,
    monthlyRecord,
    paymentId,
    wages,
    incremental,
    pcbCents,
    details
) {
    if (
        !Number.isSafeInteger(paymentId) ||
        paymentId <= 0
    ) {
        throw storageError('Invalid payroll payment ID.');
    }

    const snapshot = prepareSnapshotData(
        wages,
        incremental,
        pcbCents,
        details
    );

    const locked = await lockMonthlyRecord(
        connection,
        monthlyRecord.employee_id,
        monthlyRecord.payroll_month.slice(0, 7)
    );

    if (
        locked.id !== monthlyRecord.id ||
        locked.calculation_version !==
            monthlyRecord.calculation_version
    ) {
        throw storageError('Monthly calculation version changed.');
    }

    const [payments] = await connection.query(`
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
        WHERE id = ?
        FOR UPDATE
    `, [paymentId]);

    if (payments.length !== 1) {
        throw storageError('Payroll payment not found.');
    }

    const payment = payments[0];

    if (
        payment.employee_id !== locked.employee_id ||
        payment.payment_period !==
            locked.payroll_month.slice(0, 7)
    ) {
        throw storageError('Payroll employee or month mismatch.');
    }

    if (
        payment.status !== 'Pending' ||
        payment.payment_status !== 'Unpaid'
    ) {
        throw storageError('Payroll payment cannot be calculated.');
    }

    if (
        Number(payment.gross_amount) !==
        Number(snapshot.gross_amount)
    ) {
        throw storageError('Payroll gross amount mismatch.');
    }

    if (
        details.payment_period !== payment.payment_period ||
        details.payment_type !== payment.payment_type
    ) {
        throw storageError('Calculation metadata mismatch.');
    }

    require('./payroll-snapshot-integrity').validateAmounts(payment, snapshot,
        JSON.parse(snapshot.calculation_details));

    const [existing] = await connection.query(`
        SELECT id
        FROM payroll_calculation_snapshots
        WHERE payroll_payment_id = ?
        FOR UPDATE
    `, [paymentId]);

    if (existing.length !== 0) {
        throw storageError('Payroll snapshot already exists.');
    }

    const version = Number(locked.calculation_version) + 1;

    if (
        !Number.isSafeInteger(version) ||
        version <= 0 ||
        version > 4294967295
    ) {
        throw storageError('Invalid calculation version.');
    }

    const [inserted] = await connection.query(`
        INSERT INTO payroll_calculation_snapshots SET ?
    `, {
        monthly_record_id: locked.id,
        payroll_payment_id: paymentId,
        calculation_version: version,
        ...snapshot
    });

    const [updated] = await connection.query(`
        UPDATE payroll_monthly_records
        SET calculation_version = ?
        WHERE id = ?
          AND calculation_version = ?
          AND status = 'Open'
    `, [
        version,
        locked.id,
        locked.calculation_version
    ]);

    if (updated.affectedRows !== 1) {
        throw storageError('Monthly version update failed.');
    }

    return {
        snapshot_id: inserted.insertId,
        monthly_record_id: locked.id,
        payroll_payment_id: paymentId,
        calculation_version: version,
        ...snapshot
    };
}

module.exports = { saveCalculationSnapshot };