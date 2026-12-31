'use strict';

const mysql = require('mysql2/promise');
const db = require('../config/database');

const ROLES = [
    'HR Specialist',
    'CEO',
    'Chairman'
];

const norm = value =>
    String(value || '').trim().toLowerCase();

const problem = (status, message) =>
    Object.assign(new Error(message), { status });

function isHR(user) {
    return !!user && ['hr', 'human resources']
        .includes(norm(user.department));
}

function canAct(user, step, requesterId) {
    if (requesterId && norm(user?.user_id) === norm(requesterId)) return false;
    if (!user || !step || step.status !== 'Pending') {
        return false;
    }

    const role = norm(step.approver_role);

    if (role === 'hr specialist') {
        return isHR(user) &&
            norm(user.position) === 'hr specialist';
    }

    return ['ceo', 'chairman'].includes(role) &&
        norm(user.position) === role;
}

async function savePayrollWithWorkflow({
    sessionUserId,
    saveRequest
}) {
    if (!sessionUserId) {
        throw problem(401, 'Please sign in again.');
    }

    if (typeof saveRequest !== 'function') {
        throw new Error('saveRequest must be a function.');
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
        // Read the latest committed YTD after waiting for the employee lock.
        await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await connection.beginTransaction();
        started = true;

        const [users] = await connection.query(`
            SELECT user_id, name, department, position, email
            FROM users
            WHERE LOWER(TRIM(user_id)) = ?
               OR LOWER(TRIM(position)) IN (
                   'hr specialist',
                   'ceo',
                   'chairman'
               )
        `, [norm(sessionUserId)]);

        const actor = users.find(user =>
            norm(user.user_id) === norm(sessionUserId)
        );

        if (!actor) {
            throw problem(401, 'Account not found.');
        }

        if (!isHR(actor)) {
            throw problem(403, 'Only HR can submit Payroll requests.');
        }

        for (const role of ROLES) {
            const step = {
                approver_role: role,
                status: 'Pending'
            };

            if (!users.some(user => canAct(user, step, actor.user_id))) {
                throw problem(
                    409,
                    `No eligible ${role} configured.`
                );
            }
        }

        const [result] = await saveRequest(connection, {
            actor
        });

        const approvalRows = ROLES.map((role, index) => [
            result.insertId,
            index + 1,
            `${role} Approval`,
            role,
            index === 0 ? 'Pending' : 'Waiting'
        ]);

        await connection.query(`
            INSERT INTO payroll_payment_steps (
                payroll_payment_id,
                step_order,
                step_label,
                approver_role,
                status
            )
            VALUES ?
        `, [approvalRows]);

        const notifications = require('./payroll-payment-notifications');

        await notifications.recordEvents(
            connection,
            result.insertId,
            actor.user_id,
            0,
            'Pending',
            {
                step_order: 1,
                approver_role: ROLES[0]
            }
        );

        await connection.commit();
        started = false;

        return result;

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
    ROLES,
    norm,
    problem,
    isHR,
    canAct,
    savePayrollWithWorkflow
};