'use strict';

const express = require('express');
const mysql = require('mysql2/promise');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');

const {
    problem,
    norm,
    isHR,
    saveHiringApprovalWithWorkflow
} = require('../utils/hiring-approval-workflow');

const approval = require('../utils/hiring-approval');

const router = express.Router();

async function openConnection() {
    const {
        host, port, user, password, database,
        socketPath, ssl, timezone
    } = db.config;

    return mysql.createConnection({
        host, port, user, password, database,
        socketPath, ssl, timezone, dateStrings: ['DATE']
    });
}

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

function salary(value, label, required = true) {
    if (!required && (value == null || value === '')) {
        return null;
    }

    if (!['string', 'number'].includes(typeof value)) {
        throw problem(400, `Invalid ${label}.`);
    }

    const raw = String(value)
        .trim()
        .replace(/^RM\s*/i, '');

    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) {
        throw problem(400, `Invalid ${label}.`);
    }

    const amount = raw.replace(/,/g, '');

    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount)) {
        throw problem(400, `Invalid ${label}.`);
    }

    return amount;
}

function yesNo(value, label) {
    if (typeof value !== 'string' || !['yes', 'no'].includes(norm(value))) {
        throw problem(400, `Invalid ${label}.`);
    }

    return norm(value) === 'yes' ? 'Yes' : 'No';
}

// Match the form's inclusive month/day calculation without local DST offsets.
function period(start, end) {
    const from = new Date(start);
    const until = new Date(Date.parse(end) + 86400000);
    let months = (until.getUTCFullYear() - from.getUTCFullYear()) * 12
        + until.getUTCMonth() - from.getUTCMonth();
    const anchor = n => Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + n, from.getUTCDate());
    if (anchor(months) > until) months--;
    const days = (until - anchor(months)) / 86400000;
    return [months && months + (months === 1 ? ' Month' : ' Months'),
        days && days + (days === 1 ? ' Day' : ' Days')].filter(Boolean).join(' ');
}

function validate(body) {
    if (body.submission_key != null && (typeof body.submission_key !== 'string' ||
        !/^[a-f0-9]{32}$/.test(body.submission_key))) {
        throw problem(400, 'Invalid submission key.');
    }
    const ratingKeys = [
        'jobKnowledge',
        'relevantExperience',
        'verbalCommunication',
        'attitude',
        'experience'
    ];

    const ratings = {};

    for (const key of ratingKeys) {
        const raw = body.ratings?.[key];

        if (
            !['number', 'string'].includes(typeof raw) ||
            !/^[1-5]$/.test(String(raw))
        ) {
            throw problem(400, `Invalid rating: ${key}.`);
        }

        ratings[key] = Number(raw);
    }

    const total = Object.values(ratings)
        .reduce((sum, value) => sum + value, 0);

    const joinDate = date(body.join_date, 'join date');
    const endDate = date(body.end_date, 'end date');

    if (endDate < joinDate) {
        throw problem(400, 'End date cannot precede join date.');
    }

    const interviewTime = body.interview_time;

    if (
        typeof interviewTime !== 'string' ||
        !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(interviewTime)
    ) {
        throw problem(400, 'Invalid interview time.');
    }

    const recommendations = [
        'Strong Hire',
        'Hire',
        'Not Suitable, no hire',
        '2nd round interview required'
    ];

    const recommendation = recommendations.find(
        item => norm(item) === norm(body.recommendation)
    );

    if (typeof body.recommendation !== 'string' || !recommendation) {
        throw problem(400, 'Invalid recommendation.');
    }

    return {
        candidate_name:
            text(body.candidate_name, 'candidate name', 150),

        applied_position:
            text(body.applied_position, 'applied position', 100),

        interviewer_name:
            text(body.interviewer_name, 'interviewer name', 150),

        interview_date:
            date(body.interview_date, 'interview date'),

        interview_time: interviewTime,
        join_date: joinDate,
        end_date: endDate,

        period: period(joinDate, endDate),
        submission_key: body.submission_key ?? null,

        ratings: JSON.stringify(ratings),
        total_points: total,
        passing_points: 15,
        max_points: 25,
        passed: total >= 15 ? 1 : 0,

        overall_comment:
            text(body.overall_comment, 'overall comment', 10000),

        conclusion:
            text(body.conclusion, 'conclusion', 10000),

        propose_role:
            text(body.propose_role, 'proposed role', 150),

        recommendation,

        current_salary:
            salary(body.current_salary, 'current salary', false),

        expected_salary:
            salary(body.expected_salary, 'expected salary'),

        suggested_salary:
            salary(body.suggested_salary, 'suggested salary'),

        reason_for_leaving:
            text(body.reason_for_leaving, 'reason for leaving', 10000, false),

        overtime_concerns:
            yesNo(body.overtime_concerns, 'overtime concerns'),

        business_trip_concerns:
            yesNo(body.business_trip_concerns, 'business trip concerns'),

        night_shift:
            yesNo(body.night_shift, 'night shift')
    };
}

function handleError(res, error) {
    const status = error.status || 500;

    if (status === 500) {
        console.error('Hiring Approval error:', error.code);
    }

    return res.status(status).json({
        success: false,
        message: status === 500
            ? 'Unable to process Hiring Approval.'
            : error.message
    });
}


