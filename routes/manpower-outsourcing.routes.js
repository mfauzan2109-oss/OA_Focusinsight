'use strict';

const router = require('express').Router();
const mysql = require('mysql2/promise');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');
const { norm, problem } = require('../utils/contract-renewal-workflow');
const { act, deliver, canApprove, myRequests } = require('../utils/manpower-outsourcing-workflow');
const { submit, parseSubmission, clearUploads } = require('../utils/manpower-outsourcing-submission');

function requestId(value) {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw problem(400, 'Invalid request ID.');
    }
    return Number(value);
}

function endpoint(handler) {
    return async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            if (!req.session.user.user_id) throw problem(401, 'Authentication required.');
            await handler(req, res);
        } catch (error) {
            if (!error.status) console.error('Manpower outsourcing request failed:', error.code);
            res.status(error.status || 500).json({
                success: false, message: error.status ? error.message : 'Unable to process manpower outsourcing request.'
            });
        }
    };
}

async function transaction(userId, work) {
    const { host, port, user, password, database, socketPath, ssl, timezone } = db.config;
    const connection = await mysql.createConnection({
        host, port, user, password, database, socketPath, ssl, timezone, dateStrings: ['DATE']
    });
    try {
        await connection.beginTransaction();
        const [[actor]] = await connection.execute(
            'SELECT user_id, name, department, position FROM users WHERE user_id = ? FOR UPDATE', [userId]);
        if (!actor) throw problem(401, 'Account not found.');
        const result = await work(connection, actor);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback().catch(() => {});
        throw error;
    } finally {
        await connection.end().catch(() => {});
    }
}

router.post('/api/submit-manpower-outsourcing', requireLogin, endpoint(async (req, res) => {
    let result;
    try {
        const payload = await parseSubmission(req, res);
        result = await transaction(req.session.user.user_id,
            (connection, actor) => submit(connection, actor, payload, req.files));
    } finally {
        await clearUploads(req.files);
    }
    await deliver(result.messages);
    res.json({ success: true, requestId: result.requestId, message: result.message });
}));

const decide = endpoint(async (req, res) => {
    const id = requestId(req.params.id);
    const { decision = req.body?.status, remarks = null } = req.body || {};
    if (!['Approved', 'Rejected'].includes(decision) ||
        (remarks !== null && (typeof remarks !== 'string' || remarks.length > 5000))) {
        throw problem(400, 'Invalid decision.');
    }
    const { status, messages } = await transaction(req.session.user.user_id,
        (connection, actor) => act(connection, id, actor, decision, remarks?.trim() || null));
    await deliver(messages);
    res.json({ success: true, status });
});
router.post('/api/manpower-outsourcing/:id/decision', requireLogin, decide);
router.put(['/api/approval-queue/manpower-outsourcing/:id', '/api/approval-queue/manpower%20outsourcing/:id'],
    requireLogin, decide);

router.get('/api/manpower-outsourcing/requests', requireLogin, endpoint(async (req, res) => {
    const requests = await myRequests(db.promise(), req.session.user.user_id);
    res.json({ success: true, requests });
}));

async function readRequest(req, rawId = req.params.id) {
    const id = requestId(rawId);
    const connection = db.promise();
    const [[actor]] = await connection.execute(
        'SELECT user_id, department, position FROM users WHERE user_id = ?', [req.session.user.user_id]);
    if (!actor) throw problem(401, 'Account not found.');
    const [[request]] = await connection.execute('SELECT * FROM manpower_outsourcing_requests WHERE id = ?', [id]);
    if (!request) throw problem(404, 'Request not found.');
    const [steps] = await connection.execute(
        'SELECT * FROM manpower_outsourcing_steps WHERE request_id = ? ORDER BY step_order', [id]);
    const current = request.status === 'Pending' && steps.some(step => canApprove(actor, step, request.requester_id));
    if (!current && norm(actor.user_id) !== norm(request.requester_id) &&
        !steps.some(step => norm(step.acted_by) === norm(actor.user_id))) {
        throw problem(403, 'Access denied.');
    }
    return { request, steps, canApprove: current };
}

async function withPositions(req, id) {
    const details = await readRequest(req, id);
    const [positions] = await db.promise().execute(`
        SELECT p.*, IF(d.position_id IS NULL, NULL,
            CONCAT('/api/manpower-outsourcing/', p.request_id, '/documents/', p.id)) AS document_url
        FROM manpower_outsourcing_positions p LEFT JOIN manpower_outsourcing_documents d ON d.position_id = p.id
        WHERE p.request_id = ? ORDER BY p.id`, [details.request.id]);
    return { ...details, positions };
}

router.get('/api/manpower-outsourcing/:id', requireLogin, endpoint(async (req, res) => {
    res.json({ success: true, ...await withPositions(req, req.params.id) });
}));

// The shared queue, history and both request pages use this response shape.
router.get('/api/request-details', (req, res, next) => {
    if (!/manpower|outsourc/i.test(String(req.query.type).trim())) return next('route');
    next();
}, requireLogin, endpoint(async (req, res) => {
    const { request, steps, canApprove, positions } = await withPositions(req, req.query.id);
    res.json({ success: true, data: {
        ...request, employee_id: request.requester_id, employee_name: request.requested_by,
        department: request.requester_department, position: request.requester_position,
        positions, approval_steps: steps, can_approve: canApprove,
        current_step: steps.find(step => step.status === 'Pending') || null
    } });
}));

router.get('/api/manpower-outsourcing/:id/documents/:positionId', requireLogin, endpoint(async (req, res) => {
    const { request } = await readRequest(req);
    const [[document]] = await db.promise().execute(`
        SELECT p.supporting_document, d.mime_type, d.content
        FROM manpower_outsourcing_documents d JOIN manpower_outsourcing_positions p ON p.id = d.position_id
        WHERE p.request_id = ? AND p.id = ?`, [request.id, requestId(req.params.positionId)]);
    if (!document) throw problem(404, 'Document not found.');
    res.set('X-Content-Type-Options', 'nosniff');
    res.attachment(document.supporting_document).type(document.mime_type).send(document.content);
}));

module.exports = router;
