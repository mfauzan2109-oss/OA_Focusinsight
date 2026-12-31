'use strict';

const express = require('express');
const mysql = require('mysql2/promise');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');
const { problem, norm } = require('../utils/contract-renewal-workflow');
const workflow = require('../utils/printing-production-workflow');
const submission = require('../utils/printing-production-submission');

const router = express.Router();

async function transaction(req, action) {
    const config = db.config;

    const connection = await mysql.createConnection({
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password,
        database: config.database,
        socketPath: config.socketPath,
        ssl: config.ssl,
        timezone: config.timezone,
        dateStrings: ['DATE']
    });

    try {
        await connection.beginTransaction();

        const [[actor]] = await connection.execute(
            `SELECT user_id, name, department, position, company_name
             FROM users WHERE user_id = ? FOR UPDATE`,
            [req.session.user.user_id]
        );

        if (!actor) throw problem(401, 'Authentication required.');

        const result = await action(connection, actor);

        await connection.commit();

        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        await connection.end();
    }
}

function endpoint(handler) {
    return async (req, res) => {
        res.set('Cache-Control', 'no-store');

        try {
            await handler(req, res);
        } catch (error) {
            const status = Number(error.status || error.statusCode);

            if (status >= 400 && status < 500) {
                return res.status(status).json({
                    success: false,
                    message: error.message
                });
            }

            console.error('Printing API failed:', error.code || 'INTERNAL');

            return res.status(500).json({
                success: false,
                message: 'Printing request operation failed.'
            });
        }
    };
}

function requestId(value) {
    const id = Number(value);

    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
        throw problem(400, 'Invalid request ID.');
    }

    return id;
}

async function details(connection, actor, id) {
    const [[request]] = await connection.execute(
        'SELECT * FROM printing_production_requests WHERE id = ?',
        [id]
    );

    if (!request) throw problem(404, 'Application not found.');

    const [steps] = await connection.execute(
        `SELECT * FROM printing_production_steps
         WHERE request_id = ? ORDER BY step_order`,
        [id]
    );

    const current = steps.find(s => s.status === 'Pending');

    const owner = norm(actor.user_id) === norm(request.employee_id);

    const previous = steps.some(s =>
        norm(s.acted_by) === norm(actor.user_id) &&
        ['Approved', 'Rejected'].includes(s.status)
    );

    const canApprove = request.status === 'Pending' &&
        workflow.canApprove(actor, current, request.employee_id);

    if (!owner && !previous && !canApprove) {
        throw problem(403, 'Access denied.');
    }

    const [documents] = await connection.execute(
        `SELECT document_type, original_name, mime_type
         FROM printing_production_documents WHERE request_id = ?`,
        [id]
    );

    return {
        request,
        steps,
        documents: documents.map(document => ({
            ...document,
            document_url:
                `/api/printing-production/${id}/documents/${document.document_type}`
        })),
        canApprove,
        currentStep: current?.step_order || null
    };
}

router.post([
    '/api/submit-printing-production-request',
    '/api/submit-printing-production'
], requireLogin, submission.parseSubmission, endpoint(async (req, res) => {
    let result;

    try {
        result = await transaction(req, (connection, actor) =>
            submission.submit(connection, actor, req.body, req.files)
        );
    } finally {
        submission.clearUploads(req.files);
    }

    await workflow.deliver(result.messages);

    res.json({
        success: true,
        id: result.requestId,
        requestId: result.requestId,
        message: result.message
    });
}));

const decisionHandler = endpoint(async (req, res) => {
    const id = requestId(req.params.id);

    const decision = req.body.decision || req.body.status;
    const remarks = req.body.remarks || '';

    if (!['Approved', 'Rejected'].includes(decision)) {
        throw problem(400, 'Invalid decision.');
    }

    if (typeof remarks !== 'string' || remarks.length > 5000) {
        throw problem(400, 'Invalid remarks.');
    }

    const result = await transaction(req, (connection, actor) =>
        workflow.act(connection, id, actor, decision, remarks.trim())
    );

    await workflow.deliver(result.messages);

    res.json({
        success: true,
        status: result.status
    });
});

router.post(
    '/api/printing-production/:id/decision',
    requireLogin,
    decisionHandler
);

router.put([
    '/api/approval-queue/printing-production/:id',
    '/api/approval-queue/printing_production_requests/:id',
    '/api/approval-queue/printing/:id'
], requireLogin, decisionHandler);

router.get('/api/printing-production-requests', requireLogin,
    endpoint(async (req, res) => {
        const data = await transaction(req, (connection, actor) =>
            workflow.myRequests(connection, actor.user_id)
        );

        res.json({ success: true, data });
    })
);

router.get('/api/printing-production/:id', requireLogin,
    endpoint(async (req, res) => {
        const id = requestId(req.params.id);

        const result = await transaction(req, (connection, actor) =>
            details(connection, actor, id)
        );

        res.json({ success: true, ...result });
    })
);

router.get('/api/request-details', (req, res, next) => {
    if (!/printing/i.test(String(req.query.type || ''))) return next();

    requireLogin(req, res, () => endpoint(async (req, res) => {
        const id = requestId(req.query.id);

        const result = await transaction(req, (connection, actor) =>
            details(connection, actor, id)
        );

        res.json({
            success: true,
            data: {
                ...result.request,
                employee_name: result.request.name,
                approval_steps: result.steps,
                documents: result.documents,
                can_approve: result.canApprove,
                current_step: result.currentStep
            }
        });
    })(req, res));
});

