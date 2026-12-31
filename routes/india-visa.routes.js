'use strict';

const express = require('express');
const mysql = require('mysql2/promise');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');
const { problem, norm } = require('../utils/contract-renewal-workflow');
const workflow = require('../utils/india-visa-workflow');
const submission = require('../utils/india-visa-submission');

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
            `SELECT user_id, name, department, position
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

            console.error('India Visa API failed:', error.code || 'INTERNAL');

            return res.status(500).json({
                success: false,
                message: 'Visa application operation failed.'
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
        'SELECT * FROM india_visa_applications WHERE id = ?',
        [id]
    );

    if (!request) throw problem(404, 'Application not found.');

    const [steps] = await connection.execute(
        `SELECT * FROM india_visa_steps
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
         FROM india_visa_documents WHERE request_id = ?`,
        [id]
    );

    return {
        request,
        steps,
        documents: documents.map(document => ({
            ...document,
            document_url:
                `/api/india-visa/${id}/documents/${document.document_type}`
        })),
        canApprove,
        currentStep: current?.step_order || null
    };
}

router.post([
    '/api/submit-visa-application',
    '/api/submit-visa_applications-application'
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
    '/api/india-visa/:id/decision',
    requireLogin,
    decisionHandler
);

router.put([
    '/api/approval-queue/india-visa/:id',
    '/api/approval-queue/india%20visa%20application/:id',
    '/api/approval-queue/visa/:id'
], requireLogin, decisionHandler);

router.get('/api/india-visa/requests', requireLogin,
    endpoint(async (req, res) => {
        const data = await transaction(req, (connection, actor) =>
            workflow.myRequests(connection, actor.user_id)
        );

        res.json({ success: true, data });
    })
);

router.get('/api/india-visa/:id', requireLogin,
    endpoint(async (req, res) => {
        const id = requestId(req.params.id);

        const result = await transaction(req, (connection, actor) =>
            details(connection, actor, id)
        );

        res.json({ success: true, ...result });
    })
);

router.get('/api/request-details', (req, res, next) => {
    if (!/visa/i.test(String(req.query.type || ''))) return next();

    requireLogin(req, res, () => endpoint(async (req, res) => {
        const id = requestId(req.query.id);

        const result = await transaction(req, (connection, actor) =>
            details(connection, actor, id)
        );

        res.json({
            success: true,
            data: {
                ...result.request,
                employee_name: result.request.full_name,
                approval_steps: result.steps,
                documents: result.documents,
                can_approve: result.canApprove,
                current_step: result.currentStep
            }
        });
    })(req, res));
});

router.get('/api/india-visa/:id/documents/:type', requireLogin,
    endpoint(async (req, res) => {
        const id = requestId(req.params.id);
        const type = req.params.type;

        if (!['photo', 'passport_page', 'invitation_letter'].includes(type)) {
            throw problem(400, 'Invalid document type.');
        }

        const document = await transaction(req, async (connection, actor) => {
            await details(connection, actor, id);

            const [[record]] = await connection.execute(
                `SELECT original_name, mime_type, content
                 FROM india_visa_documents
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

module.exports = router;