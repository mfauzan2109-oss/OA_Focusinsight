'use strict';

const mysql = require('mysql2/promise');
const db = require('../config/database');
const { norm, problem } = require('./payroll-payment-workflow');

function isFinance(user) {
    return !!user && norm(user.department) === 'finance';
}

async function confirmPayment({
    sessionUserId,
    requestId,
    paymentDate,
    paymentReference,
    paymentRemarks
}) {
    if (!sessionUserId) {
        throw problem(401, 'Please sign in again.');
    }

    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
        throw problem(400, 'Invalid Payroll request ID.');
    }

    const {
        host, port, user, password, database,
        socketPath, ssl, timezone
    } = db.config;

    const connection = await mysql.createConnection({
        host, port, user, password, database,
        socketPath, ssl, timezone
    });

    let started = false;

    try {
        await connection.beginTransaction();
        started = true;

        const [users] = await connection.query(`
            SELECT user_id, department, position
            FROM users
            WHERE user_id = ?
            FOR UPDATE
        `, [sessionUserId]);

        const actor = users[0];

        if (!actor) {
            throw problem(401, 'Account not found.');
        }

        if (!isFinance(actor)) {
            throw problem(403, 'Only Finance can confirm payment.');
        }

        const date = typeof paymentDate === 'string'
            ? paymentDate.trim() : '';

        const reference = typeof paymentReference === 'string'
            ? paymentReference.trim() : '';

        const remarks = typeof paymentRemarks === 'string'
            ? paymentRemarks.trim() : '';

        const parsed = new Date(date + 'T00:00:00Z');

        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(parsed.getTime()) ||
            parsed.toISOString().slice(0, 10) !== date ||
            Number(date.slice(0, 4)) < 1000
        ) {
            throw problem(400, 'Invalid payment date.');
        }

        const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kuala_Lumpur',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date());

        if (date > today) {
            throw problem(400, 'Payment date cannot be in the future.');
        }

        if (!reference || reference.length > 100) {
            throw problem(400, 'Valid payment reference is required.');
        }

        if (remarks.length > 2000) {
            throw problem(400, 'Payment remarks are too long.');
        }

        const [records] = await connection.query(`
            SELECT id, status, payment_status
            FROM payroll_payment_requests
            WHERE id = ?
            FOR UPDATE
        `, [requestId]);

        const record = records[0];

        if (!record) {
            throw problem(404, 'Payroll request not found.');
        }

        if (record.status !== 'Approved') {
            throw problem(409, 'Payroll request is not fully approved.');
        }

        if (record.payment_status !== 'Unpaid') {
            throw problem(409, 'Payment has already been confirmed.');
        }

        const [steps] = await connection.query(`
            SELECT step_order, approver_role, status
            FROM payroll_payment_steps
            WHERE payroll_payment_id = ?
            ORDER BY step_order
            FOR UPDATE
        `, [requestId]);

        const roles = ['hr specialist', 'ceo', 'chairman'];

        if (
            steps.length !== roles.length ||
            !steps.every((step, index) =>
                step.step_order === index + 1 &&
                norm(step.approver_role) === roles[index] &&
                step.status === 'Approved'
            )
        ) {
            throw problem(409, 'Approval workflow is incomplete.');
        }

        const [result] = await connection.query(`
            UPDATE payroll_payment_requests
            SET payment_status = 'Paid',
                paid_by = ?,
                paid_at = NOW(),
                actual_payment_date = ?,
                payment_reference = ?,
                payment_remarks = ?
            WHERE id = ?
              AND status = 'Approved'
              AND payment_status = 'Unpaid'
        `, [
            actor.user_id,
            date,
            reference,
            remarks || null,
            requestId
        ]);

        if (result.affectedRows !== 1) {
            throw problem(409, 'Unable to confirm payment.');
        }

        await connection.commit();
        started = false;

        return {
            success: true,
            id: requestId,
            status: 'Approved',
            payment_status: 'Paid',
            paid_by: actor.user_id
        };

    } catch (error) {
        if (started) {
            await connection.rollback().catch(() => {});
        }

        throw error;

    } finally {
        await connection.end().catch(() => {});
    }
}

module.exports = {
    isFinance,
    confirmPayment
};