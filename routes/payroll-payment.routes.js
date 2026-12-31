'use strict';

const express = require('express');
const path = require('path');
const { requireLogin } = require('../middleware/auth');
const { decidePayroll } = require('../utils/payroll-payment');

const router = express.Router();

router.put(
    '/api/approval-queue/payroll-payment/:id',
    requireLogin,
    async (req, res) => {
        try {
            const result = await decidePayroll({
                sessionUserId: req.session.user.user_id,
                requestId: Number(req.params.id),
                stepOrder: Number(req.body.step_order),
                decision: req.body.status,
                remarks: req.body.remarks
            });

            return res.json(result);

        } catch (error) {
            const status = Number.isInteger(error.status) &&
                error.status >= 400 && error.status <= 599
                ? error.status
                : 500;

            console.warn(
                'Payroll approval failed:',
                error.code || status
            );

            return res.status(status).json({
                success: false,
                message: status < 500
                    ? error.message
                    : 'Unable to process Payroll approval.'
            });
        }
    }
);

const db = require('../config/database');
const { canReadPayroll } = require('../utils/payroll-payment');
const { canAct } = require('../utils/payroll-payment-workflow');

async function payrollDetails(req, res) {
        res.set('Cache-Control', 'no-store');

        try {
            const id = Number(req.params.id ?? req.query.id);

            if (!Number.isSafeInteger(id) || id <= 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid Payroll request ID.'
                });
            }

            const connection = db.promise();

            const [actors] = await connection.query(`
                SELECT user_id, name, department, position
                FROM users
                WHERE user_id = ?
            `, [req.session.user.user_id]);

            const actor = actors[0];

            if (!actor) {
                return res.status(401).json({
                    success: false,
                    message: 'Account not found.'
                });
            }

            const [records] = await connection.query(`
                SELECT
                    id, requested_by, requester_position,
                    department, request_date, payment_type, classification,
                    payment_period, payee_name, employee_id,
                    gross_amount, payment_description,
                    bank_name, bank_account_number,
                    requested_payment_date, cost_center,
                    epf_amount, socso_amount, eis_amount, skbbk_amount,
                    tax_amount, net_pay, remarks,
                    supporting_document, status,
                    payment_status, created_at
                FROM payroll_payment_requests
                WHERE id = ?
            `, [id]);

            const record = records[0];

            if (!record) {
                return res.status(404).json({
                    success: false,
                    message: 'Payroll request not found.'
                });
            }

            const [steps] = await connection.query(`
                SELECT *
                FROM payroll_payment_steps
                WHERE payroll_payment_id = ?
                ORDER BY step_order
            `, [id]);

            if (!canReadPayroll(actor, record, steps)) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied.'
                });
            }

            const [employees] = await connection.query(`
                SELECT department
                FROM users
                WHERE user_id = ?
                LIMIT 1
            `, [record.employee_id]);

            const employeeDepartment = employees[0]?.department || null;

            const [requesters] = await connection.query(`
                SELECT name
                FROM users
                WHERE user_id = ?
                LIMIT 1
            `, [record.requested_by]);

            const requesterName = requesters[0]?.name || null;

            const current = record.status === 'Pending'
                ? steps.find(step => step.status === 'Pending')
                : null;

            return res.json({
                success: true,
                data: {
                    ...record,
                    employee_name: record.payee_name,
                    requester_name: requesterName,
                    employee_department: employeeDepartment,
                    supporting_document_name: record.supporting_document
                        ? `payroll-${id}${path.extname(record.supporting_document)}`
                        : null,
                    supporting_document: record.supporting_document
                        ? `/api/payroll-payment/${id}/document`
                        : null,
                    approval_steps: steps,
                current_step: current || null,
                    can_approve: Boolean(
                        current && canAct(actor, current, record.requested_by)
                    )
                },
                approval_steps: steps
            });

        } catch (error) {
            console.warn(
                'Payroll details failed:',
                error.code || 'UNKNOWN'
            );

            return res.status(500).json({
                success: false,
                message: 'Unable to retrieve Payroll request.'
            });
        }
    }

