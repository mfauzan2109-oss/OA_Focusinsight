const express = require('express');

const db = require('../config/database');
const upload = require('../middleware/upload');
const { requireHRAccess } = require('../middleware/auth');

const router = express.Router();

router.get('/api/hr/dashboard-stats', requireHRAccess, (req, res) => {
    const today = new Date().toISOString().split('T')[0];
    const currentYearMonth = today.substring(0, 7);

    const usersCountSql = `SELECT COUNT(*) AS total_employees FROM users`;

    const pendingSql = `
    SELECT
        (SELECT COUNT(*) FROM \`leave\` WHERE TRIM(Status) = 'Pending') +
        (SELECT COUNT(*) FROM disbursements WHERE TRIM(status) = 'Pending') +
        (SELECT COUNT(*) FROM travel WHERE TRIM(status) = 'Pending') +
        (SELECT COUNT(*) FROM overtime WHERE TRIM(status) = 'Pending') +
        (SELECT COUNT(*) FROM loans WHERE loan_type = 'Travel' AND status = 'Pending') +
        (SELECT COUNT(*) FROM job_transfer_requests WHERE status = 'Pending') +
        (SELECT COUNT(*) FROM hiring_approvals WHERE status = 'Pending') +
        (SELECT COUNT(*) FROM contract_renewals WHERE status = 'Pending') +
        (SELECT COUNT(*) FROM payroll_payment_requests WHERE status = 'Pending') AS total_pending
`;

    const approvedMonthSql = `
    SELECT
        (SELECT COUNT(*) FROM \`leave\` WHERE LOWER(TRIM(Status)) LIKE '%approve%' AND DATE_FORMAT(\`Created At\`, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM disbursements WHERE LOWER(TRIM(status)) LIKE '%approve%' AND DATE_FORMAT(created_at, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM travel WHERE LOWER(TRIM(status)) LIKE '%approve%' AND DATE_FORMAT(created_at, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM overtime WHERE LOWER(TRIM(status)) LIKE '%approve%' AND DATE_FORMAT(created_at, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM loans l
         WHERE l.loan_type = 'Travel' AND l.status = 'Approved'
           AND DATE_FORMAT((SELECT MAX(s.acted_at) FROM loan_approval_steps s
                            WHERE s.loan_id = l.id), '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM job_transfer_requests jt JOIN job_transfer_approval_steps s
         ON jt.id = s.job_transfer_id AND s.step_order = 4
         WHERE jt.status = 'Approved' AND DATE_FORMAT(s.acted_at, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM hiring_approvals h
        JOIN hiring_approval_steps s
        ON h.id = s.hiring_approval_id AND s.step_order = 5
        WHERE h.status = 'Approved'
        AND s.status = 'Approved'
        AND DATE_FORMAT(s.acted_at, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM contract_renewals c
        JOIN contract_renewal_steps s
            ON c.id = s.contract_renewal_id
            AND s.step_order = 5
        WHERE c.status = 'Approved'
            AND s.status = 'Approved'
            AND DATE_FORMAT(s.acted_at, '%Y-%m') = ?) +
        (SELECT COUNT(*) FROM payroll_payment_requests p
        JOIN payroll_payment_steps s
            ON p.id = s.payroll_payment_id
            AND s.step_order = 3
        WHERE p.status = 'Approved'
            AND s.status = 'Approved'
            AND DATE_FORMAT(s.acted_at, '%Y-%m') = ?) AS approved_month
        `;

    const leaveTodaySql = `
        SELECT COUNT(*) AS on_leave_today 
        FROM \`leave\` 
        WHERE LOWER(TRIM(Status)) LIKE '%approve%' 
          AND DATE(\`Start Date\`) <= ? 
          AND DATE(\`End Date\`) >= ?
    `;

    db.query(usersCountSql, (err1, uRes) => {
        db.query(pendingSql, (err2, pRes) => {
            db.query(approvedMonthSql, Array(9).fill(currentYearMonth), (err3, aRes) => {
                db.query(leaveTodaySql, [today, today], (err4, lRes) => {
                    if (err1 || err2 || err3 || err4) {
                        return res.status(500).json({ success: false, message: 'Unable to load dashboard counts.' });
                    }
                    return res.json({
                        success: true,
                        data: {
                            total_employees: uRes[0]?.total_employees || 0,
                            pending_requests: pRes[0]?.total_pending || 0,
                            approved_month: aRes[0]?.approved_month || 0,
                            on_leave_today: lRes[0]?.on_leave_today || 0
                        }
                    });
                });
            });
        });
    });
});

