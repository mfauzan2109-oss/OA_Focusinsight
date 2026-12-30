'use strict';

const { sendEmail } = require('./email-service');
const { canAct } = require('./contract-renewal-workflow');

async function recordEvents(
    connection, id, requesterId, order, outcome, next
) {
    const messages = [];

    async function add(kind, step, status, recipients) {
        for (const user of recipients) {
            await connection.query(`
                INSERT INTO contract_renewal_notifications
                    (contract_renewal_id, recipient_id,
                     step_order, kind, outcome)
                VALUES (?, ?, ?, ?, ?)
            `, [id, user.user_id, step, kind, status]);

            if (user.email &&
                (kind !== 'outcome' || status !== 'Pending')) {

                const label = kind === 'review'
                    ? 'Approval Required'
                    : status;

                const subject =
                    `Contract Renewal #${id} - ${label}`;

                messages.push({
                    to: user.email.trim(),
                    subject,
                    text: subject +
                        '. Please sign in to OA to view your notifications.'
                });
            }
        }
    }

    const [requester] = await connection.query(`
        SELECT user_id, email
        FROM users
        WHERE user_id = ?
    `, [requesterId]);

    await add('outcome', order, outcome, requester);

    if (next) {
        const [users] = await connection.query(`
            SELECT user_id, department, position, email
            FROM users
            WHERE LOWER(TRIM(position)) IN (
                'manager', 'head of department', 'hod',
                'vgm', 'ceo', 'chairman', 'hr specialist'
            )
        `);

        const reviewers = users.filter(user =>
            canAct(user, {
                ...next,
                status: 'Pending'
            })
        );

        if (!reviewers.length) {
            throw Object.assign(
                new Error('No eligible Contract Renewal reviewer.'),
                { status: 409 }
            );
        }

        await add(
            'review',
            next.step_order,
            'Pending',
            reviewers
        );

    } else if (outcome === 'Approved') {
        const [cc] = await connection.query(`
            SELECT u.user_id, u.email
            FROM users u
            JOIN contract_renewal_cc_recipients c
                ON c.user_id = u.user_id COLLATE utf8mb4_general_ci
            WHERE u.user_id <> ?
        `, [requesterId]);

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

            if (!result.success) {
                console.warn(
                    'Contract Renewal email was not delivered.'
                );
            }
        } catch {
            console.warn(
                'Contract Renewal email delivery failed.'
            );
        }
    }
}

async function inbox(connection, userId) {
    const [rows] = await connection.query(`
        SELECT
            n.contract_renewal_id AS id,
            'Contract Renewal' AS type,
            CONCAT(
                'REQ-CONTRACT-RENEWAL-',
                n.contract_renewal_id
            ) AS form_no,
            n.kind,
            n.step_order,
            n.outcome AS status,
            DATE_FORMAT(n.created_at, '%Y-%m-%d') AS time,
            s.approver_role,
            s.approver_department,
            u.department,
            u.position
        FROM contract_renewal_notifications n
        JOIN users u
            ON u.user_id COLLATE utf8mb4_general_ci = n.recipient_id
        LEFT JOIN contract_renewal_steps s
            ON s.contract_renewal_id = n.contract_renewal_id
            AND s.step_order = n.step_order
        WHERE n.recipient_id = ?
          AND (n.kind <> 'review' OR s.status = 'Pending')
          AND (
              n.kind <> 'outcome'
              OR NOT EXISTS (
                  SELECT 1
                  FROM contract_renewal_notifications newer
                  WHERE newer.contract_renewal_id =
                        n.contract_renewal_id
                    AND newer.recipient_id = n.recipient_id
                    AND newer.kind = 'outcome'
                    AND newer.step_order > n.step_order
              )
          )
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT 100
    `, [userId]);

    return rows
        .filter(row =>
            row.kind !== 'review' ||
            canAct(row, row)
        )
        .map(({
            id, type, form_no, kind,
            step_order, status, time
        }) => ({
            id, type, form_no, kind,
            step_order, status, time,
            is_reminder: false
        }));
}

module.exports = {
    recordEvents,
    deliver,
    inbox
};
