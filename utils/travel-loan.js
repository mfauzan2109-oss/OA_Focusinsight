'use strict';

const { norm, canAct, freshUser } = require('./p1-approval');

function problem(status, message) {
    return Object.assign(new Error(message), { status });
}

function requestId(raw) {
    if (!['string', 'number'].includes(typeof raw) || !/^[1-9]\d*$/.test(raw) ||
        !Number.isSafeInteger(Number(raw))) {
        throw problem(400, 'Invalid Travel Loan ID.');
    }
    return Number(raw);
}

function validate(body) {
    function field(key, max, required = false) {
        const value = body[key] ?? '';
        if (typeof value !== 'string' || value.trim().length > max ||
            (required && !value.trim())) {
            throw problem(400, 'Invalid ' + key.replace(/_/g, ' ') + '.');
        }
        return value.trim() || null;
    }

    if (norm(field('loan_type', 50)) !== 'travel') {
        throw problem(400, 'Only Travel Loan is available.');
    }
    if (norm(field('disbursement_method', 50)) !== 'bank transfer') {
        throw problem(400, 'Travel Loan requires Bank Transfer.');
    }
    const amount = body.amount_requested;
    if (!['string', 'number'].includes(typeof amount) ||
        !/^\d{1,8}(?:\.\d{1,2})?$/.test(String(amount).trim()) ||
        Number(amount) < 0.01 || Number(amount) > 4500) {
        throw problem(400, 'Enter an amount from RM 0.01 to RM 4,500.00.');
    }
    const account = field('account_number', 100, true).replace(/\s/g, '');
    if (!/^\d{1,50}$/.test(account)) {
        throw problem(400, 'Account number must contain digits only.');
    }

    return {
        amount: Number(amount),
        account,
        holder: field('account_holder', 100, true),
        bank: field('bank_details', 100, true),
        project: field('proj_name', 255),
        model: field('model_no', 100),
        pic: field('person_in_charge', 100)
    };
}

async function queue(connection, user) {
    const [rows] = await connection.query(`
        SELECT l.id, l.assigned_pm_id, l.employee_id, l.employee_name, l.department,
               l.created_at AS date_submitted, l.last_reminder_sent,
               l.status, l.amount_requested, s.step_order, s.approver_role,
               'Loan' AS request_type, 'loans' AS table_source,
               DATE_FORMAT(COALESCE(l.last_reminder_sent, l.created_at), '%Y-%m-%d') AS time
        FROM loans l JOIN loan_approval_steps s ON s.loan_id = l.id
        WHERE l.loan_type = 'Travel' AND l.status = 'Pending'
          AND s.status = 'Pending' AND l.employee_id <> ?
    `, [user.user_id]);

    return rows.filter(row => canAct(user, row, row)).map(row => ({
        ...row,
        amount: 'RM ' + Number(row.amount_requested).toFixed(2),
        can_approve: true
    }));
}

async function myRequests(connection, actorId) {
    const [rows] = await connection.query(`
        SELECT id, employee_id, employee_name, department, status,
               created_at, last_reminder_sent, 'Loan' AS request_type,
               'Travel Loan' AS details, CONCAT('RM ', amount_requested) AS amount,
               DATE_FORMAT(created_at, '%Y-%m-%d') AS date_submitted
        FROM loans WHERE loan_type = 'Travel' AND employee_id = ?
    `, [actorId]);
    return rows;
}

async function inbox(connection, actorId) {
    const user = await freshUser(connection, actorId);
    // Pending reviews always follow the current step and the reviewer's live role.
    const reviews = await queue(connection, user);
    const [rows] = await connection.query(`
        SELECT l.id, l.status, COALESCE(n.kind, 'outcome') AS kind,
               DATE_FORMAT(COALESCE(n.created_at, l.created_at), '%Y-%m-%d') AS time
        FROM loans l
        LEFT JOIN loan_notifications n ON n.loan_id = l.id AND n.recipient_id = ?
        WHERE l.loan_type = 'Travel' AND (l.employee_id = ? OR n.kind = 'cc')
        ORDER BY COALESCE(n.created_at, l.created_at) DESC LIMIT 100
    `, [actorId, actorId]);

    const items = reviews.map(row => ({
        ...row, kind: 'review', is_reminder: Boolean(row.last_reminder_sent)
    }));
    return items.concat(rows).map(row => ({
        id: row.id,
        type: 'Loan',
        form_no: 'REQ-LOAN-' + row.id,
        kind: row.kind,
        step_order: row.step_order,
        status: row.status,
        time: row.time,
        is_reminder: Boolean(row.is_reminder)
    }));
}

async function details(connection, actorId, id) {
    const actor = await freshUser(connection, actorId);
    const [[record]] = await connection.query(`
        SELECT l.id, l.assigned_pm_id, pm.name AS assigned_pm_name, l.employee_id, l.employee_name, l.department, l.company_name,
               l.status, l.created_at, l.last_reminder_sent, l.loan_type,
               l.amount_requested, l.disbursement_method,
               l.account_holder, l.account_number, l.bank_details, l.supporting_document,
               u.phone_no, u.email, p.proj_name, p.model_no, p.person_in_charge
        FROM loans l
        LEFT JOIN users pm ON pm.user_id = l.assigned_pm_id
        LEFT JOIN loan_project_details p ON p.loan_id = l.id
        LEFT JOIN users u ON u.user_id = l.employee_id
        WHERE l.id = ? AND l.loan_type = 'Travel'
    `, [id]);
    if (!record) throw problem(404, 'Travel Loan not found.');

    const [steps] = await connection.query(`
        SELECT s.step_order, s.step_label, s.approver_role, s.status,
               s.acted_by, u.name AS acted_by_name, s.acted_at, s.remarks
        FROM loan_approval_steps s LEFT JOIN users u
          ON u.user_id = s.acted_by COLLATE utf8mb4_general_ci
        WHERE s.loan_id = ? ORDER BY s.step_order
    `, [id]);
    require('./project-manager').annotateSteps(record, steps);
    const owner = norm(actor.user_id) === norm(record.employee_id);
    const participant = steps.some(step => norm(step.acted_by) === norm(actor.user_id));
    const current = steps.find(step => step.status === 'Pending');
    const canApprove = !owner && record.status === 'Pending' && canAct(actor, record, current);

    if (!owner && !participant && !canApprove) {
        if (record.assigned_pm_id != null && norm(actor.position) === 'project manager') {
            throw problem(403, 'Access denied.');
        }
        const [[cc]] = await connection.query(`
            SELECT 1 FROM loan_notifications
            WHERE loan_id = ? AND recipient_id = ? AND kind = 'cc'
        `, [id, actor.user_id]);
        if (!cc && !['hr', 'human resources'].includes(norm(actor.department))) {
            throw problem(403, 'Access denied.');
        }
        // The HR lists and CC notices link to a summary, without bank data or files.
        return {
            id, loan_type: record.loan_type, status: record.status,
            employee_id: record.employee_id, employee_name: record.employee_name,
            department: record.department, created_at: record.created_at,
            amount_requested: record.amount_requested, can_approve: false, summary_only: true
        };
    }

    return {
        ...record, approval_steps: steps, can_approve: canApprove,
        step_order: current?.step_order
    };
}

module.exports = { problem, requestId, validate, queue, myRequests, inbox, details };
