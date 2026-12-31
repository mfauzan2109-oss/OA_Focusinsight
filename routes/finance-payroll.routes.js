'use strict';

const express = require('express');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');
const {
    isFinance,
    confirmPayment
} = require('../utils/payroll-payment-processing');

const router = express.Router();

async function requireFinance(req, res, next) {
    res.set('Cache-Control', 'no-store');

    try {
        const [users] = await db.promise().query(`
            SELECT user_id, department, position
            FROM users
            WHERE user_id = ?
        `, [req.session.user.user_id]);

        const actor = users[0];

        if (!actor) {
            return res.status(401).json({
                success: false,
                message: 'Account not found.'
            });
        }

        if (!isFinance(actor)) {
            return res.status(403).json({
                success: false,
                message: 'Finance access required.'
            });
        }

        return next();

    } catch (error) {
        return handleError(res, error);
    }
}

function handleError(res, error) {
    const status = Number.isInteger(error.status) &&
        error.status >= 400 && error.status <= 599
        ? error.status : 500;

    console.warn('Finance Payroll failed:', error.code || status);

    return res.status(status).json({
        success: false,
        message: status < 500
            ? error.message
            : 'Unable to process Finance Payroll request.'
    });
}

router.get(
    '/api/finance/payroll',
    requireLogin,
    requireFinance,
    async (req, res) => {
        try {
            const [records] = await db.promise().query(`
                SELECT
                    id, requested_by, payee_name,
                    employee_id, payment_type,
                    payment_period, gross_amount,
                    net_pay, requested_payment_date,
                    cost_center, status, payment_status,
                    paid_by, paid_at, actual_payment_date,
                    payment_reference, created_at
                FROM payroll_payment_requests
                WHERE status = 'Approved'
                ORDER BY
                    (payment_status = 'Unpaid') DESC,
                    COALESCE(paid_at, created_at) DESC,
                    id DESC
            `);

            return res.json({
                success: true,
                data: records
            });

        } catch (error) {
            return handleError(res, error);
        }
    }
);

router.get(
    '/api/finance/payroll/:id',
    requireLogin,
    requireFinance,
    async (req, res) => {
        try {
            const id = Number(req.params.id);

            if (!Number.isSafeInteger(id) || id <= 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid Payroll request ID.'
                });
            }

            const [records] = await db.promise().query(`
                SELECT
                    id, requested_by, requester_position,
                    department, request_date, payment_type, classification,
                    payment_period, payee_name, employee_id,
                    gross_amount, payment_description,
                    bank_name, bank_account_number,
                    requested_payment_date, cost_center,
                    epf_amount, socso_amount, eis_amount, skbbk_amount,
                    tax_amount, net_pay, remarks,
                    status, payment_status, paid_by,
                    paid_at, actual_payment_date,
                    payment_reference, payment_remarks,
                    created_at
                FROM payroll_payment_requests
                WHERE id = ?
                  AND status = 'Approved'
            `, [id]);

            if (!records.length) {
                return res.status(404).json({
                    success: false,
                    message: 'Approved Payroll request not found.'
                });
            }

            const [steps] = await db.promise().query(`
                SELECT step_order, step_label,
                       approver_role, status,
                       acted_by, acted_at, remarks
                FROM payroll_payment_steps
                WHERE payroll_payment_id = ?
                ORDER BY step_order
            `, [id]);

            return res.json({
                success: true,
                data: {
                    ...records[0],
                    approval_steps: steps,
                    can_pay: records[0].payment_status === 'Unpaid'
                }
            });

        } catch (error) {
            return handleError(res, error);
        }
    }
);

router.put(
    '/api/finance/payroll/:id/pay',
    requireLogin,
    requireFinance,
    async (req, res) => {
        try {
            const body = req.body || {};

            const result = await confirmPayment({
                sessionUserId: req.session.user.user_id,
                requestId: Number(req.params.id),
                paymentDate: body.actual_payment_date,
                paymentReference: body.payment_reference,
                paymentRemarks: body.payment_remarks
            });

            return res.json(result);

        } catch (error) {
            return handleError(res, error);
        }
    }
);

module.exports = router;