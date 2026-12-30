'use strict';

const {
    ROLES,
    norm,
    problem,
    isHR,
    canAct
} = require('./contract-renewal-workflow');

const notifications = require('./contract-renewal-notifications');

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
        !norm(record.employee_department) ||
        norm(steps[0].approver_department) !==
        norm(record.employee_department)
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
            h.employee_id,
            h.employee_name,
            h.employee_department AS department,
            h.requested_by,
            h.position AS employee_position,
            h.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM contract_renewal_steps a WHERE a.contract_renewal_id = h.id), h.created_at) AS activity_at,
            h.status,
            s.step_order,
            s.step_label,
            s.approver_role,
            s.approver_department,
            s.status AS step_status
        FROM contract_renewals h
        JOIN contract_renewal_steps s
            ON s.contract_renewal_id = h.id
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
            request_type: 'Contract Renewal',
            amount: 'Not Applicable',
            table_source: 'contract_renewals',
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
            SELECT id, requested_by, employee_department, status
            FROM contract_renewals
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!records.length) {
            throw problem(404, 'Contract Renewal not found.');
        }

        const record = records[0];

        const [steps] = await connection.query(`
            SELECT *
            FROM contract_renewal_steps
            WHERE contract_renewal_id = ?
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
            UPDATE contract_renewal_steps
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
                UPDATE contract_renewal_steps
                SET status = 'Cancelled'
                WHERE contract_renewal_id = ?
                  AND status = 'Waiting'
            `, [id]);

        } else {
            next = steps.find(step =>
                Number(step.step_order) ===
                Number(current.step_order) + 1
            ) || null;

            if (next) {
                const [activated] = await connection.query(`
                    UPDATE contract_renewal_steps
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
                UPDATE contract_renewals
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

        try {
            await notifications.deliver(messages);
        } catch (error) {
            console.warn(
                'Contract Renewal notification delivery failed:',
                error.code || 'UNKNOWN'
            );
        }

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
            await connection.rollback().catch(() => { });
        }

        throw error;
    }
}
async function applyRenewal(connection, actorUserId, idValue) {
    const id = requestId(idValue);
    let started = false;

    try {
        await connection.beginTransaction();
        started = true;

        // Verify HR authorization
        const actor = await freshUser(
            connection, actorUserId, true
        );

        if (!isHR(actor)) {
            throw problem(403, 'Only HR can implement contract renewals.');
        }

        // Lock renewal request
        const [[record]] = await connection.query(`
            SELECT *
            FROM contract_renewals
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!record) {
            throw problem(404, 'Contract Renewal not found.');
        }

        if (record.status !== 'Approved') {
            throw problem(409, 'Contract Renewal is not fully approved.');
        }

        if (record.applied_at || record.applied_by) {
            throw problem(409, 'Contract Renewal was already implemented.');
        }

        // Verify all approval stages
        const [steps] = await connection.query(`
            SELECT *
            FROM contract_renewal_steps
            WHERE contract_renewal_id = ?
            ORDER BY step_order
            FOR UPDATE
        `, [id]);

        const validSteps =
            steps.length === ROLES.length &&
            steps.every((step, index) =>
                Number(step.step_order) === index + 1 &&
                norm(step.approver_role) === norm(ROLES[index]) &&
                step.status === 'Approved' &&
                step.acted_by &&
                step.acted_at
            );

        if (!validSteps) {
            throw problem(409, 'Contract Renewal approvals are incomplete.');
        }

        if (
            !norm(record.employee_department) ||
            norm(steps[0].approver_department) !==
            norm(record.employee_department)
        ) {
            throw problem(409, 'Invalid HOD department.');
        }

        // Lock employee information
        const [[employee]] = await connection.query(`
            SELECT
                user_id,
                department,
                position,
                basic_salary,
                DATE_FORMAT(contract_start_date, '%Y-%m-%d')
                    AS contract_start_date,
                DATE_FORMAT(contract_end_date, '%Y-%m-%d')
                    AS contract_end_date
            FROM users
            WHERE user_id = ?
            FOR UPDATE
        `, [record.employee_id]);

        if (!employee) {
            throw problem(409, 'Employee no longer exists.');
        }

        // Prevent implementation of outdated requests
        if (
            employee.contract_start_date !== record.current_start_date ||
            employee.contract_end_date !== record.current_end_date ||
            norm(employee.department) !== norm(record.employee_department) ||
            norm(employee.position) !== norm(record.position) ||
            employee.basic_salary === null ||
            !String(record.current_salary ?? '').trim() ||
            !Number.isFinite(Number(record.current_salary)) ||
            Number(employee.basic_salary) !== Number(record.current_salary)
        ) {
            throw problem(
                409,
                'Employee information has changed. Review the renewal before proceeding.'
            );
        }

        // Validate proposed contract dates
        const validDate = value => {
            if (
                typeof value !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(value)
            ) return false;

            const date = new Date(value + 'T00:00:00Z');

            return Number.isFinite(date.getTime()) &&
                date.toISOString().slice(0, 10) === value;
        };

        if (
            !validDate(record.current_start_date) ||
            !validDate(record.current_end_date) ||
            !validDate(record.proposed_start_date) ||
            !validDate(record.proposed_end_date) ||
            record.current_end_date < record.current_start_date ||
            record.proposed_end_date < record.proposed_start_date ||
            record.proposed_start_date <= record.current_end_date
        ) {
            throw problem(409, 'Invalid proposed contract period.');
        }

        // Salary policy must be confirmed before changing salary
        const proposedSalary = String(
            record.proposed_salary ?? ''
        ).trim();

        if (proposedSalary !== '') {
            if (
                !/^\d{1,8}(\.\d{1,2})?$/.test(proposedSalary) ||
                Number(proposedSalary) <= 0
            ) {
                throw problem(409, 'Invalid proposed salary.');
            }

            if (
                Number(proposedSalary) !== Number(employee.basic_salary)
            ) {
                throw problem(
                    409,
                    'Salary effective-date policy requires confirmation.'
                );
            }
        }

        // Update employee contract information
        await connection.query(`
            UPDATE users
            SET contract_start_date = ?,
                contract_end_date = ?
            WHERE user_id = ?
        `, [
            record.proposed_start_date,
            record.proposed_end_date,
            employee.user_id
        ]);

        // Record implementation
        const [updated] = await connection.query(`
            UPDATE contract_renewals
            SET applied_by = ?,
                applied_at = NOW()
            WHERE id = ?
              AND status = 'Approved'
              AND applied_at IS NULL
              AND applied_by IS NULL
        `, [actor.user_id, id]);

        if (updated.affectedRows !== 1) {
            throw problem(409, 'Contract Renewal has already changed.');
        }

        await connection.commit();
        started = false;

        return {
            success: true,
            id,
            employeeId: employee.user_id,
            message: 'Contract Renewal implemented successfully.'
        };

    } catch (error) {
        if (started) {
            await connection.rollback().catch(() => { });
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
    decide,
    applyRenewal
};