// Submit Hiring Approval
router.post(
    '/api/hiring-approval',
    requireLogin,
    async (req, res) => {
        try {
            const body = req.body || {};
            const data = validate(body);

            const result = await saveHiringApprovalWithWorkflow({
                sessionUserId: req.session.user.user_id,
                hiringDepartment: body.hiring_department,

                saveRequest: (connection, context) => {
                    const record = {
                        requested_by: context.actor.user_id,
                        request_date: mysql.raw('CURRENT_DATE()'),
                        department: context.actor.department,
                        hiring_department: context.hiringDepartment,
                        ...data,
                        status: 'Pending'
                    };

                    return connection.query(
                        'INSERT INTO hiring_approvals SET ?',
                        [record]
                    );
                }
            });

            res.status(201).json({
                success: true,
                id: result.insertId,
                message: 'Hiring Approval submitted successfully.'
            });

        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY' && error.sqlMessage?.includes('uq_hiring_submission')) {
                return res.status(409).json({ success: false, message: 'This form was already submitted.' });
            }
            handleError(res, error);
        }
    }
);


// Available hiring departments
router.get(
    '/api/hiring-approval/departments',
    requireLogin,
    async (req, res) => {
        let connection;

        try {
            connection = await openConnection();

            const user = await approval.freshUser(
                connection,
                req.session.user.user_id
            );

            if (!isHR(user)) {
                throw problem(403, 'Access denied.');
            }

            const [rows] = await connection.query(`
                SELECT DISTINCT TRIM(department) AS department
                FROM users
                WHERE LOWER(TRIM(position)) IN (
                    'manager', 'head of department', 'hod'
                )
                AND department IS NOT NULL
                AND TRIM(department) <> ''
                ORDER BY department
            `);

            res.json({
                success: true,
                data: rows.map(row => row.department)
            });

        } catch (error) {
            handleError(res, error);

        } finally {
            if (connection) {
                await connection.end().catch(() => { });
            }
        }
    }
);


// Request details and approval history
async function hiringDetails(req, res) {
    let connection;

    res.set('Cache-Control', 'no-store');

    try {
        connection = await openConnection();

        const id = approval.requestId(req.params.id ?? req.query.id);

        const user = await approval.freshUser(
            connection,
            req.session.user.user_id
        );

        const [records] = await connection.query(`
                SELECT h.*, u.name AS requested_by_name, u.position AS requester_position
                FROM hiring_approvals h
                LEFT JOIN users u
                    ON u.user_id = h.requested_by COLLATE utf8mb4_general_ci
                WHERE h.id = ?
            `, [id]);

        if (!records.length) {
            throw problem(404, 'Hiring Approval not found.');
        }

        const record = records[0];
        delete record.submission_key;

        const [steps] = await connection.query(`
                SELECT s.*, u.name AS acted_by_name
                FROM hiring_approval_steps s
                LEFT JOIN users u
                    ON u.user_id = s.acted_by
                WHERE s.hiring_approval_id = ?
                ORDER BY s.step_order
            `, [id]);

        if (!approval.canRead(user, record, steps)) {
            const [copies] = await connection.query(
                "SELECT 1 FROM hiring_approval_notifications WHERE hiring_approval_id = ? AND recipient_id = ? AND kind = 'cc'",
                [id, user.user_id]);
            if (copies.length && !req.params.id && record.status === 'Approved') {
                return res.status(403).json({ success: false, cc_notice: true,
                    message: 'Hiring Approval #' + id + ' was approved. This is a notification only.' });
            }
            throw problem(403, 'Access denied.');
        }

        const document = record.supporting_document;
        if (req.params.id && /\/document\/?$/i.test(req.path)) {
            const match = /^\/?uploads\/([^/\\:]+)$/i.exec(String(document || '').replace(/\\/g, '/'));
            if (!match || match[1].startsWith('.')) return res.sendStatus(404);
            return res.download(require('path').join(__dirname, '..', 'uploads', match[1]));
        }
        record.supporting_document = document ? 'api/hiring-approval/' + id + '/document' : null;
        if (record.candidate_name) {
            record.employee_name = record.requested_by_name || record.requested_by;
            record.employee_id = record.requested_by;
            record.position = record.requester_position;
        }
        const current = steps.length &&
            record.status === 'Pending'
            ? approval.validatePending(record, steps)
            : null;

        res.json({
            success: true,
            data: {
                ...record,
                approval_steps: steps,
                current_step: current,
                can_approve: approval.canAct(user, current)
            },
            approval_steps: steps,
            current_step: current,
            can_approve: approval.canAct(user, current)
        });

    } catch (error) {
        handleError(res, error);

    } finally {
        if (connection) {
            await connection.end().catch(() => { });
        }
    }
}

router.get('/api/hiring-approval/:id/document', requireLogin, hiringDetails);

router.get(
    '/api/hiring-approval/:id',
    requireLogin,
    hiringDetails
);

router.get('/api/request-details', (req, res, next) => {
    const type = norm(req.query.type).replace(/[-_]/g, ' ');

    if (!['hiring approval', 'hiring approval form'].includes(type)) {
        return next();
    }

    return requireLogin(req, res, () => hiringDetails(req, res));
});

router.post(
    '/api/submit-hiring-approval',
    requireLogin,
    (req, res) => {
        res.status(410).json({
            success: false,
            message: 'Please use the latest Hiring Approval form.'
        });
    }
);

module.exports = router;