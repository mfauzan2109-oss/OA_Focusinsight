
'use strict';

const express = require('express');
const mysql = require('mysql2/promise');
const fs = require('fs/promises');
const db = require('../config/database');
const { requireLogin, requireHRAccess } = require('../middleware/auth');
const path = require('path');
const approval = require('../utils/contract-renewal');
const upload = require('../middleware/contract-renewal-upload');

const {
    problem,
    norm,
    saveContractRenewalWithWorkflow
} = require('../utils/contract-renewal-workflow');

const router = express.Router();

function text(value, label, max, required = true) {
    if (!required && (value == null || value === '')) {
        return null;
    }

    if (
        typeof value !== 'string' ||
        !value.trim() ||
        value.trim().length > max
    ) {
        throw problem(400, `Invalid ${label}.`);
    }

    return value.trim();
}

function date(value, label) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        throw problem(400, `Invalid ${label}.`);
    }

    const parsed = new Date(value + 'T00:00:00Z');

    if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value ||
        value < '1000-01-01'
    ) {
        throw problem(400, `Invalid ${label}.`);
    }

    return value;
}

function salary(value, label) {
    const raw = String(value ?? '')
        .trim()
        .replace(/^RM\s*/i, '');

    if (
        !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)
    ) {
        throw problem(400, `Invalid ${label}.`);
    }

    const amount = raw.replace(/,/g, '');

    if (
        !/^\d{1,10}(\.\d{1,2})?$/.test(amount) ||
        Number(amount) <= 0
    ) {
        throw problem(400, `Invalid ${label}.`);
    }

    return amount;
}

function period(start, end) {
    const from = new Date(start);
    const until = new Date(Date.parse(end) + 86400000);

    let months =
        (until.getUTCFullYear() - from.getUTCFullYear()) * 12 +
        until.getUTCMonth() - from.getUTCMonth();

    const anchor = n => Date.UTC(
        from.getUTCFullYear(),
        from.getUTCMonth() + n,
        from.getUTCDate()
    );

    if (anchor(months) > until) months--;

    const days = (until - anchor(months)) / 86400000;

    return [
        months && months + (months === 1 ? ' Month' : ' Months'),
        days && days + (days === 1 ? ' Day' : ' Days')
    ].filter(Boolean).join(' ');
}

function validate(body) {
    const currentStart = date(
        body.current_start_date, 'current start date'
    );

    const currentEnd = date(
        body.current_end_date, 'current end date'
    );

    const proposedStart = date(
        body.proposed_start_date, 'proposed start date'
    );

    const proposedEnd = date(
        body.proposed_end_date, 'proposed end date'
    );

    if (currentEnd < currentStart) {
        throw problem(400, 'Invalid current contract period.');
    }

    if (proposedEnd < proposedStart) {
        throw problem(400, 'Invalid proposed contract period.');
    }
    if (proposedStart <= currentEnd) {
        throw problem(
            400,
            'Proposed contract must start after the current contract ends.'
        );
    }

    if (
        typeof body.submission_key !== 'string' ||
        !/^[a-f0-9]{32}$/.test(body.submission_key)
    ) {
        throw problem(400, 'Invalid submission key.');
    }

    return {
        current_start_date: currentStart,
        current_end_date: currentEnd,
        current_duration: period(currentStart, currentEnd),

        proposed_start_date: proposedStart,
        proposed_end_date: proposedEnd,
        proposed_duration: period(proposedStart, proposedEnd),

        proposed_salary:
            body.proposed_salary == null ||
                String(body.proposed_salary).trim() === ''
                ? null
                : salary(body.proposed_salary, 'proposed salary'),

        reason_for_renewal: text(
            body.reason_for_renewal, 'reason for renewal', 10000
        ),

        performance_summary: text(
            body.performance_summary, 'performance summary', 10000
        ),

        attendance_status: text(
            body.attendance_status, 'attendance status', 50
        ),

        employee_remarks: text(
            body.employee_remarks, 'employee remarks', 10000, false
        ),

        discipline_status: text(
            body.discipline_status, 'discipline status', 50
        ),

        renewal_recommendation: text(
            body.renewal_recommendation, 'renewal recommendation', 50
        ),

        supervisor_recommendation: text(
            body.supervisor_recommendation,
            'supervisor recommendation',
            10000
        ),

        submission_key: body.submission_key ?? null
    };
}