router.get('/api/hr/recent-activities', requireHRAccess, (req, res) => {
    const leaveQuery = `SELECT ID as id, 'Leave' as request_type, \`Employee Name\` as employee_name, Department as department, 'Not Applicable' as amount, \`Created At\` as date_submitted, TRIM(Status) as status FROM \`leave\``;
    const disQuery = `SELECT id, 'Disbursement' as request_type, employee_name, department, CONCAT('RM ', FORMAT(total_amount, 2)) as amount, created_at as date_submitted, TRIM(status) as status FROM disbursements`;
    const travelQuery = `SELECT id, 'Travel' as request_type, employee_name, department, CONCAT('RM ', FORMAT(total_amount, 2)) as amount, created_at as date_submitted, TRIM(status) as status FROM travel`;
    const otQuery = `SELECT id, 'Overtime' as request_type, employee_name, department, CONCAT('RM ', FORMAT(total_claim, 2)) as amount, created_at as date_submitted, TRIM(status) as status FROM overtime`;

    const loanQuery = `
        SELECT id, 'Loan' AS request_type, employee_name, department,
               CONCAT('RM ', FORMAT(amount_requested, 2)) AS amount,
               created_at AS date_submitted, status
        FROM loans WHERE loan_type = 'Travel' ORDER BY created_at DESC LIMIT 50
    `;
    const transferQuery = `SELECT jt.id, 'Job Transfer' AS request_type, jt.employee_name,
        jt.current_department AS department, 'Not Applicable' AS amount, jt.status,
        COALESCE(jt.applied_at, (SELECT MAX(s.acted_at) FROM job_transfer_approval_steps s
            WHERE s.job_transfer_id = jt.id), jt.created_at) AS date_submitted
        FROM job_transfer_requests jt ORDER BY date_submitted DESC LIMIT 50`;
    const hiringQuery = `
    SELECT
        h.id,
        'Hiring Approval' AS request_type,
        COALESCE(u.name, h.requested_by COLLATE utf8mb4_general_ci) AS employee_name,
        h.hiring_department AS department,
        'Not Applicable' AS amount,
        h.status,
        COALESCE(
            (SELECT MAX(s.acted_at)
             FROM hiring_approval_steps s
             WHERE s.hiring_approval_id = h.id),
            h.created_at
        ) AS date_submitted
    FROM hiring_approvals h
    LEFT JOIN users u ON u.user_id = h.requested_by COLLATE utf8mb4_general_ci
    ORDER BY date_submitted DESC
    LIMIT 50
`;
    const contractRenewalQuery = `
    SELECT
        c.id,
        'Contract Renewal' AS request_type,
        c.employee_name,
        c.employee_department AS department,
        'Not Applicable' AS amount,
        c.status,
        COALESCE(
            (SELECT MAX(s.acted_at)
             FROM contract_renewal_steps s
             WHERE s.contract_renewal_id = c.id),
            c.created_at
        ) AS date_submitted
    FROM contract_renewals c
    ORDER BY date_submitted DESC
    LIMIT 50
`;

    const payrollQuery = `
        SELECT
            p.id,
            'Payroll Payment Request' AS request_type,
            p.payee_name AS employee_name,
            COALESCE(u.department, '—') AS department,
            CONCAT('RM ', FORMAT(p.gross_amount, 2)) AS amount,
            p.status,
            COALESCE(
                (SELECT MAX(s.acted_at)
                 FROM payroll_payment_steps s
                 WHERE s.payroll_payment_id = p.id),
                p.created_at
            ) AS date_submitted
        FROM payroll_payment_requests p
        LEFT JOIN users u
            ON u.user_id = p.employee_id COLLATE utf8mb4_general_ci
        ORDER BY date_submitted DESC
        LIMIT 50
    `;

    db.query(leaveQuery, (e1, lRes) => {
        db.query(disQuery, (e2, dRes) => {
            db.query(travelQuery, (e3, tRes) => {
                db.query(otQuery, async (e4, oRes) => {
                    const [transfers] = await db.promise().query(transferQuery).catch(() => [null]);
                    if (!transfers) return res.status(500).json({ success: false, message: 'Unable to load transfers.' });
                    const [hirings] = await db.promise()
                        .query(hiringQuery)
                        .catch(() => [null]);

                    if (!hirings) {
                        return res.status(500).json({
                            success: false,
                            message: 'Unable to load Hiring Approval requests.'
                        });
                    }
                    const [contractRenewals] = await db.promise()
                        .query(contractRenewalQuery)
                        .catch(() => [null]);

                    if (!contractRenewals) {
                        return res.status(500).json({
                            success: false,
                            message: 'Unable to load Contract Renewal requests.'
                        });
                    }
                    const [payrolls] = await db.promise()
                        .query(payrollQuery)
                        .catch(() => [null]);

                    if (!payrolls) {
                        return res.status(500).json({
                            success: false,
                            message: 'Unable to load Payroll Payment requests.'
                        });
                    }

                    const [loans] = await db.promise().query(loanQuery).catch(() => [null]);
                    if (!loans) return res.status(500).json({ success: false, message: 'Unable to load Travel Loans.' });
                    const allActivities = [
                        ...loans,
                        ...(lRes || []),
                        ...(dRes || []),
                        ...(tRes || []),
                        ...(oRes || []),
                        ...transfers,
                        ...hirings,
                        ...contractRenewals,
                        ...payrolls
                    ];
                    allActivities.sort((a, b) => new Date(b.date_submitted) - new Date(a.date_submitted));

                    allActivities.forEach(row => {
                        if (row.date_submitted) {
                            try {
                                row.activity_at = new Date(row.date_submitted).toISOString();
                                row.date_submitted = new Date(row.date_submitted).toISOString().split('T')[0];
                            } catch (err) { }
                        } else {
                            row.date_submitted = '—';
                        }
                    });

                    return res.json({
                        success: true,
                        data: allActivities.slice(0, 50)
                    });
                });
            });
        });
    });
});

