'use strict';
const express = require('express');
const mysql = require('mysql2/promise');

const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');
const approval = require('../utils/resignation-approval');
const probationService = require('../utils/probation-service');
const salaryAdjustmentApproval = require('../utils/salary-adjustment-approval');
const p1Approval = require('../utils/p1-approval');
const jobTransferApproval = require('../utils/job-transfer-approval');
const hiringApproval = require('../utils/hiring-approval');
const contractRenewalApproval = require('../utils/contract-renewal');

const router = express.Router();
async function openConnection() {
    const { host, port, user, password, database, socketPath, ssl, timezone } = db.config;
    return mysql.createConnection({ host, port, user, password, database, socketPath, ssl, timezone });
}

function endpoint(action) {
    return async (req, res) => {
        let connection;
        res.set('Cache-Control', 'no-store');
        try {
            connection = await openConnection();
            const result = await action(connection, req);
            res.json(result);
        } catch (error) {
            const status = error.status || 500;
            if (status === 500) console.error('Approval error:', error.code);
            res.status(status).json({
                success: false, message: status === 500
                    ? 'Unable to process approval. Check the server log.' : error.message
            });
        } finally {
            if (connection) await connection.end().catch(() => { });
        }
    };
}

router.put('/api/job-transfers/:id/apply', requireLogin, endpoint(async (connection, req) => {
    const result = await jobTransferApproval.applyTransfer(connection, req.session.user.user_id, req.params.id);
    // This application uses the local express-session store. Drop the affected
    // employee's cached access rights after the transaction succeeds.
    const store = req.sessionStore;
    if (typeof store.all === 'function') {
        await new Promise(resolve => store.all((error, sessions) => {
            if (error) {
                console.warn('Unable to refresh transfer sessions.');
                return resolve();
            }
            const ids = Object.keys(sessions || {}).filter(key =>
                jobTransferApproval.norm(sessions[key].user?.user_id) === jobTransferApproval.norm(result.employeeId));
            Promise.all(ids.map(key => new Promise(done => store.destroy(key, done)))).then(resolve);
        }));
    }
    return { success: true, id: result.id };
}));

// Mounted before the legacy approval router. Its PUT routes for other form types remain active.
router.put('/api/approval-queue/:type/:id', requireLogin, (req, res, next) => {
    const type = approval.norm(req.params.type);

    if (
        type === 'job transfer' ||
        type === 'job-transfer' ||
        type === 'job_transfer'
    ) {
        return endpoint((connection, request) =>
            jobTransferApproval.decide(
                connection,
                request.session.user.user_id,
                request.params.id,
                request.body.status,
                request.body.remarks || request.body.comment || request.body.reason || null
            )
        )(req, res);
    }

    if (
        type === 'hiring approval' ||
        type === 'hiring-approval' ||
        type === 'hiring_approval'
    ) {
        return endpoint((connection, request) =>
            hiringApproval.decide(
                connection,
                request.session.user.user_id,
                request.params.id,
                request.body
            )
        )(req, res);
    }
    if (
        [
            'contract renewal',
            'contract-renewal',
            'contract_renewal',
            'contract renewal form',
            'contract renewals'
        ].includes(type)
    ) {
        return endpoint((connection, request) =>
            contractRenewalApproval.decide(
                connection,
                request.session.user.user_id,
                request.params.id,
                request.body
            )
        )(req, res);
    }
    if (type === 'resignation') {
        return endpoint((connection, request) =>
            approval.decide(
                connection,
                request.session.user.user_id,
                request.params.id,
                request.body
            )
        )(req, res);
    }

    if (
        type === 'salary adjustment' ||
        type === 'salary-adjustment' ||
        type === 'salary_adjustment'
    ) {
        return endpoint((connection, request) =>
            salaryAdjustmentApproval.decide(
                connection,
                request.session.user.user_id,
                request.params.id,
                request.body
            )
        )(req, res);
    }

    if (
        type === 'leave' ||
        type === 'travel' ||
        type === 'loan' ||
        type === 'disbursement' ||
        type === 'overtime'
    ) {
        return endpoint((connection, request) =>
            p1Approval.decide(
                connection,
                type,
                request.session.user.user_id,
                request.params.id,
                request.body.status,
                request.body.remarks || request.body.comment || null
            )
        )(req, res);
    }

    return next();
});

