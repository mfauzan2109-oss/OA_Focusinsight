'use strict';

const { sendEmail } = require('./email-service');

// Store alerts in the same transaction as the request. Email only after commit.
async function recordEvents(connection, id, employeeId, order, outcome, next) {
    const messages = [];
    async function add(kind, step, status, recipients) {
        for (const user of recipients) {
            await connection.query(`
                INSERT INTO job_transfer_notifications
                    (job_transfer_id, recipient_id, step_order, kind, outcome)
                VALUES (?, ?, ?, ?, ?)`, [id, user.user_id, step, kind, status]);
            if (user.email && (kind !== 'employee' || status !== 'Pending')) {
                const label = kind === 'review' ? 'Review requested' : status;
                const subject = `Job Transfer #${id} - ${label}`;
                messages.push({ to: user.email.trim(), subject, text: subject + '. Sign in to OA to view your notifications.' });
            }
        }
    }
    const [employee] = await connection.query('SELECT user_id, email FROM users WHERE user_id = ?', [employeeId]);
    await add('employee', order, outcome, employee);
    if (next) {
        const { canAct } = require('./job-transfer-approval');
        const [users] = await connection.query(`SELECT user_id, department, position, email FROM users
            WHERE LOWER(TRIM(position)) IN ('hod','manager','head of department','vgm','hr specialist')`);
        const reviewers = users.filter(user => canAct(user, { ...next, status: 'Pending' }));
        if (!reviewers.length) {
            throw Object.assign(new Error('No eligible reviewer for the next transfer step.'), { status: 409 });
        }
        await add('review', next.step_order, 'Pending', reviewers);
    } else if (outcome === 'Approved') {
        const [cc] = await connection.query(`SELECT u.user_id, u.email FROM users u
            JOIN job_transfer_cc_recipients c ON c.user_id = u.user_id
            WHERE u.user_id <> ?`, [employeeId]);
        await add('cc', order, outcome, cc);
    }
    return messages;
}

async function deliver(messages) {
    const seen = new Set();
    for (const message of messages) {
        const key = message.to.toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        try {
            const result = await sendEmail(message);
            if (!result.success) console.warn('Job Transfer email was not delivered.');
        } catch {
            console.warn('Job Transfer email delivery failed.');
        }
    }
}

async function inbox(connection, userId) {
    const [rows] = await connection.query(`
        SELECT n.job_transfer_id AS id, 'Job Transfer' AS type,
               CONCAT('REQ-JOB-TRANSFER-', n.job_transfer_id) AS form_no,
               n.kind, n.step_order, IF(jt.applied_at IS NULL, n.outcome, 'Implemented') AS status,
               DATE_FORMAT(COALESCE(jt.applied_at, n.created_at), '%Y-%m-%d') AS time,
               s.approver_department, s.approver_role, u.department, u.position
        FROM job_transfer_notifications n
        JOIN job_transfer_requests jt ON jt.id = n.job_transfer_id
        JOIN users u ON u.user_id = n.recipient_id
        LEFT JOIN job_transfer_approval_steps s
          ON s.job_transfer_id = n.job_transfer_id AND s.step_order = n.step_order
        WHERE n.recipient_id = ?
          AND (n.kind <> 'review' OR s.status = 'Pending')
          AND (n.kind <> 'employee' OR NOT EXISTS (
            SELECT 1 FROM job_transfer_notifications newer
            WHERE newer.job_transfer_id = n.job_transfer_id AND newer.kind = 'employee'
              AND newer.step_order > n.step_order))
        ORDER BY COALESCE(jt.applied_at, n.created_at) DESC, n.id DESC LIMIT 100`, [userId]);
    const { canAct } = require('./job-transfer-approval');
    return rows.filter(row => row.kind !== 'review' || canAct(row, row))
        .map(({ id, type, form_no, kind, step_order, status, time }) =>
            ({ id, type, form_no, kind, step_order, status, time, is_reminder: false }));
}

module.exports = { recordEvents, deliver, inbox };