async function removeAttachment(file) {
    if (file?.path) {
        await fs.unlink(file.path).catch(() => { });
    }
}

function contractUpload(req, res, next) {
    upload.single('attachment')(req, res, async error => {
        if (error) {
            await removeAttachment(req.file);

            return res.status(400).json({
                success: false,
                message: 'Invalid attachment or file size.'
            });
        }

        if (req.file && req.file.size > 5 * 1024 * 1024) {
            await removeAttachment(req.file);

            return res.status(400).json({
                success: false,
                message: 'Attachment must not exceed 5 MB.'
            });
        }

        next();
    });
}

router.get(
    '/api/hr/contract-expiries',
    requireHRAccess,

    async (req, res) => {
        res.set('Cache-Control', 'no-store');

        try {
            const connection = db.promise();

            const actor = await approval.freshUser(
                connection,
                req.session.user.user_id
            );

            if (!['hr', 'human resources'].includes(
                norm(actor.department)
            )) {
                throw problem(403, 'Only HR can view contract expiries.');
            }

            const [employees] = await connection.query(`
                SELECT
                    user_id,
                    name AS employee_name,
                    department,
                    position,
                    DATE_FORMAT(
                        contract_start_date, '%Y-%m-%d'
                    ) AS contract_start_date,
                    DATE_FORMAT(
                        contract_end_date, '%Y-%m-%d'
                    ) AS contract_end_date,
                    DATEDIFF(
                        contract_end_date, CURRENT_DATE()
                    ) AS days_remaining
                FROM users
                WHERE contract_start_date IS NOT NULL
                  AND contract_end_date IS NOT NULL
                  AND contract_end_date >= contract_start_date
                  AND contract_end_date <=
                      DATE_ADD(CURRENT_DATE(), INTERVAL 60 DAY)
                ORDER BY contract_end_date ASC, user_id ASC
            `);

            const summary = {
                expired: 0,
                within_30_days: 0,
                within_60_days: 0
            };

            for (const employee of employees) {
                const days = Number(employee.days_remaining);

                if (days < 0) {
                    summary.expired++;
                } else if (days <= 30) {
                    summary.within_30_days++;
                } else {
                    summary.within_60_days++;
                }
            }

            return res.json({
                success: true,
                summary,
                data: employees
            });

        } catch (error) {
            const status = error.status || 500;

            if (status === 500) {
                console.error('Contract expiry error:', error);
            }

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Failed to retrieve contract expiries.'
                    : error.message
            });
        }
    }
);
router.get(
    '/api/contract-renewal/employee/:employeeId',
    requireHRAccess,

    async (req, res) => {
        res.set('Cache-Control', 'no-store');

        try {
            const employeeId = text(
                req.params.employeeId, 'employee ID', 50
            );

            const connection = db.promise();

            const actor = await approval.freshUser(
                connection,
                req.session.user.user_id
            );

            if (!actor) {
                throw problem(401, 'Account not found.');
            }

            if (!['hr', 'human resources'].includes(
                norm(actor.department)
            )) {
                throw problem(403, 'Only HR can access employee details.');
            }

            const [employees] = await connection.query(`
                SELECT
                    user_id,
                    name,
                    department,
                    position,
                    basic_salary AS salary,
                    DATE_FORMAT(contract_start_date, '%Y-%m-%d') AS contract_start_date,
                    DATE_FORMAT(contract_end_date, '%Y-%m-%d') AS contract_end_date
                FROM users
                WHERE LOWER(TRIM(user_id)) = ?
                LIMIT 1
            `, [norm(employeeId)]);

            if (!employees.length) {
                throw problem(404, 'Employee not found.');
            }

            return res.json({
                success: true,
                data: employees[0]
            });

        } catch (error) {
            const status = error.status || 500;

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Unable to retrieve employee details.'
                    : error.message
            });
        }
    }
);
router.put(
    '/api/contract-renewal/employee/:employeeId/contract-dates',
    requireHRAccess,

    async (req, res) => {
        try {
            const employeeId = text(
                req.params.employeeId, 'employee ID', 50
            );

            const startDate = date(
                req.body?.contract_start_date,
                'contract start date'
            );

            const endDate = date(
                req.body?.contract_end_date,
                'contract end date'
            );

            if (endDate < startDate) {
                throw problem(400, 'Invalid contract period.');
            }

            const connection = db.promise();

            const actor = await approval.freshUser(
                connection,
                req.session.user.user_id
            );

            if (!['hr', 'human resources'].includes(
                norm(actor.department)
            )) {
                throw problem(
                    403,
                    'Only HR can configure contract dates.'
                );
            }

            const [result] = await connection.query(`
                UPDATE users
                SET contract_start_date = ?,
                    contract_end_date = ?
                WHERE LOWER(TRIM(user_id)) = ?
                  AND contract_start_date IS NULL
                  AND contract_end_date IS NULL
            `, [
                startDate,
                endDate,
                norm(employeeId)
            ]);

            if (result.affectedRows === 0) {
                throw problem(
                    409,
                    'Employee not found or contract dates already configured.'
                );
            }

            return res.json({
                success: true,
                message: 'Contract dates configured successfully.'
            });

        } catch (error) {
            const status = error.status || 500;

            if (status === 500) {
                console.error(
                    'Contract configuration error:', error
                );
            }

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Failed to configure contract dates.'
                    : error.message
            });
        }
    }
);
router.post(
    '/api/submit-contract-renewal',
    requireHRAccess,
    contractUpload,

    async (req, res) => {
        let saved = false;

        try {
            const body = req.body || {};

            const employeeId = text(
                body.employee_id, 'employee ID', 50
            );

            const data = validate(body);

            const result = await saveContractRenewalWithWorkflow({
                sessionUserId: req.session.user.user_id,
                employeeId,

                saveRequest: (connection, context) => {
                    const { actor, employee } = context;
                    if (
                        !employee.contract_start_date ||
                        !employee.contract_end_date
                    ) {
                        throw problem(
                            409,
                            'Employee contract dates are not configured. Please update the employee profile first.'
                        );
                    }

                    if (
                        data.current_start_date !== employee.contract_start_date ||
                        data.current_end_date !== employee.contract_end_date
                    ) {
                        throw problem(
                            409,
                            'Current contract information has changed. Please reload the form.'
                        );
                    }

                    const record = {
                        requested_by: actor.user_id,
                        requester_position: actor.position,
                        department: actor.department,
                        request_date: mysql.raw('CURRENT_DATE()'),

                        employee_id: employee.user_id,
                        employee_name: employee.name,
                        employee_department: employee.department,
                        position: employee.position,

                        current_salary: salary(
                            employee.basic_salary, 'current salary'
                        ),

                        ...data,

                        supporting_document: req.file
                            ? `private_uploads/contract-renewal/${req.file.filename}`
                            : null,

                        status: 'Pending'
                    };

                    return connection.query(
                        'INSERT INTO contract_renewals SET ?',
                        [record]
                    );
                }
            });

            saved = true;

            return res.status(201).json({
                success: true,
                id: result.insertId,
                message: 'Contract Renewal submitted successfully.'
            });

        } catch (error) {
            if (!saved) {
                await removeAttachment(req.file);
            }

            if (
                error.code === 'ER_DUP_ENTRY' &&
                error.sqlMessage?.includes('uq_contract_active_employee')
            ) {
                return res.status(409).json({
                    success: false,
                    message: 'This employee already has a contract renewal pending approval or awaiting HR implementation.'
                });
            }

            if (
                error.code === 'ER_DUP_ENTRY' &&
                error.sqlMessage?.includes('uq_contract_submission')
            ) {
                return res.status(409).json({
                    success: false,
                    message: 'This form was already submitted.'
                });
            }

            const status = error.status || 500;

            if (status === 500) {
                console.error(
                    'Contract Renewal error:',
                    error.code
                );
            }

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Unable to process Contract Renewal.'
                    : error.message
            });
        }
    }
);


