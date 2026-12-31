'use strict';

const { problem } = require('./payroll-payment-workflow');

const PAYMENT_TYPES = [
    'Salary',
    'Casual Wages',
    'Allowance',
    'Overtime',
    'Bonus',
    'Reimbursement',
    'Other'
];

function requiredText(value, label, maxLength) {
    if (typeof value !== 'string') {
        throw problem(400, `${label} is required.`);
    }

    const text = value.trim();

    if (!text || text.length > maxLength) {
        throw problem(400, `Invalid ${label}.`);
    }

    return text;
}

function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(value + 'T00:00:00Z');

    return !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
}

function validatePayroll(body) {
    const employeeId = String(body.employee_id || '')
        .trim().toUpperCase();

    const rawIC = String(body.ic_number || '').trim();

    if (!employeeId && !rawIC) {
        throw problem(400, 'Employee ID or IC number is required.');
    }

    if (employeeId.length > 50) {
        throw problem(400, 'Invalid Employee ID.');
    }

    if (rawIC && !/^(?:\d{12}|\d{6}-\d{2}-\d{4})$/.test(rawIC)) {
        throw problem(400, 'Invalid IC number format.');
    }

    const icNumber = rawIC.replace(/-/g, '');

    const paymentType = requiredText(
        body.payment_type, 'payment type', 50
    );

    if (!PAYMENT_TYPES.includes(paymentType)) {
        throw problem(400, 'Invalid payment type.');
    }

    const classification = require('./payroll-payment-classification')
        .resolvePaymentClassification(paymentType, body.classification);
    if (classification === 'OfficialParkingCost' && body.receipt_verified !== 'true') {
        throw problem(422, 'Confirm the exact official parking expense against the receipt.');
    }

    const paymentPeriod = requiredText(
        body.payment_period, 'payment period', 20
    );

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(paymentPeriod)) {
        throw problem(400, 'Invalid payment period.');
    }

    const grossText = String(body.gross_amount || '').trim();

    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(grossText) ||
        Number(grossText) <= 0) {
        throw problem(400, 'Invalid gross amount.');
    }

    const paymentDate = requiredText(
        body.requested_payment_date,
        'requested payment date',
        20
    );

    if (!validDate(paymentDate) || paymentDate.slice(0, 7) !== paymentPeriod) {
        throw problem(400, 'Requested payment date must be in the payroll month.');
    }

    const submissionKey = String(body.submission_key || '').trim();

    if (!/^[a-f0-9]{32}$/.test(submissionKey)) {
        throw problem(400, 'Invalid submission key.');
    }

    return {
        employee_id: employeeId || null,
        ic_number: icNumber || null,
        payee_name: requiredText(body.payee_name, 'payee name', 100),
        payment_type: paymentType,
        classification,
        payment_period: paymentPeriod,
        gross_amount: Number(grossText).toFixed(2),
        payment_description: requiredText(
            body.payment_description, 'payment description', 65535
        ),
        bank_name: requiredText(body.bank_name, 'bank name', 100),
        bank_account_number: requiredText(
            body.bank_account_number, 'bank account number', 50
        ),
        requested_payment_date: paymentDate,
        cost_center: requiredText(body.cost_center, 'cost center', 100),
        remarks: String(body.remarks || '').trim(),
        submission_key: submissionKey
    };
}

async function verifyPayee(connection, data) {
    if (!data.employee_id) {
        if (!data.ic_number) {
            throw problem(400, 'Intern IC number is required.');
        }

        return {
            ...data,
            employee_id: null
        };
    }

    const [employees] = await connection.query(`
        SELECT user_id, name, department, position
        FROM users
        WHERE user_id = ?
        LIMIT 2
        FOR UPDATE
    `, [data.employee_id]);

    if (!employees.length) {
        throw problem(404, 'Employee not found.');
    }

    if (employees.length !== 1) {
        throw problem(409, 'Employee ID is not unique.');
    }

    const employee = employees[0];

    if (!employee.name || !employee.name.trim()) {
        throw problem(409, 'Employee name is not configured.');
    }

    return {
        ...data,
        employee_id: employee.user_id,
        payee_name: employee.name,
        ic_number: null
    };
}

function canReadPayroll(actor, record, steps = []) {
    if (!actor || !record || !actor.user_id) {
        return false;
    }

    const { norm, canAct } = require('./payroll-payment-workflow');

    const actorId = norm(actor.user_id);

    // Request owner
    if (actorId === norm(record.requested_by)) {
        return true;
    }

    // Previous authorized reviewer
    if (steps.some(step =>
        step.acted_by && norm(step.acted_by) === actorId
    )) {
        return true;
    }

    // Current eligible reviewer
    return steps.some(step => canAct(actor, step));
}