router.get('/api/hr/transfers-to-apply', requireHRAccess, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const [data] = await db.promise().query(`
            SELECT id, employee_name, transfer_type, proposed_transfer_date
            FROM job_transfer_requests WHERE status = 'Approved' AND applied_at IS NULL
            ORDER BY proposed_transfer_date, id`);
        res.json({ success: true, data });
    } catch {
        res.status(500).json({ success: false, message: 'Unable to load approved transfers.' });
    }
});

router.get('/api/hr/processing-lists', requireHRAccess, (req, res) => {
    // Select last_reminder_sent to detect and format reminder timestamps
    const disSql = `SELECT id, employee_id, employee_name, 'Disbursement Application' AS request_type, created_at, last_reminder_sent FROM disbursements WHERE UPPER(status) = 'PENDING' AND assigned_pm_id IS NULL`;
    const travelSql = `SELECT id, employee_id, employee_name, 'Travel Application' AS request_type, created_at, last_reminder_sent FROM travel WHERE UPPER(status) = 'PENDING' AND assigned_pm_id IS NULL`;

    // Helper function to format relative time strings for reminders
    function formatTimeAgo(dateStr) {
        if (!dateStr) return null;
        const then = new Date(dateStr);
        const now = new Date();
        const diffMs = now - then;
        const diffMins = Math.floor(diffMs / (1000 * 60));

        if (diffMins < 1) return 'Reminder sent just now.';
        if (diffMins < 60) return `Reminder sent ${diffMins} minute${diffMins !== 1 ? 's' : ''} ago.`;
        const diffHours = Math.floor(diffMins / 60);
        if (diffHours < 24) return `Reminder sent ${diffHours} hour${diffHours !== 1 ? 's' : ''} ago.`;
        const diffDays = Math.floor(diffHours / 24);
        return `Reminder sent ${diffDays} day${diffDays !== 1 ? 's' : ''} ago.`;
    }

    db.query(disSql, (err1, disRes) => {
        db.query(travelSql, async (err3, travelRes) => {
            const [loans] = await db.promise().query(`
                SELECT id, employee_id, employee_name, 'Loan Application' AS request_type,
                       created_at, last_reminder_sent FROM loans
                WHERE loan_type = 'Travel' AND status = 'Pending'
            `).catch(() => [null]);
            if (!loans) return res.status(500).json({ success: false, message: 'Unable to load Travel Loans.' });
            const mapItem = (r, tablePrefix, sourceTable) => {
                const hasReminder = !!r.last_reminder_sent;
                return {
                    ...r,
                    formatted_id: `REQ-${tablePrefix}-${String(r.id).padStart(3, '0')}`,
                    source_table: sourceTable,
                    has_reminder: hasReminder,
                    reminder_text: formatTimeAgo(r.last_reminder_sent)
                };
            };

            const approvals = (disRes || []).map(
                r => mapItem(r, '2026', 'disbursements')
            );

            // Travel Loan decisions always go through the P1 approver sequence.
            for (const loan of loans) {
                approvals.push({ ...mapItem(loan, 'LOAN', 'loans'), can_approve: false });
            }

            const bookings = (travelRes || []).map(r => mapItem(r, '2026', 'travel'));

            // Sort lists so requests with active reminders appear at the top for higher visibility
            const sortByReminder = (a, b) => {
                if (a.has_reminder && !b.has_reminder) return -1;
                if (!a.has_reminder && b.has_reminder) return 1;
                if (a.last_reminder_sent && b.last_reminder_sent) {
                    return new Date(b.last_reminder_sent) - new Date(a.last_reminder_sent);
                }
                return 0;
            };

            approvals.sort(sortByReminder);
            bookings.sort(sortByReminder);

            return res.json({
                success: true,
                pending_approvals: approvals,
                pending_bookings: bookings
            });
        });
    });
});