async function contractDetails(req, res) {
    let connection;

    res.set('Cache-Control', 'no-store');

    try {
        const {
            host, port, user, password, database,
            socketPath, ssl, timezone
        } = db.config;

        connection = await mysql.createConnection({
            host, port, user, password, database,
            socketPath, ssl, timezone,
            dateStrings: ['DATE']
        });

        const id = approval.requestId(
            req.params.id ?? req.query.id
        );

        const actor = await approval.freshUser(
            connection,
            req.session.user.user_id
        );

        const [records] = await connection.query(`
            SELECT
                f.*,
                r.name AS requested_by_name,
                u.phone_no,
                u.email
            FROM contract_renewals f
            LEFT JOIN users r
                ON r.user_id COLLATE utf8mb4_general_ci =
                   f.requested_by COLLATE utf8mb4_general_ci
            LEFT JOIN users u
                ON u.user_id COLLATE utf8mb4_general_ci =
                   f.employee_id COLLATE utf8mb4_general_ci
            WHERE f.id = ?
        `, [id]);

        if (!records.length) {
            throw problem(404, 'Contract Renewal not found.');
        }

        const record = records[0];

        delete record.submission_key;

        const [steps] = await connection.query(`
            SELECT
                s.*,
                u.name AS acted_by_name
            FROM contract_renewal_steps s
            LEFT JOIN users u
                ON u.user_id COLLATE utf8mb4_general_ci =
                   s.acted_by
            WHERE s.contract_renewal_id = ?
            ORDER BY s.step_order
        `, [id]);

        if (!approval.canRead(actor, record, steps)) {
            const [copies] = await connection.query(`
                SELECT 1
                FROM contract_renewal_notifications
                WHERE contract_renewal_id = ?
                  AND recipient_id = ?
                  AND kind = 'cc'
            `, [id, actor.user_id]);

            if (
                copies.length &&
                !req.params.id &&
                record.status === 'Approved'
            ) {
                return res.status(403).json({
                    success: false,
                    cc_notice: true,
                    message:
                        'Contract Renewal #' + id +
                        ' was approved. This is a notification only.'
                });
            }

            throw problem(403, 'Access denied.');
        }

        if (/\/document\/?$/i.test(req.path)) {
            const document = String(
                record.supporting_document || ''
            ).replace(/\\/g, '/');

            const match = /^\/?(uploads|private_uploads\/contract-renewal)\/([^/\\:]+)$/i.exec(
                document
            );

            if (!match || match[2].startsWith('.')) {
                return res.sendStatus(404);
            }

            const folder = match[1].toLowerCase() === 'uploads'
                ? 'uploads'
                : 'private_uploads/contract-renewal';

            const filePath = path.join(
                __dirname,
                '..',
                folder,
                match[2]
            );

            return res.download(filePath, error => {
                if (error && !res.headersSent) {
                    res.sendStatus(404);
                }
            });
        }

        record.supporting_document =
            record.supporting_document
                ? 'api/contract-renewal/' + id + '/document'
                : null;

        record.requester_department = record.department;

        record.department =
            record.employee_department || record.department;

        const current =
            steps.length && record.status === 'Pending'
                ? approval.validatePending(record, steps)
                : null;

        const canApprove = approval.canAct(actor, current);
        const expectedRoles = [
            'Head of Department',
            'VGM',
            'CEO',
            'Chairman',
            'HR Specialist'
        ];

        const canApplyRenewal =
            ['hr', 'human resources'].includes(norm(actor.department)) &&
            record.status === 'Approved' &&
            !record.applied_at &&
            !record.applied_by &&
            steps.length === expectedRoles.length &&
            steps.every((step, index) =>
                Number(step.step_order) === index + 1 &&
                norm(step.approver_role) === norm(expectedRoles[index]) &&
                step.status === 'Approved' &&
                step.acted_by &&
                step.acted_at
            ) &&
            !!norm(record.employee_department) &&
            norm(steps[0].approver_department) ===
            norm(record.employee_department);
        return res.json({
            success: true,
            data: {
                ...record,
                approval_steps: steps,
                current_step: current,
                can_approve: canApprove,
                can_apply_renewal: canApplyRenewal
            }
        });

    } catch (error) {
        const status = error.status || 500;

        if (status === 500) {
            console.error(
                'Contract Renewal details error:',
                error.code
            );
        }

        return res.status(status).json({
            success: false,
            message: status === 500
                ? 'Unable to load Contract Renewal details.'
                : error.message
        });

    } finally {
        if (connection) {
            await connection.end().catch(() => { });
        }
    }
}

