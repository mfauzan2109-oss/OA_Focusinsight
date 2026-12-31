'use strict';

const express = require('express');
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const multer = require('multer');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');
const { saveWithApprovalSteps } = require('../utils/p1-workflow');
const { problem, requestId, validate, details } = require('../utils/travel-loan');

const router = express.Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: 5 * 1024 * 1024, fields: 30, fieldSize: 2048 }
}).single('attachment');
const uploadDir = path.join(__dirname, '..', 'private_uploads', 'travel-loan');

async function saveAttachment(file) {
    if (!file) return null;
    const allowed = {
        'application/pdf': ['.pdf', Buffer.from('%PDF-')],
        'image/png': ['.png', Buffer.from('89504e470d0a1a0a', 'hex')],
        'image/jpeg': ['.jpg', Buffer.from('ffd8ff', 'hex')]
    };
    const [extension, signature] = allowed[file.mimetype] || [];
    if (!signature || !file.buffer.subarray(0, signature.length).equals(signature)) {
        throw problem(400, 'Upload a valid PDF, JPG or PNG file up to 5 MB.');
    }
    await fs.mkdir(uploadDir, { recursive: true });
    const filename = randomUUID() + extension;
    await fs.writeFile(path.join(uploadDir, filename), file.buffer, { flag: 'wx' });
    return 'private_uploads/travel-loan/' + filename;
}

function endpoint(handler) {
    return async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            await handler(req, res);
        } catch (error) {
            const status = error.status || 500;
            if (status >= 500) console.error('Travel Loan failed:', error.code);
            res.status(status).json({
                success: false,
                message: status >= 500 ? 'Unable to process Travel Loan.' : error.message
            });
        }
    };
}

function receiveDocument(req, res, next) {
    upload(req, res, error => {
        if (!error) return next();
        const tooLarge = error.code === 'LIMIT_FILE_SIZE';
        return res.status(tooLarge ? 413 : 400).json({
            success: false, message: tooLarge ? 'The maximum file size is 5 MB.' : 'Invalid loan attachment.'
        });
    });
}

router.post('/api/submit-loan', requireLogin, receiveDocument, endpoint(async (req, res) => {
    const form = validate(req.body || {});
    const [[user]] = await db.promise().query(`
        SELECT user_id, name, department, company_name FROM users WHERE user_id = ?
    `, [req.session.user.user_id]);
    if (!user) throw problem(401, 'Employee account not found.');

    const roles = ['Project Manager', 'Head of Department', 'VGM'];
    if (form.amount > 3000) roles.push('CEO', 'Chairman');
    const document = await saveAttachment(req.file);
    let result;
    try {
        result = await saveWithApprovalSteps({
            type: 'loan', department: user.department, roles,
            requesterId: user.user_id, assignedPmId: req.body.assigned_pm_id,
            insertQuery: `
                INSERT INTO loans
                    (assigned_pm_id, employee_id, employee_name, department, company_name,
                     loan_type, amount_requested, disbursement_method,
                     account_holder, account_number, bank_details, supporting_document)
                VALUES (?, ?, ?, ?, ?, 'Travel', ?, 'Bank Transfer', ?, ?, ?, ?)
            `,
            values: pmId => [pmId, user.user_id, user.name, user.department, user.company_name,
                form.amount, form.holder, form.account, form.bank, document],
            afterInsert: async (connection, { insertId }) => {
                if (form.project || form.model || form.pic) {
                    await connection.query(`
                        INSERT INTO loan_project_details
                            (loan_id, proj_name, model_no, person_in_charge)
                        VALUES (?, ?, ?, ?)
                    `, [insertId, form.project, form.model, form.pic]);
                }
            }
        });
    } catch (error) {
        if (document) {
            await fs.unlink(path.join(uploadDir, path.basename(document))).catch(err =>
                console.error('Travel Loan file cleanup failed:', err.code));
        }
        throw error;
    }
    res.json({ success: true, id: result.insertId, message: 'Travel Loan submitted.' });
}));

function forLoan(req, res, next) {
    const type = req.method === 'POST' ? req.body?.type : req.query.type;
    if (!/^(?:travel[ _-])?loans?(?:[ _-]application)?$/i.test(String(type).trim())) {
        return next('route');
    }
    next();
}

router.get('/api/request-details', forLoan, requireLogin, endpoint(async (req, res) => {
    const id = requestId(req.query.id);
    const data = await details(db.promise(), req.session.user.user_id, id);
    data.current_step = data.step_order || null;
    data.request_date = data.created_at;
    data.requested_by_name = data.employee_name;
    data.supporting_document = data.supporting_document ? '/api/loans/' + id + '/attachment' : null;
    res.json({ success: true, data });
}));

router.get('/api/loans/:id/attachment', requireLogin, endpoint(async (req, res) => {
    const id = requestId(req.params.id);
    const record = await details(db.promise(), req.session.user.user_id, id);
    if (record.summary_only) throw problem(403, 'Access denied.');

    // Earlier submissions stored files in uploads. Never serve a user-supplied path.
    const raw = String(record.supporting_document || '').replace(/\\/g, '/');
    const match = /^\/?(uploads|private_uploads\/travel-loan)\/([^./\\:][^/\\:]*\.(?:pdf|jpe?g|png))$/i.exec(raw);
    if (!match) throw problem(404, 'Attachment not found.');
    const folder = match[1].toLowerCase() === 'uploads'
        ? path.join(__dirname, '..', 'uploads') : uploadDir;
    res.set('X-Content-Type-Options', 'nosniff');
    res.download(path.join(folder, match[2]), error => {
        if (error && !res.headersSent) res.sendStatus(404);
    });
}));

router.post('/api/send-reminder', forLoan, requireLogin, endpoint(async (req, res) => {
    const id = requestId(req.body.id);
    const [result] = await db.promise().query(`
        UPDATE loans SET last_reminder_sent = NOW()
        WHERE id = ? AND loan_type = 'Travel' AND employee_id = ? AND status = 'Pending'
          AND COALESCE(last_reminder_sent, created_at) <= NOW() - INTERVAL 24 HOUR
    `, [id, req.session.user.user_id]);
    if (!result.affectedRows) {
        throw problem(400, 'Reminders are available once every 24 hours for your pending requests.');
    }
    res.json({ success: true, message: 'Reminder sent to the assigned approver.' });
}));

module.exports = router;