router.post('/api/hr/submit-booking-to-ceo', upload.single('quotation_file'), requireHRAccess, (req, res) => {
    const { request_id, hr_flight_option, hr_hotel_option } = req.body;

    if (!request_id) {
        return res.status(400).json({ success: false, message: 'Request ID is missing.' });
    }

    const quotationPath = req.file ? `uploads/${req.file.filename}` : null;
    let query = `UPDATE travel SET status = 'Pending CEO Approval'`;
    const params = [];

    if (quotationPath) {
        query += `, supporting_document = ?`;
        params.push(quotationPath);
    }

    query += ` WHERE id = ? AND (assigned_pm_id IS NULL OR status = 'Approved')`;
    params.push(request_id);

    db.query(query, params, (err, result) => {
        if (err) {
            console.error('Submit Booking To CEO Error:', err);
            return res.status(500).json({ success: false, message: 'Failed to forward booking to CEO: ' + err.message });
        }
        if (!result.affectedRows) return res.status(403).json({ success: false, message: 'Complete the approval workflow first.' });
        return res.json({ success: true, message: 'Booking details verified and forwarded to CEO successfully!' });
    });
});

// Approve / Revision / Reject a pending Disbursement or Travel
// application from the HR processing screen. This mirrors the old
// hr/process_request_action.php, which was never ported when the app
// moved to Node — until now, every click of Approve/Revision/Reject
// here 404'd and silently did nothing.
router.put('/api/hr/process-action', requireHRAccess, (req, res) => {
    const { id, table, action } = req.body;

    if (!id || !table || !action) {
        return res.status(400).json({ success: false, message: 'Missing required data (id, table, action).' });
    }

    const allowedTables = ['disbursements', 'travel'];
    if (!allowedTables.includes(table)) {
        return res.status(400).json({ success: false, message: 'Invalid table.' });
    }

    const query = `UPDATE \`${table}\` SET status = ? WHERE id = ? AND assigned_pm_id IS NULL`;

    db.query(query, [action, id], (err, result) => {
        if (err) {
            console.error('Process Action Error:', err);
            return res.status(500).json({ success: false, message: 'Database error: ' + err.message });
        }
        if (result.affectedRows === 0) {
            return res.status(403).json({ success: false, message: 'Use the assigned approval workflow for this request.' });
        }
        return res.json({ success: true, message: `Status updated to ${action}` });
    });
});

module.exports = router;