router.get(
    '/api/contract-renewal/:id/document',
    requireLogin,
    contractDetails
);

router.get(
    '/api/contract-renewal/:id',
    requireLogin,
    contractDetails
);

router.get('/api/request-details', (req, res, next) => {
    const type = norm(req.query.type)
        .replace(/[-_]/g, ' ');

    if (![
        'contract renewal',
        'contract renewal form',
        'contract renewals'
    ].includes(type)) {
        return next();
    }

    return requireLogin(req, res, () =>
        contractDetails(req, res)
    );
});
router.get('/api/contract-expiry/notifications', requireLogin, async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
        const notifications = await require(
            '../utils/contract-expiry-reminders'
        ).inbox(
            db.promise(),
            req.session.user.user_id
        );

        return res.json({
            success: true,
            notifications
        });

    } catch (error) {
        console.error(
            'Contract expiry notification lookup failed:',
            error.code
        );

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve contract expiry notifications.'
        });
    }
});
// CR-09: Implement approved Contract Renewal
router.post(
    '/api/contract-renewal/:id/apply',
    requireLogin,
    requireHRAccess,
    async (req, res) => {
        let connection;

        try {
            const {
                host, port, user, password, database,
                socketPath, ssl, timezone
            } = db.config;

            connection = await mysql.createConnection({
                host,
                port,
                user,
                password,
                database,
                socketPath,
                ssl,
                timezone,
                dateStrings: ['DATE']
            });

            const result = await approval.applyRenewal(
                connection,
                req.session.user.user_id,
                req.params.id
            );

            return res.json(result);

        } catch (error) {
            const status = [400, 401, 403, 404, 409]
                .includes(error.status)
                ? error.status
                : 500;

            if (status === 500) {
                console.error(
                    'Contract Renewal implementation failed:',
                    error.code || 'UNKNOWN'
                );
            }

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Unable to implement Contract Renewal.'
                    : error.message
            });

        } finally {
            if (connection) {
                await connection.end().catch(() => { });
            }
        }
    }
);
// CR-09: Approved renewals awaiting HR implementation
router.get(
    '/api/hr/contract-renewals-to-apply',
    requireLogin,
    requireHRAccess,
    async (req, res) => {
        res.set('Cache-Control', 'no-store');

        try {
            const connection = db.promise();

            const actor = await approval.freshUser(
                connection,
                req.session.user.user_id
            );

            if (!['hr', 'human resources'].includes(
                norm(actor.department)
            )) {
                throw problem(403, 'Access denied.');
            }

            const [data] = await connection.query(`
                SELECT
                    c.id,
                    c.employee_id,
                    c.employee_name,
                    c.employee_department,
                    c.current_end_date,
                    c.proposed_start_date,
                    c.proposed_end_date,
                    c.status
                FROM contract_renewals c
                WHERE c.status = 'Approved'
                  AND c.applied_at IS NULL
                  AND c.applied_by IS NULL
                  AND (
                      SELECT COUNT(*)
                      FROM contract_renewal_steps s
                      WHERE s.contract_renewal_id = c.id
                  ) = 5
                  AND (
                      SELECT COUNT(*)
                      FROM contract_renewal_steps s
                      WHERE s.contract_renewal_id = c.id
                        AND s.status = 'Approved'
                        AND s.acted_by IS NOT NULL
                        AND s.acted_at IS NOT NULL
                  ) = 5
                ORDER BY c.proposed_start_date, c.id
            `);

            return res.json({
                success: true,
                data
            });

        } catch (error) {
            const status = [401, 403].includes(error.status)
                ? error.status
                : 500;

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Unable to load approved contract renewals.'
                    : error.message
            });
        }
    }
);
module.exports = router;