router.get(
    '/api/payroll-payment/:id/document',
    requireLogin,
    async (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.set('X-Content-Type-Options', 'nosniff');

        try {
            const path = require('path');
            const fs = require('fs/promises');
            const id = Number(req.params.id ?? req.query.id);

            if (!Number.isSafeInteger(id) || id <= 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid Payroll request ID.'
                });
            }

            const connection = db.promise();

            const [actors] = await connection.query(`
                SELECT user_id, name, department, position
                FROM users
                WHERE user_id = ?
            `, [req.session.user.user_id]);

            const actor = actors[0];

            if (!actor) {
                return res.status(401).json({
                    success: false,
                    message: 'Account not found.'
                });
            }

            const [records] = await connection.query(`
                SELECT id, requested_by, status, supporting_document
                FROM payroll_payment_requests
                WHERE id = ?
            `, [id]);

            const record = records[0];

            if (!record) {
                return res.status(404).json({
                    success: false,
                    message: 'Payroll request not found.'
                });
            }

            const [steps] = await connection.query(`
                SELECT *
                FROM payroll_payment_steps
                WHERE payroll_payment_id = ?
                ORDER BY step_order
            `, [id]);

            const financeDocumentAccess =
                String(actor.department || '').trim().toLowerCase() === 'finance' &&
                record.status === 'Approved';

            if (!financeDocumentAccess && !canReadPayroll(actor, record, steps)) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied.'
                });
            }

            const stored = String(
                record.supporting_document || ''
            );

            const match = stored.match(
                /^private_uploads\/payroll-payment\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(?:pdf|jpg|jpeg|png))$/i
            );

            if (!match) {
                return res.status(404).json({
                    success: false,
                    message: 'Supporting document unavailable.'
                });
            }

            const root = await fs.realpath(
                path.resolve(
                    __dirname,
                    '../private_uploads/payroll-payment'
                )
            );

            const file = await fs.realpath(
                path.join(root, match[1])
            );

            if (path.dirname(file) !== root) {
                return res.status(403).json({
                    success: false,
                    message: 'Invalid document location.'
                });
            }

            const info = await fs.stat(file);

            if (!info.isFile()) {
                return res.status(404).json({
                    success: false,
                    message: 'Supporting document unavailable.'
                });
            }

            return res.download(
                file,
                `payroll-${id}${path.extname(file)}`,
                error => {
                    if (error && !res.headersSent) {
                        res.status(500).json({
                            success: false,
                            message: 'Unable to download document.'
                        });
                    } else if (error) {
                        res.destroy();
                    }
                }
            );

        } catch (error) {
            const status = error.code === 'ENOENT' ? 404 : 500;

            return res.status(status).json({
                success: false,
                message: status === 404
                    ? 'Supporting document unavailable.'
                    : 'Unable to retrieve supporting document.'
            });
        }
    }
);

const { previewPayroll } = require('../utils/payroll-preview');

router.post(
    '/api/payroll-payment/preview',
    requireLogin,
    async (req, res) => {
        res.set('Cache-Control', 'no-store');

        // Preview is restricted to explicitly enabled
        // payroll testing environments.
        if (
            process.env.PAYROLL_PREVIEW_ENABLED !== 'true' ||
            process.env.DB_NAME !== 'oa_payroll_test'
        ) {
            return res.status(503).json({
                success: false,
                message: 'Payroll preview is not enabled.'
            });
        }

        let connection;

        try {
            connection = await db.createDedicatedConnection();

            const [[database]] = await connection.query(
                'SELECT DATABASE() AS name'
            );

            if (database.name !== 'oa_payroll_test') {
                return res.status(503).json({
                    success: false,
                    message: 'Invalid preview environment.'
                });
            }

            const [actors] = await connection.query(`
                SELECT user_id, department
                FROM users
                WHERE user_id = ?
                LIMIT 1
            `, [req.session.user.user_id]);

            const actor = actors[0];

            if (!actor) {
                return res.status(401).json({
                    success: false,
                    message: 'Account not found.'
                });
            }

            if (
                String(actor.department || '')
                    .trim().toLowerCase() !== 'hr'
            ) {
                return res.status(403).json({
                    success: false,
                    message: 'HR access required.'
                });
            }

            const body = req.body || {};

            const result = await previewPayroll(
                connection,
                {
                    employee_id: body.employee_id,
                    payment_period: body.payment_period,
                    payment_type: body.payment_type,
                    classification: body.classification,
                    gross_amount: body.gross_amount
                }
            );

            return res.json({
                success: true,
                data: result
            });

        } catch (error) {
            const status =
                Number.isInteger(error.status) &&
                error.status >= 400 &&
                error.status <= 599
                    ? error.status
                    : 500;

            console.warn(
                'Payroll preview failed:',
                error.code || status
            );

            return res.status(status).json({
                success: false,
                code: error.code &&
                    error.code.startsWith('PAYROLL_')
                        ? error.code
                        : 'PAYROLL_PREVIEW_FAILED',
                message: status < 500
                    ? error.message
                    : 'Payroll calculation unavailable.'
            });
        } finally {
            if (connection) {
                try {
                    await connection.end();
                } catch {
                    connection.destroy();
                }
            }
        }
    }
);

router.get(
    '/api/payroll-payment/:id',
    requireLogin,
    payrollDetails
);

router.get('/api/request-details', (req, res, next) => {
    const type = String(req.query.type || '')
        .trim()
        .toLowerCase()
        .replace(/[-_]/g, ' ');

    if (![
        'payroll payment',
        'payroll payment request',
        'payroll payment requests',
        'payroll payment request form'
    ].includes(type)) {
        return next();
    }

    return requireLogin(req, res, () =>
        payrollDetails(req, res)
    );
});

module.exports = router;