router.get('/api/resignations/:id/approval-steps', requireLogin, endpoint(async (connection, req) => {
    const id = approval.requestId(req.params.id);
    const user = await approval.freshUser(connection, req.session.user.user_id);
    const [rows] = await connection.query(
        'SELECT id, requested_by, employee_id, department, status FROM resignations WHERE id = ?', [id]);
    if (!rows.length) throw approval.problem(404, 'Resignation request not found.');
    const record = rows[0];
    if (!approval.canRead(user, record)) throw approval.problem(403, 'Access denied for this resignation request.');
    const [steps] = await connection.query(`
        SELECT s.*, u.name AS acted_by_name
        FROM resignation_approval_steps s
        LEFT JOIN users u ON u.user_id = s.acted_by
        WHERE s.resignation_id = ? ORDER BY s.step_order`, [id]);
    const current = record.status === 'Pending' ? approval.validatePending(record, steps) : null;
    return {
        success: true, id, status: record.status,
        current_step: current ? { step_order: current.step_order, approver_role: current.approver_role } : null,
        can_approve: approval.canAct(user, record, current), data: steps
    };
}));

router.get('/api/approval-queue', requireLogin, endpoint(async (connection, req) => {
    const user = await approval.freshUser(connection, req.session.user.user_id);
    if (!approval.canOpenQueue(user)) throw approval.problem(403, 'Access denied: approver account required.');
    const legacy = approval.legacyAccess(user), combined = [];

    // Keep legacy form fields, amounts and department visibility unchanged.
    const sources = [];

    if (legacy.allowed) {
        for (const [table, id, employeeId, name, department, type, amount, date, status] of sources) {
            const [rows] = await connection.query(`
                SELECT \`${id}\` AS id, \`${employeeId}\` AS employee_id,
                    \`${name}\` AS employee_name, \`${department}\` AS department,
                    \`${date}\` AS date_submitted, last_reminder_sent,
                    TRIM(\`${status}\`) AS status, ${amount ? '`' + amount + '`' : 'NULL'} AS amount
                FROM \`${table}\`
                ${legacy.global ? '' : 'WHERE LOWER(TRIM(`' + department + '`)) = LOWER(TRIM(?))'}`,
                legacy.global ? [] : [user.department]);
            combined.push(...rows.map(row => ({
                ...row, request_type: type, table_source: table,
                amount: amount ? `RM ${parseFloat(row.amount || 0).toFixed(2)}` : 'Not Applicable'
            })));
        }
    }

    const jobTransferRequests = await jobTransferApproval.queue(
        connection,
        req.session.user.user_id
    );

    combined.push(...jobTransferRequests);

    const hiringApprovalRequests = await hiringApproval.queue(
        connection,
        req.session.user.user_id
    );

    combined.push(...hiringApprovalRequests);
    const contractRenewalRequests =
        await contractRenewalApproval.queue(
            connection,
            req.session.user.user_id
        );

    combined.push(...contractRenewalRequests);

    combined.push(
        ...await require('../utils/manpower-outsourcing-workflow').queue(connection, user),
        ...await require('../utils/india-visa-workflow').queue(connection, user),
        ...await require('../utils/printing-production-workflow').queue(connection, user)
    );

    const payrollWorkflow = require('../utils/payroll-payment-workflow');

    const [payrollPaymentRequests] = await connection.query(`
        SELECT
            p.id,
            p.requested_by,
            p.employee_id,
            p.payee_name AS employee_name,
            p.department,
            p.created_at AS date_submitted,
            COALESCE(
                (SELECT MAX(ps.acted_at)
                 FROM payroll_payment_steps ps
                 WHERE ps.payroll_payment_id = p.id),
                p.created_at
            ) AS activity_at,
            p.status,
            p.gross_amount,
            s.step_order,
            s.approver_role,
            s.status AS step_status
        FROM payroll_payment_requests p
        JOIN payroll_payment_steps s
            ON s.payroll_payment_id = p.id
        WHERE p.status = 'Pending'
          AND s.status = 'Pending'
    `);

    for (const row of payrollPaymentRequests) {
        if (!payrollWorkflow.canAct(user, {
            approver_role: row.approver_role,
            status: row.step_status
        }, row.requested_by)) {
            continue;
        }

        combined.push({
            ...row,
            request_type: 'Payroll Payment Request',
            amount: `RM ${Number(row.gross_amount).toFixed(2)}`,
            table_source: 'payroll_payment_requests',
            last_reminder_sent: null,
            can_approve: true
        });
    }


    const [leaveRequests] = await connection.query(`
    SELECT
        l.ID AS id,
        l.\`Employee ID\` AS employee_id,
        l.\`Employee Name\` AS employee_name,
        l.Department AS department,
        l.\`Created At\` AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM leave_approval_steps a WHERE a.leave_id = l.ID), l.\`Created At\`) AS activity_at,
        l.last_reminder_sent,
        l.Status AS status,
        s.step_order,
        s.approver_role,
        s.status AS step_status
    FROM \`leave\` l
    JOIN leave_approval_steps s
        ON s.leave_id = l.ID
    WHERE l.Status = 'Pending'
      AND s.status = 'Pending'
`);

    for (const row of leaveRequests) {
        if (!p1Approval.canAct(
            user,
            row,
            {
                approver_role: row.approver_role,
                status: row.step_status
            }
        )) continue;

        combined.push({
            ...row,
            request_type: 'Leave',
            amount: 'Not Applicable',
            table_source: 'leave',
            can_approve: true
        });
    }

    const [travelRequests] = await connection.query(`
    SELECT
        t.id,
        t.employee_id,
        t.employee_name,
        t.department,
        t.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM travel_approval_steps a WHERE a.travel_id = t.id), t.created_at) AS activity_at,
        t.last_reminder_sent,
        t.status,
        t.total_amount,
        s.step_order,
        s.approver_role,
        s.status AS step_status
    FROM travel t
    JOIN travel_approval_steps s
        ON s.travel_id = t.id
    WHERE t.status = 'Pending'
      AND s.status = 'Pending'
`);

    for (const row of travelRequests) {
        if (!p1Approval.canAct(
            user,
            row,
            {
                approver_role: row.approver_role,
                status: row.step_status
            }
        )) continue;

        combined.push({
            ...row,
            request_type: 'Travel',
            amount: `RM ${parseFloat(row.total_amount || 0).toFixed(2)}`,
            table_source: 'travel',
            can_approve: true
        });
    }

    const [disbursementRequests] = await connection.query(`
    SELECT
        d.id,
        d.employee_id,
        d.employee_name,
        d.department,
        d.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM disbursement_approval_steps a WHERE a.disbursement_id = d.id), d.created_at) AS activity_at,
        d.last_reminder_sent,
        d.status,
        d.total_amount,
        s.step_order,
        s.approver_role,
        s.status AS step_status
    FROM disbursements d
    JOIN disbursement_approval_steps s
        ON s.disbursement_id = d.id
    WHERE d.status = 'Pending'
      AND s.status = 'Pending'
`);

    for (const row of disbursementRequests) {
        if (!p1Approval.canAct(
            user,
            row,
            {
                approver_role: row.approver_role,
                status: row.step_status
            }
        )) continue;

        combined.push({
            ...row,
            request_type: 'Disbursement',
            amount: `RM ${parseFloat(
                row.total_amount || 0
            ).toFixed(2)}`,
            table_source: 'disbursements',
            can_approve: true
        });
    }

    const [overtimeRequests] = await connection.query(`
    SELECT
        o.id,
        o.employee_id,
        o.employee_name,
        o.department,
        o.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM overtime_approval_steps a WHERE a.overtime_id = o.id), o.created_at) AS activity_at,
        o.last_reminder_sent,
        o.status,
        o.total_claim,
        s.step_order,
        s.approver_role,
        s.status AS step_status
    FROM overtime o
    JOIN overtime_approval_steps s
        ON s.overtime_id = o.id
    WHERE o.status = 'Pending'
      AND s.status = 'Pending'
`);

    for (const row of overtimeRequests) {
        if (!p1Approval.canAct(
            user,
            row,
            {
                approver_role: row.approver_role,
                status: row.step_status
            }
        )) continue;

        combined.push({
            ...row,
            request_type: 'Overtime',
            amount: `RM ${parseFloat(
                row.total_claim || 0
            ).toFixed(2)}`,
            table_source: 'overtime',
            can_approve: true
        });
    }

    const [requests] = await connection.query(`
        SELECT r.id, r.requested_by, r.requested_by_name, r.employee_id, r.employee_name,
            r.department, r.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM resignation_approval_steps a WHERE a.resignation_id = r.id), r.created_at) AS activity_at, r.last_reminder_sent, r.status,
            s.step_order, s.approver_role, s.status AS step_status
        FROM resignations r
        JOIN resignation_approval_steps s ON s.resignation_id = r.id
        WHERE r.status = 'Pending' AND s.status = 'Pending'`);
    for (const row of requests) {
        if (!approval.canAct(user, row, { approver_role: row.approver_role, status: row.step_status })) continue;
        combined.push({
            ...row, request_type: 'Resignation', amount: 'Not Applicable',
            table_source: 'resignations', can_approve: true
        });
    }

    const [salaryAdjustmentRequests] =
        await connection.query(`
        SELECT
            sa.id,
            sa.requested_by,
            sa.requested_by_name,
            sa.employee_id,
            sa.employee_name,
            sa.department,
            sa.adjustment_type,
            sa.adjustment_amount,
            sa.created_at AS date_submitted,
            COALESCE((SELECT MAX(a.acted_at) FROM salary_adjustment_approval_steps a WHERE a.salary_adjustment_id = sa.id), sa.created_at) AS activity_at,
            sa.status,
            s.step_order,
            s.approver_role,
            s.status AS step_status
        FROM salary_adjustments sa
        JOIN salary_adjustment_approval_steps s
            ON s.salary_adjustment_id = sa.id
        WHERE sa.status = 'Pending'
          AND s.status = 'Pending'
    `);

    for (const row of salaryAdjustmentRequests) {
        if (
            !salaryAdjustmentApproval.canAct(
                user,
                row,
                {
                    approver_role: row.approver_role,
                    status: row.step_status
                }
            )
        ) {
            continue;
        }

        combined.push({
            ...row,
            request_type: 'Salary Adjustment',
            amount:
                row.adjustment_amount != null
                    ? `RM ${parseFloat(row.adjustment_amount).toFixed(2)}`
                    : 'Not Applicable',
            table_source: 'salary_adjustments',
            can_approve: true
        });
    }

    const probationQueue = await probationService.queue(
        connection,
        req.session.user.user_id
    );

    for (const row of probationQueue.data || []) {
        combined.push({
            ...row,
            date_submitted: row.created_at,
            amount: 'Not Applicable',
            last_reminder_sent: null,
            table_source: 'probation_confirmations',
            can_approve: true
        });
    }
    combined.push(...await require('../utils/travel-loan').queue(connection, user));
    combined.push(...await require('../utils/recruitment-workflow').queue(connection, user));
    combined.sort((a, b) => (new Date(b.date_submitted).getTime() || 0) - (new Date(a.date_submitted).getTime() || 0));
    return { success: true, data: combined };
}));
module.exports = router;
