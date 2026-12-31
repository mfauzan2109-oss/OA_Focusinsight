'use strict';

const { canAct, norm, problem } = require('./contract-renewal-workflow');
const ROLES = ['Head of Department'];
const { sendEmail } = require('./email-service');

function canApprove(user, step, requesterId) {
    return !!norm(user?.user_id) && norm(user.user_id) !== norm(requesterId) && canAct(user, step);
}

async function reviewers(connection) {
    const [users] = await connection.query(`
        SELECT user_id, department, position, email FROM users
        WHERE LOWER(TRIM(position)) IN (
            'manager', 'head of department', 'hod', 'vgm', 'ceo', 'chairman', 'hr specialist'
        )`);
    return users;
}

function eligible(users, step, requesterId) {
    const pending = { ...step, status: 'Pending' };
    const recipients = users.filter(user => canApprove(user, pending, requesterId));
    if (!recipients.length) throw problem(409, `No eligible ${step.approver_role} configured.`);
    return recipients;
}

// In-app notifications are committed atomically with the step change.
async function notify(connection, id, step, outcome, recipients) {
    await connection.query(`
        INSERT INTO printing_production_notifications (request_id, recipient_id, step_order, outcome)
        VALUES ?`, [recipients.map(user => [id, user.user_id, step, outcome])]);
    const subject = `Printing & Production Request #${id} - ${outcome === 'Pending' ? 'Approval Required' : outcome}`;
    return [...new Set(recipients.map(user => norm(user.email)).filter(Boolean))]
        .map(to => ({ to, subject, text: subject + '. Please sign in to OA to view your notifications.' }));
}

async function deliver(messages) {
    for (const message of messages) {
        try {
            await sendEmail(message);
        } catch {
            console.warn('Printing notification email delivery failed.');
        }
    }
}

async function initialize(connection, id, actor) {
    if (!norm(actor.department)) throw problem(409, 'Requester department is missing.');
    const users = await reviewers(connection);
    const steps = ROLES.map((role, index) => ({
        step_order: index + 1,
        approver_role: role,
        approver_department: index === 0 ? actor.department : null,
        status: index === 0 ? 'Pending' : 'Waiting'
    }));
    // Fail the whole submission if the configured chain cannot finish.
    const recipients = steps.map(step => eligible(users, step, actor.user_id));
    await connection.query(`
        INSERT INTO printing_production_steps
            (request_id, step_order, approver_role, approver_department, status)
        VALUES ?`, [steps.map(s => [id, s.step_order, s.approver_role, s.approver_department, s.status])]);
    return notify(connection, id, 1, 'Pending', recipients[0]);
}

async function act(connection, id, actor, decision, remarks) {
    const [[request]] = await connection.execute(
        'SELECT * FROM printing_production_requests WHERE id = ? FOR UPDATE', [id]);
    if (!request) throw problem(404, 'Request not found.');
    if (request.status !== 'Pending') throw problem(409, 'Request already finalized.');
    const [steps] = await connection.execute(
        'SELECT * FROM printing_production_steps WHERE request_id = ? ORDER BY step_order FOR UPDATE', [id]);
    const index = steps.findIndex(s => s.status === 'Pending');
    const step = steps[index];
    if (!canApprove(actor, step, request.employee_id)) throw problem(403, 'Not authorized for this approval step.');
    if (steps.length !== ROLES.length || steps.some((s, i) =>
        s.step_order !== i + 1 || s.approver_role !== ROLES[i] ||
        s.status !== (i < index ? 'Approved' : i === index ? 'Pending' : 'Waiting')
    ) || norm(steps[0].approver_department) !== norm(request.department)) {
        throw problem(409, 'Invalid approval sequence.');
    }

    await connection.execute(`
        UPDATE printing_production_steps SET status = ?, acted_by = ?, acted_at = NOW(), remarks = ?
        WHERE request_id = ? AND step_order = ?`, [decision, actor.user_id, remarks, id, step.step_order]);

    if (decision === 'Rejected') {
        await connection.execute(`
            UPDATE printing_production_steps SET status = 'Cancelled'
            WHERE request_id = ? AND status = 'Waiting'`, [id]);
    } else if (steps[index + 1]) {
        const next = steps[index + 1];
        const recipients = eligible(await reviewers(connection), next, request.employee_id);
        await connection.execute(`
            UPDATE printing_production_steps SET status = 'Pending'
            WHERE request_id = ? AND step_order = ?`, [id, next.step_order]);
        const messages = await notify(connection, id, next.step_order, 'Pending', recipients);
        return { status: 'Pending', messages };
    }

    await connection.execute('UPDATE printing_production_requests SET status = ? WHERE id = ?', [decision, id]);
    const [[owner]] = await connection.execute('SELECT user_id, email FROM users WHERE user_id = ?', [request.employee_id]);
    const messages = await notify(connection, id, step.step_order, decision, [owner || { user_id: request.employee_id }]);
    if (decision === 'Approved') {
        const [cc] = await connection.execute(`
            SELECT u.user_id, u.email
            FROM users u
            JOIN printing_production_cc_config c
                ON c.user_id = u.user_id COLLATE utf8mb4_general_ci
            WHERE LOWER(u.user_id) <> LOWER(?)
        `, [request.employee_id]);

        if (cc.length) {
            await connection.query(`
                INSERT INTO printing_production_cc_recipients
                    (request_id, recipient_id)
                VALUES ?
            `, [cc.map(user => [id, user.user_id])]);

            messages.push(...await notify(
                connection, id, step.step_order, 'Approved', cc
            ));
        }
    }

    return { status: decision, messages };
}

