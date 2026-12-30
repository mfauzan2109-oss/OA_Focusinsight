'use strict';

const {
    isEmailConfigured,
    sendEmail
} = require('./email-service');

async function deliverExpiryEmails(connection, mailer = sendEmail) {
    const result = {
        sent: 0,
        failed: 0,
        skipped: 0,
        deferred: 0
    };

    if (!isEmailConfigured() && mailer === sendEmail) {
        return {
            ...result,
            smtp_configured: false
        };
    }

    const [reminders] = await connection.query(`
        SELECT id
        FROM contract_expiry_reminders
        WHERE email_status IN ('Pending', 'Failed')
        ORDER BY id ASC
    `);

    for (const reminder of reminders) {
        const lockName = `oa-contract-expiry-${reminder.id}`;

        const [[lock]] = await connection.query(
            'SELECT GET_LOCK(?, 0) AS acquired',
            [lockName]
        );

        if (Number(lock.acquired) !== 1) {
            result.deferred++;
            continue;
        }

        try {
            const [rows] = await connection.query(`
                SELECT
                    r.id,
                    e.user_id AS employee_id,
                    e.name AS employee_name,
                    recipient.name AS recipient_name,
                    recipient.email,
                    DATE_FORMAT(
                        r.contract_end_date, '%Y-%m-%d'
                    ) AS contract_end_date,
                    DATEDIFF(
                        r.contract_end_date,
                        DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
                    ) AS days_remaining
                FROM contract_expiry_reminders r
                INNER JOIN users e
                    ON e.user_id = r.employee_id
                INNER JOIN users recipient
                    ON recipient.user_id = r.recipient_id
                WHERE r.id = ?
                  AND r.email_status IN ('Pending', 'Failed')
                  AND e.contract_end_date = r.contract_end_date
                  AND e.contract_start_date IS NOT NULL
                  AND e.contract_end_date >= e.contract_start_date
                  AND r.contract_end_date >=
                      DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
                  AND (
                      LOWER(TRIM(recipient.department))
                          IN ('hr', 'human resources')
                      OR (
                          e.manager_id = recipient.user_id
                          AND e.user_id <> recipient.user_id
                          AND LOWER(TRIM(recipient.position)) IN (
                              'manager',
                              'project manager',
                              'head of department',
                              'hod',
                              'supervisor',
                              'vgm',
                              'ceo',
                              'chairman'
                          )
                      )
                  )
            `, [reminder.id]);

            const row = rows[0];

            if (!row) {
                const [update] = await connection.query(`
                    UPDATE contract_expiry_reminders
                    SET email_status = 'Skipped'
                    WHERE id = ?
                      AND email_status IN ('Pending', 'Failed')
                `, [reminder.id]);

                result.skipped += update.affectedRows;
                continue;
            }

            const email = String(row.email || '').trim();

            if (!email) {
                result.deferred++;
                continue;
            }

            const expiryMessage =
                Number(row.days_remaining) === 0
                    ? 'The contract expires today.'
                    : `The contract expires in ${row.days_remaining} day(s).`;

            const delivery = await mailer({
                to: email,
                subject: `Contract Expiry Reminder - ${row.employee_id}`,
                text: [
                    `Dear ${row.recipient_name},`,
                    '',
                    'This is an automatic contract expiry reminder.',
                    '',
                    `Employee ID: ${row.employee_id}`,
                    `Employee Name: ${row.employee_name}`,
                    `Contract Expiry Date: ${row.contract_end_date}`,
                    '',
                    expiryMessage,
                    '',
                    'Please review the contract renewal requirements.',
                    '',
                    'Regards,',
                    'OA System'
                ].join('\n')
            });

            if (delivery.success) {
                await connection.query(`
                    UPDATE contract_expiry_reminders
                    SET email_status = 'Sent',
                        email_sent_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `, [row.id]);

                result.sent++;
            } else if (delivery.skipped) {
                result.deferred++;
            } else {
                await connection.query(`
                    UPDATE contract_expiry_reminders
                    SET email_status = 'Failed'
                    WHERE id = ?
                `, [row.id]);

                result.failed++;
            }
        } finally {
            await connection.query(
                'SELECT RELEASE_LOCK(?)',
                [lockName]
            );
        }
    }

    return result;
}

module.exports = {
    deliverExpiryEmails
};