async function decidePayroll({
    sessionUserId,
    requestId,
    stepOrder,
    decision,
    remarks
}) {
    const mysql = require('mysql2/promise');
    const db = require('../config/database');
    const workflow = require('./payroll-payment-workflow');
    const notifications = require('./payroll-payment-notifications');

    if (!sessionUserId) {
        throw problem(401, 'Authentication required.');
    }

    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
        throw problem(400, 'Invalid Payroll request ID.');
    }

    if (!['Approved', 'Rejected'].includes(decision)) {
        throw problem(400, 'Invalid approval decision.');
    }

    if (!Number.isInteger(stepOrder) ||
        stepOrder < 1 || stepOrder > workflow.ROLES.length) {
        throw problem(400, 'Invalid approval step.');
    }

    const comment = String(remarks || '').trim();

    if (comment.length > 5000) {
        throw problem(400, 'Remarks are too long.');
    }

    const {
        host, port, user, password, database,
        socketPath, ssl, timezone
    } = db.config;

    const connection = await mysql.createConnection({
        host, port, user, password, database,
        socketPath, ssl, timezone
    });

    let started = false;

    try {
        await connection.beginTransaction();
        started = true;

        const [actors] = await connection.query(`
            SELECT user_id, name, department, position
            FROM users
            WHERE user_id = ?
        `, [sessionUserId]);

        const actor = actors[0];

        if (!actor) {
            throw problem(401, 'Account not found.');
        }

        const [records] = await connection.query(`
            SELECT id, requested_by, status
            FROM payroll_payment_requests
            WHERE id = ?
            FOR UPDATE
        `, [requestId]);

        const record = records[0];

        if (!record) {
            throw problem(404, 'Payroll request not found.');
        }

        const [steps] = await connection.query(`
            SELECT *
            FROM payroll_payment_steps
            WHERE payroll_payment_id = ?
            ORDER BY step_order
            FOR UPDATE
        `, [requestId]);

        if (!canReadPayroll(actor, record, steps)) {
            throw problem(403, 'Access denied.');
        }

        if (record.status !== 'Pending') {
            throw problem(409, 'Request is no longer pending.');
        }

        const validWorkflow =
            steps.length === workflow.ROLES.length &&
            steps.every((step, index) =>
                Number(step.step_order) === index + 1 &&
                workflow.norm(step.approver_role) ===
                workflow.norm(workflow.ROLES[index])
            );

        if (!validWorkflow) {
            throw problem(409, 'Invalid Payroll workflow.');
        }

        const pendingSteps = steps.filter(
            step => step.status === 'Pending'
        );

        if (pendingSteps.length !== 1) {
            throw problem(409, 'Invalid pending approval state.');
        }

        const current = pendingSteps[0];

        if (Number(current.step_order) !== stepOrder) {
            throw problem(409, 'Approval step has changed.');
        }

        const validSequence = steps.every(step => {
            const order = Number(step.step_order);

            if (order < stepOrder) {
                return step.status === 'Approved';
            }

            if (order > stepOrder) {
                return step.status === 'Waiting';
            }

            return step.status === 'Pending';
        });

        if (!validSequence) {
            throw problem(409, 'Invalid approval sequence.');
        }

        if (!workflow.canAct(actor, current, record.requested_by)) {
            throw problem(403, 'You cannot approve this step.');
        }

        await connection.query(`
            UPDATE payroll_payment_steps
            SET status = ?,
                acted_by = ?,
                acted_at = NOW(),
                remarks = ?
            WHERE id = ?
        `, [decision, actor.user_id, comment, current.id]);

        let finalStatus = 'Pending';
        let nextStep = null;

        if (decision === 'Rejected') {
            finalStatus = 'Rejected';
        } else {
            nextStep = steps.find(step =>
                Number(step.step_order) === stepOrder + 1
            ) || null;

            if (nextStep) {
                await connection.query(`
                    UPDATE payroll_payment_steps
                    SET status = 'Pending'
                    WHERE id = ?
                `, [nextStep.id]);
            } else {
                finalStatus = 'Approved';
            }
        }

        await connection.query(`
            UPDATE payroll_payment_requests
            SET status = ?
            WHERE id = ?
        `, [finalStatus, requestId]);

        await notifications.recordEvents(
            connection,
            requestId,
            record.requested_by,
            stepOrder,
            decision,
            nextStep
        );

        await connection.commit();
        started = false;

        return {
            success: true,
            id: requestId,
            decision,
            completed_step: stepOrder,
            status: finalStatus,
            next_step: nextStep
                ? Number(nextStep.step_order)
                : null
        };

    } catch (error) {
        if (started) {
            await connection.rollback().catch(() => {});
        }

        throw error;

    } finally {
        await connection.end().catch(() => {});
    }
}

module.exports = {
    decidePayroll,
    canReadPayroll,
    PAYMENT_TYPES,
    validatePayroll,
    verifyPayee
};