'use strict';

const {
    ROLES,
    norm,
    problem,
    isHR,
    canAct
} = require('./hiring-approval-workflow');

const notifications = require('./hiring-approval-notifications');

function requestId(value) {
    const raw = typeof value === 'string' || typeof value === 'number' ? String(value) : '';

    if (
        !/^[1-9]\d*$/.test(raw) ||
        !Number.isSafeInteger(Number(raw))
    ) {
        throw problem(400, 'Invalid request ID.');
    }

    return Number(raw);
}

async function freshUser(connection, userId, lock = false) {
    const [rows] = await connection.query(`
        SELECT user_id, name, department, position
        FROM users
        WHERE user_id = ?
        LIMIT 1
        ${lock ? 'FOR SHARE' : ''}
    `, [userId]);

    if (!rows.length) {
        throw problem(401, 'Account not found.');
    }

    return rows[0];
}

function canRead(user, record, steps) {
    if (!user || !record) return false;

    const id = norm(user.user_id);

    if (!id) return false;

    if (id === norm(record.requested_by) || isHR(user)) {
        return true;
    }

    if (steps.some(step => norm(step.acted_by) === id)) {
        return true;
    }

    return record.status === 'Pending' &&
        steps.some(step => canAct(user, step));
}

function validatePending(record, steps) {
    if (record.status !== 'Pending') {
        throw problem(409, 'Request is already completed.');
    }

    if (
        steps.length !== ROLES.length ||
        !steps.every((step, index) =>
            Number(step.step_order) === index + 1 &&
            norm(step.approver_role) === norm(ROLES[index])
        )
    ) {
        throw problem(409, 'Invalid approval workflow.');
    }

    if (
        !norm(record.hiring_department) ||
        norm(steps[0].approver_department) !==
        norm(record.hiring_department)
    ) {
        throw problem(409, 'Invalid HOD department.');
    }

    const pending = steps.filter(
        step => step.status === 'Pending'
    );

    if (pending.length !== 1) {
        throw problem(409, 'Invalid pending approval step.');
    }

    const current = pending[0];

    const valid = steps.every(step => {
        if (Number(step.step_order) < Number(current.step_order)) {
            return step.status === 'Approved';
        }

        if (Number(step.step_order) > Number(current.step_order)) {
            return step.status === 'Waiting';
        }

        return step.status === 'Pending';
    });

    if (!valid) {
        throw problem(409, 'Approval sequence is inconsistent.');
    }

    return current;
}

async function queue(connection, actorUserId) {
    const user = await freshUser(connection, actorUserId);

    const [rows] = await connection.query(`
        SELECT
            h.id,
            h.requested_by AS employee_id,
            u.name AS employee_name,
            h.hiring_department AS department,
            h.candidate_name,
            h.applied_position,
            h.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM hiring_approval_steps a WHERE a.hiring_approval_id = h.id), h.created_at) AS activity_at,
            h.status,
            s.step_order,
            s.step_label,
            s.approver_role,
            s.approver_department,
            s.status AS step_status
        FROM hiring_approvals h
        JOIN hiring_approval_steps s
            ON s.hiring_approval_id = h.id
        LEFT JOIN users u
            ON u.user_id = h.requested_by COLLATE utf8mb4_general_ci
        WHERE h.status = 'Pending'
          AND s.status = 'Pending'
        ORDER BY h.created_at DESC, h.id DESC
    `);

    return rows
        .filter(row => canAct(user, {
            ...row,
            status: row.step_status
        }))
        .map(row => ({
            ...row,
            request_type: 'Hiring Approval',
            amount: 'Not Applicable',
            table_source: 'hiring_approvals',
            can_approve: true
        }));
}

async function decide(
    connection,
    actorUserId,
    idValue,
    body
) {
    const id = requestId(idValue);

    if (
        !body ||
        !['Approved', 'Rejected'].includes(body.status)
    ) {
        throw problem(400, 'Invalid approval decision.');
    }

    const remarks =
        body.remarks ?? body.comment ?? body.reason ?? null;

    if (
        remarks !== null &&
        (typeof remarks !== 'string' || remarks.length > 2000)
    ) {
        throw problem(400, 'Invalid remarks.');
    }

    if (!['number', 'string'].includes(typeof body.step_order) ||
        !/^[1-5]$/.test(String(body.step_order))) {
        throw problem(400, 'Invalid approval step.');
    }
    const suppliedStep = Number(body.step_order);

    let started = false;

    try {
        await connection.beginTransaction();
        started = true;

        const user = await freshUser(
            connection, actorUserId, true
        );

        const [records] = await connection.query(`
            SELECT id, requested_by, hiring_department, status
            FROM hiring_approvals
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!records.length) {
            throw problem(404, 'Hiring Approval not found.');
        }

        const record = records[0];

        const [steps] = await connection.query(`
            SELECT *
            FROM hiring_approval_steps
            WHERE hiring_approval_id = ?
            ORDER BY step_order
            FOR UPDATE
        `, [id]);

        if (!canRead(user, record, steps)) {
            throw problem(403, 'Access denied.');
        }

        const current = validatePending(record, steps);

        if (Number(current.step_order) !== suppliedStep) {
            throw problem(409, 'Approval step has changed.');
        }

        if (!canAct(user, current)) {
            throw problem(403, 'Unauthorized approver.');
        }

        const [changed] = await connection.query(`
            UPDATE hiring_approval_steps
            SET status = ?,
                acted_by = ?,
                acted_at = NOW(),
                remarks = ?
            WHERE id = ?
              AND status = 'Pending'
        `, [
            body.status,
            user.user_id,
            remarks?.trim() || null,
            current.id
        ]);

        if (changed.affectedRows !== 1) {
            throw problem(409, 'Approval step has already changed.');
        }

        let overall = 'Pending';
        let next = null;

        if (body.status === 'Rejected') {
            overall = 'Rejected';

            await connection.query(`
                UPDATE hiring_approval_steps
                SET status = 'Cancelled'
                WHERE hiring_approval_id = ?
                  AND status = 'Waiting'
            `, [id]);

        } else {
            next = steps.find(step =>
                Number(step.step_order) ===
                Number(current.step_order) + 1
            ) || null;

            if (next) {
                const [activated] = await connection.query(`
                    UPDATE hiring_approval_steps
                    SET status = 'Pending'
                    WHERE id = ?
                      AND status = 'Waiting'
                `, [next.id]);

                if (activated.affectedRows !== 1) {
                    throw problem(409, 'Unable to activate next step.');
                }

            } else {
                overall = 'Approved';
            }
        }

        if (overall !== 'Pending') {
            const [updated] = await connection.query(`
                UPDATE hiring_approvals
                SET status = ?
                WHERE id = ?
                  AND status = 'Pending'
            `, [overall, id]);

            if (updated.affectedRows !== 1) {
                throw problem(409, 'Request has already changed.');
            }
        }

        const messages = await notifications.recordEvents(
            connection,
            id,
            record.requested_by,
            current.step_order,
            overall,
            next
        );

        await connection.commit();
        started = false;

        await notifications.deliver(messages);

        return {
            success: true,
            id,
            decision: body.status,
            completed_step: Number(current.step_order),
            status: overall,
            next_step: next ? {
                step_order: Number(next.step_order),
                approver_role: next.approver_role,
                approver_department: next.approver_department
            } : null
        };

    } catch (error) {
        if (started) {
            await connection.rollback().catch(() => {});
        }

        throw error;
    }
}

module.exports = {
    requestId,
    freshUser,
    canRead,
    canAct,
    validatePending,
    queue,
    decide
};