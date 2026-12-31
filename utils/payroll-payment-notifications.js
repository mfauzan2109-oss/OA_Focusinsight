'use strict';

const { canAct, norm } = require('./payroll-payment-workflow');

async function recordEvents(
    connection,
    requestId,
    requesterId,
    stepOrder,
    outcome,
    nextStep
) {
    const rows = [
        [
            requestId,
            requesterId,
            stepOrder,
            'outcome',
            outcome
        ]
    ];

    if (nextStep) {
        const [users] = await connection.query(`
            SELECT user_id, department, position
            FROM users
            WHERE LOWER(TRIM(position)) = ?
        `, [norm(nextStep.approver_role)]);

        const pendingStep = {
            ...nextStep,
            status: 'Pending'
        };

        for (const user of users) {
            if (canAct(user, pendingStep, requesterId)) {
                rows.push([
                    requestId,
                    user.user_id,
                    nextStep.step_order,
                    'review',
                    'Pending'
                ]);
            }
        }
    }

    await connection.query(`
        INSERT INTO payroll_payment_notifications (
            payroll_payment_id,
            recipient_id,
            step_order,
            kind,
            outcome
        )
        VALUES ?
    `, [rows]);

    return rows.length;
}

module.exports = {
    recordEvents
};

async function inbox(connection, userId) {
    const [rows] = await connection.query(`
        SELECT
            n.id AS notification_id,
            n.payroll_payment_id AS id,
            n.kind,
            n.step_order,
            n.outcome AS status,
            n.created_at AS time,
            p.status AS request_status,
            p.requested_by,
            s.status AS step_status,
            s.approver_role,
            u.user_id,
            u.position,
            u.department
        FROM payroll_payment_notifications n
        JOIN payroll_payment_requests p
            ON p.id = n.payroll_payment_id
        JOIN users u
            ON LOWER(u.user_id) = LOWER(n.recipient_id)
        LEFT JOIN payroll_payment_steps s
            ON s.payroll_payment_id = p.id
            AND s.step_order = n.step_order
        WHERE LOWER(n.recipient_id) = LOWER(?)
        ORDER BY n.created_at DESC, n.id DESC
    `, [userId]);

    const seen = new Set();
    const result = [];

    for (const row of rows) {
        if (row.kind === 'review') {
            if (row.request_status !== 'Pending' ||
                row.step_status !== 'Pending' ||
                !canAct(row, {
                    status: row.step_status,
                    approver_role: row.approver_role
                }, row.requested_by)) {
                continue;
            }
        } else if (row.kind === 'outcome') {
            if (norm(row.requested_by) !== norm(userId)) {
                continue;
            }

            const key = `outcome:${row.id}`;

            if (seen.has(key)) continue;
            seen.add(key);
        } else {
            continue;
        }

        result.push({
            id: row.id,
            type: 'Payroll Payment Request',
            form_no: `PAYROLL-${row.id}`,
            kind: row.kind,
            step_order: row.step_order,
            status: row.status,
            time: row.time ? new Date(row.time).toISOString() : '—',
            is_reminder: false
        });
    }

    return result;
}

module.exports.inbox = inbox;