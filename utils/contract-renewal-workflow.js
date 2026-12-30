'use strict';

const mysql = require('mysql2/promise');
const db = require('../config/database');

const ROLES = [
    'Head of Department',
    'VGM',
    'CEO',
    'Chairman',
    'HR Specialist'
];

const norm = value =>
    String(value || '').trim().toLowerCase();

const problem = (status, message) =>
    Object.assign(new Error(message), { status });

function isHR(user) {
    return ['hr', 'human resources'].includes(
        norm(user.department)
    );
}

function isHOD(user) {
    return ['manager', 'head of department', 'hod']
        .includes(norm(user.position));
}

function canAct(user, step) {
    if (!user || !step || step.status !== 'Pending') {
        return false;
    }

    const role = norm(step.approver_role);

    if (role === 'head of department') {
        return isHOD(user) &&
            norm(user.department) ===
            norm(step.approver_department);
    }

    if (role === 'hr specialist') {
        return isHR(user) &&
            norm(user.position) === 'hr specialist';
    }

    return ['vgm', 'ceo', 'chairman'].includes(role) &&
        norm(user.position) === role;
}

async function saveContractRenewalWithWorkflow({
    sessionUserId,
    employeeId,
    saveRequest
}) {
    if (!sessionUserId) {
        throw problem(401, 'Please sign in again.');
    }

    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.trim().length > 50
    ) {
        throw problem(400, 'Invalid employee ID.');
    }

    if (typeof saveRequest !== 'function') {
        throw new Error('saveRequest must be a function.');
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

        const [users] = await connection.query(`
            SELECT user_id, name, department, position, email
            FROM users
            WHERE LOWER(TRIM(user_id)) = ?
               OR LOWER(TRIM(position)) IN (
                   'manager',
                   'head of department',
                   'hod',
                   'vgm',
                   'ceo',
                   'chairman',
                   'hr specialist'
               )
        `, [norm(sessionUserId)]);

        const actor = users.find(user =>
            norm(user.user_id) === norm(sessionUserId)
        );

        if (!actor) {
            throw problem(401, 'Account not found.');
        }

        if (!isHR(actor)) {
            throw problem(403, 'Only HR can submit Contract Renewal.');
        }
        const [employees] = await connection.query(`
    SELECT user_id, name, department, position, basic_salary,
       DATE_FORMAT(contract_start_date, '%Y-%m-%d') AS contract_start_date,
       DATE_FORMAT(contract_end_date, '%Y-%m-%d') AS contract_end_date
    FROM users
    WHERE LOWER(TRIM(user_id)) = ?
    LIMIT 1
    FOR SHARE
`, [norm(employeeId)]);

        if (!employees.length) {
            throw problem(404, 'Employee not found.');
        }

        const employee = employees[0];
        const employeeDepartment = employee.department;

        if (!norm(employeeDepartment)) {
            throw problem(409, 'Employee department is not configured.');
        }
        const hod = users.find(user =>
            isHOD(user) &&
            norm(user.department) === norm(employeeDepartment)
        );

        if (!hod) {
            throw problem(
                409,
                'No HOD is configured for the employee department.'
            );
        }

        const department = hod.department.trim();

        const [steps] = await connection.query(`
            SELECT step_order, step_label, approver_role
            FROM workflows
            WHERE workflow_type = 'contract_renewal'
            ORDER BY step_order
            FOR SHARE
        `);

        const validWorkflow =
            steps.length === ROLES.length &&
            steps.every((step, index) =>
                Number(step.step_order) === index + 1 &&
                norm(step.approver_role) === norm(ROLES[index])
            );

        if (!validWorkflow) {
            throw problem(
                409,
                'Contract Renewal workflow configuration is invalid.'
            );
        }

        for (const step of steps) {
            const reviewerStep = {
                ...step,
                approver_department:
                    Number(step.step_order) === 1
                        ? department
                        : null,
                status: 'Pending'
            };

            if (!users.some(user => canAct(user, reviewerStep))) {
                throw problem(
                    409,
                    `No eligible ${step.approver_role} configured.`
                );
            }
        }

        const [result] = await saveRequest(connection, {
            actor,
            employee,
            employeeDepartment: department
        });

        const approvalRows = steps.map((step, index) => [
            result.insertId,
            step.step_order,
            step.step_label,
            step.approver_role,
            index === 0 ? department : null,
            index === 0 ? 'Pending' : 'Waiting'
        ]);

        await connection.query(`
            INSERT INTO contract_renewal_steps (
                contract_renewal_id,
                step_order,
                step_label,
                approver_role,
                approver_department,
                status
            )
            VALUES ?
        `, [approvalRows]);

        const notifications = require(
            './contract-renewal-notifications'
        );

        const messages = await notifications.recordEvents(
            connection,
            result.insertId,
            actor.user_id,
            0,
            'Pending',
            {
                step_order: 1,
                approver_role: ROLES[0],
                approver_department: department
            }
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

        return result;

    } catch (error) {
        if (started) {
            await connection.rollback().catch(() => { });
        }

        throw error;

    } finally {
        await connection.end().catch(() => { });
    }
}

module.exports = {
    ROLES,
    norm,
    problem,
    isHR,
    isHOD,
    canAct,
    saveContractRenewalWithWorkflow
};