router.get('/api/printing-production/:id/documents/:type', requireLogin,
    endpoint(async (req, res) => {
        const id = requestId(req.params.id);
        const type = req.params.type;

        if (!['artwork', 'other_reference', 'quotation'].includes(type)) {
            throw problem(400, 'Invalid document type.');
        }

        const document = await transaction(req, async (connection, actor) => {
            await details(connection, actor, id);

            const [[record]] = await connection.execute(
                `SELECT original_name, mime_type, content
                 FROM printing_production_documents
                 WHERE request_id = ? AND document_type = ?`,
                [id, type]
            );

            if (!record) throw problem(404, 'Document not found.');

            return record;
        });

        res.attachment(document.original_name);
        res.set('Content-Type', document.mime_type);
        res.set('X-Content-Type-Options', 'nosniff');
        res.send(document.content);
    })
);

router.patch(
    '/api/printing-production-requests/:id/status',
    requireLogin,
    decisionHandler
);

async function completionAccess(connection, actor, id) {
    const [[request]] = await connection.execute(
        `SELECT id, employee_id, status
         FROM printing_production_requests
         WHERE id = ? FOR UPDATE`,
        [id]
    );

    if (!request) throw problem(404, 'Request not found.');

    const [[admin]] = await connection.execute(
        `SELECT c.recipient_id
         FROM printing_production_cc_recipients c
         JOIN printing_production_cc_config cfg
           ON cfg.user_id = c.recipient_id
         WHERE c.request_id = ?
           AND c.recipient_id = ?`,
        [id, actor.user_id]
    );

    const owner = norm(actor.user_id) === norm(request.employee_id);

    return {
        request,
        owner,
        admin: !!admin && !owner
    };
}

router.get('/api/printing-production/:id/completion',
    requireLogin, endpoint(async (req, res) => {
        const id = requestId(req.params.id);

        const result = await transaction(req, async (connection, actor) => {
            const access = await completionAccess(connection, actor, id);

            if (!access.owner && !access.admin) {
                throw problem(403, 'Access denied.');
            }

            const [[completion]] = await connection.execute(
                `SELECT completed_by, completed_at, remarks
                 FROM printing_production_completion
                 WHERE request_id = ?`,
                [id]
            );

            return {
                approval_status: access.request.status,
                completion_status: completion
                    ? 'Completed'
                    : access.request.status === 'Approved'
                        ? 'Awaiting Completion'
                        : 'Not Applicable',
                can_complete: access.admin &&
                    access.request.status === 'Approved' &&
                    !completion,
                completion: completion || null
            };
        });

        res.json({ success: true, ...result });
    })
);

router.get('/api/printing-production-completion-queue',
    requireLogin, endpoint(async (req, res) => {
        const data = await transaction(req, async (connection, actor) => {
            const [[admin]] = await connection.execute(
                `SELECT user_id FROM printing_production_cc_config
                 WHERE user_id = ?`,
                [actor.user_id]
            );

            if (!admin) throw problem(403, 'Access denied.');

            const [rows] = await connection.execute(
                `SELECT r.id, r.name, r.department,
                        r.request_type, r.required_completion_date,
                        r.status AS approval_status,
                        CASE WHEN p.request_id IS NULL
                             THEN 'Awaiting Completion'
                             ELSE 'Completed'
                        END AS completion_status,
                        p.completed_at
                 FROM printing_production_requests r
                 JOIN printing_production_cc_recipients c
                   ON c.request_id = r.id
                 LEFT JOIN printing_production_completion p
                   ON p.request_id = r.id
                 WHERE c.recipient_id = ?
                   AND r.employee_id <> ?
                   AND r.status = 'Approved'
                 ORDER BY r.id DESC`,
                [actor.user_id, actor.user_id]
            );

            return rows;
        });

        res.json({ success: true, data });
    })
);

router.post('/api/printing-production/:id/complete',
    requireLogin, endpoint(async (req, res) => {
        const id = requestId(req.params.id);
        const remarks = req.body.remarks ?? '';

        if (typeof remarks !== 'string' || remarks.length > 5000) {
            throw problem(400, 'Invalid completion remarks.');
        }

        const result = await transaction(req, async (connection, actor) => {
            const access = await completionAccess(connection, actor, id);

            if (!access.admin) {
                throw problem(403, 'Completion access denied.');
            }

            if (access.request.status !== 'Approved') {
                throw problem(409, 'Request must be approved first.');
            }

            const [[existing]] = await connection.execute(
                `SELECT request_id
                 FROM printing_production_completion
                 WHERE request_id = ?`,
                [id]
            );

            if (existing) {
                throw problem(409, 'Request already completed.');
            }

            await connection.execute(
                `INSERT INTO printing_production_completion
                    (request_id, completed_by, remarks)
                 VALUES (?, ?, ?)`,
                [id, actor.user_id, remarks.trim()]
            );

            return {
                approval_status: 'Approved',
                completion_status: 'Completed'
            };
        });

        res.json({ success: true, ...result });
    })
);

module.exports = router;