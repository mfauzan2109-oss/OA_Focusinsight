'use strict';

function norm(value) {
    return String(value ?? '').trim().toLowerCase();
}

function isHR(user) {
    return ['hr', 'human resources'].includes(
        norm(user.department)
    );
}

function resolveManager(employee, users) {
    const reference = norm(employee.manager_id);

    if (!reference) return null;

    const matches = users.filter(user =>
        norm(user.user_id) === reference
    );

    if (matches.length !== 1) return null;

    const manager = matches[0];

    if (norm(manager.user_id) === norm(employee.user_id)) {
        return null;
    }

    const eligibleRoles = [
        'manager',
        'project manager',
        'head of department',
        'hod',
        'supervisor',
        'vgm',
        'ceo',
        'chairman'
    ];

    if (!eligibleRoles.includes(norm(manager.position))) {
        return null;
    }

    return manager;
}

function getRecipients(employee, users) {
    const recipients = new Map();

    for (const user of users.filter(isHR)) {
        recipients.set(norm(user.user_id), user);
    }

    const manager = resolveManager(employee, users);

    if (manager) {
        recipients.set(norm(manager.user_id), manager);
    }

    return [...recipients.values()];
}

function getReminderThreshold(days) {
    if (days < 0 || days > 60) return null;
    if (days === 0) return 0;
    if (days <= 7) return 7;
    if (days <= 30) return 30;

    return 60;
}
async function generateReminders(connection) {
    const [users] = await connection.query(`
        SELECT
            user_id,
            name,
            department,
            position,
            manager,
            email,
            manager_id
        FROM users
    `);

    const [employees] = await connection.query(`
        SELECT
            user_id,
            name,
            department,
            manager,
            manager_id,
            DATE_FORMAT(
                contract_end_date, '%Y-%m-%d'
            ) AS contract_end_date,
            DATEDIFF(
                contract_end_date,
                DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
            ) AS days_remaining
        FROM users
        WHERE contract_start_date IS NOT NULL
          AND contract_end_date IS NOT NULL
          AND contract_end_date >= contract_start_date
          AND contract_end_date BETWEEN
              DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
              AND DATE_ADD(
                  DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR),
                  INTERVAL 60 DAY
              )
    `);

    let created = 0;
    let duplicates = 0;

    for (const employee of employees) {
        const threshold = getReminderThreshold(
            Number(employee.days_remaining)
        );

        if (threshold === null) continue;

        const recipients = getRecipients(employee, users);

        for (const recipient of recipients) {
            try {
                await connection.query(`
                    INSERT INTO contract_expiry_reminders (
                        employee_id,
                        recipient_id,
                        contract_end_date,
                        reminder_days
                    )
                    VALUES (?, ?, ?, ?)
                `, [
                    employee.user_id,
                    recipient.user_id,
                    employee.contract_end_date,
                    threshold
                ]);

                created++;
            } catch (error) {
                if (error.code === 'ER_DUP_ENTRY') {
                    duplicates++;
                    continue;
                }

                throw error;
            }
        }
    }

    return {
        employees_checked: employees.length,
        reminders_created: created,
        duplicates_skipped: duplicates
    };
}

async function inbox(connection, recipientId) {
    const [rows] = await connection.query(`
        SELECT
            r.id,
            r.employee_id,
            e.name AS employee_name,
            DATE_FORMAT(
                r.contract_end_date, '%Y-%m-%d'
            ) AS contract_end_date,
            r.reminder_days,
            r.created_at,
            DATEDIFF(
                r.contract_end_date,
                DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
            ) AS days_remaining
        FROM contract_expiry_reminders r
        INNER JOIN users e
            ON e.user_id = r.employee_id
        INNER JOIN users recipient
            ON recipient.user_id = r.recipient_id
        WHERE r.recipient_id = ?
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
        ORDER BY r.created_at DESC, r.id DESC
    `, [recipientId]);

    return rows.map(row => ({
        id: `contract-expiry-${row.id}`,
        kind: 'contract_expiry',
        type: 'Contract Expiry',
        employee_id: row.employee_id,
        employee_name: row.employee_name,
        contract_end_date: row.contract_end_date,
        days_remaining: Number(row.days_remaining),
        reminder_days: row.reminder_days,
        status: 'Reminder',
        time: row.created_at,
        is_reminder: true,
        message: Number(row.days_remaining) === 0
            ? `${row.employee_name}'s contract expires today.`
            : `${row.employee_name}'s contract expires in ${row.days_remaining} day(s).`
    }));
}

module.exports = {
    resolveManager,
    getRecipients,
    getReminderThreshold,
    generateReminders,
    inbox
};