async function inbox(connection, userId) {
    const [rows] = await connection.query(`
        SELECT n.request_id AS id, n.step_order, n.outcome AS status,
               DATE_FORMAT(n.created_at, '%Y-%m-%d') AS time, r.employee_id AS requester_id,
               s.approver_role, s.approver_department,
               u.user_id, u.department, u.position
        FROM printing_production_notifications n
        JOIN users u ON u.user_id = n.recipient_id COLLATE utf8mb4_general_ci
        JOIN printing_production_requests r ON r.id = n.request_id
        JOIN printing_production_steps s ON s.request_id = n.request_id AND s.step_order = n.step_order
        WHERE n.recipient_id = ?
          AND ((n.outcome = 'Pending' AND s.status = 'Pending' AND r.status = 'Pending')
            OR (n.outcome <> 'Pending' AND n.recipient_id = r.employee_id)
            OR (n.outcome = 'Approved' AND r.status = 'Approved'
                AND EXISTS (
                    SELECT 1
                    FROM printing_production_cc_recipients c
                    WHERE c.request_id = n.request_id
                      AND c.recipient_id = n.recipient_id
                )))
        ORDER BY n.created_at DESC, n.id DESC LIMIT 100`, [userId]);
    return rows.filter(row => row.status !== 'Pending' || canApprove(row, row, row.requester_id))
        .map(({ id, step_order, status, time, requester_id }) => ({
            id, type: 'Printing & Production Request', form_no: `REQ-PRINT-${id}`,
            kind: status === 'Pending' ? 'review' :
                norm(userId) === norm(requester_id) ? 'outcome' : 'cc',
            step_order, status, time, is_reminder: false
        }));
}

async function queue(connection, user) {
    const [rows] = await connection.query(`
        SELECT r.id, r.employee_id AS employee_id, r.name AS employee_name,
               r.department AS department, r.created_at AS date_submitted,
               COALESCE((SELECT MAX(a.acted_at) FROM printing_production_steps a WHERE a.request_id = r.id),
                        r.created_at) AS activity_at,
               r.status, NULL AS last_reminder_sent, s.step_order, s.approver_role, s.approver_department
        FROM printing_production_requests r JOIN printing_production_steps s ON s.request_id = r.id
        WHERE r.status = 'Pending' AND s.status = 'Pending'`);
    return rows.filter(row => canApprove(user, row, row.employee_id)).map(row => ({
        ...row, request_type: 'Printing & Production Request', table_source: 'printing_production_requests',
        amount: 'Not Applicable', step_label: row.approver_role, can_approve: true
    }));
}

async function myRequests(connection, userId) {
    const [rows] = await connection.query(`
        SELECT r.id, r.status, r.created_at, r.department, r.employee_id AS employee_id, r.name AS employee_name,
               'Printing & Production Request' AS request_type,
               DATE_FORMAT(r.created_at, '%Y-%m-%d') AS date_submitted,
               'Printing & Production Request' AS details, NULL AS amount
        FROM printing_production_requests r WHERE r.employee_id = ? ORDER BY r.id DESC`, [userId]);
    return rows;
}

module.exports = { initialize, act, deliver, canApprove, inbox, queue, myRequests };
