'use strict';

const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { problem, isHR } = require('./contract-renewal-workflow');
const workflow = require('./manpower-outsourcing-workflow');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 10,
        fields: 20,
        fieldSize: 1024 * 1024,
        parts: 30
    }
}).any();

async function parseSubmission(req, res) {
    if (req.is('multipart/form-data')) {
        await new Promise((resolve, reject) => {
            upload(req, res, error => {
                if (error) {
                    reject(problem(400, 'Invalid attachment or upload limit exceeded.'));
                } else {
                    resolve();
                }
            });
        });
    } else if (!req.is('application/json')) {
        throw problem(415, 'Unsupported submission format.');
    }

    let payload = req.body;

    if (typeof payload?.payload === 'string') {
        try {
            payload = JSON.parse(payload.payload);
        } catch {
            throw problem(400, 'Invalid submission payload.');
        }
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw problem(400, 'Invalid submission payload.');
    }

    return payload;
}

async function clearUploads(files) {
    for (const file of files || []) {
        if (Buffer.isBuffer(file.buffer)) {
            file.buffer.fill(0);
        }
    }
}

function text(value, label, max = 255, required = true) {
    if (value == null || value === '') {
        if (!required) return null;
        throw problem(400, `${label} is required.`);
    }

    if (typeof value !== 'string') {
        throw problem(400, `Invalid ${label}.`);
    }

    const result = value.trim();

    if ((!result && required) || result.length > max) {
        throw problem(400, `Invalid ${label}.`);
    }

    return result || null;
}

function date(value, label) {
    if (typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw problem(400, `Invalid ${label}.`);
    }

    const parsed = new Date(value + 'T00:00:00Z');

    if (!Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value ||
        Number(value.slice(0, 4)) < 1000) {
        throw problem(400, `Invalid ${label}.`);
    }

    return value;
}

function money(value, label, max, required = true) {
    if (value == null || value === '') {
        if (!required) return null;
        throw problem(400, `${label} is required.`);
    }

    if (!['string', 'number'].includes(typeof value) ||
        !/^\d+(\.\d{1,2})?$/.test(String(value))) {
        throw problem(400, `Invalid ${label}.`);
    }

    const amount = Number(value);

    if (!Number.isFinite(amount) || amount < 0 || amount > max) {
        throw problem(400, `Invalid ${label}.`);
    }

    return amount.toFixed(2);
}

function validatePosition(p) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
        throw problem(400, 'Invalid position.');
    }

    const start = date(p.start_date, 'start date');
    const end = date(p.end_date, 'end date');

    if (end < start) {
        throw problem(400, 'End date cannot precede start date.');
    }

    const workers = Number(p.num_workers);

    if (!['string', 'number'].includes(typeof p.num_workers) ||
        !/^[1-9]\d*$/.test(String(p.num_workers)) ||
        !Number.isSafeInteger(workers) ||
        workers < 1 || workers > 2147483647) {
        throw problem(400, 'Invalid number of workers.');
    }

    const monthly = money(
        p.est_monthly_manpower_cost,
        'monthly manpower cost',
        9999999999.99
    );

    const perWorker = money(
        p.est_monthly_cost_per_worker,
        'monthly cost per worker',
        99999999.99,
        false
    );

    if (perWorker !== null &&
        Math.round(Number(perWorker) * 100) * workers !==
        Math.round(Number(monthly) * 100)) {
        throw problem(400, 'Monthly manpower cost does not match worker cost.');
    }

    return {
        outsourcing_agency: text(p.outsourcing_agency, 'outsourcing agency'),
        job_title: text(p.job_title, 'job title'),
        start_date: start,
        end_date: end,
        period: text(p.period, 'period', 100),
        num_workers: workers,
        working_hours: text(p.working_hours, 'working hours', 150),
        work_location: text(p.work_location, 'work location'),
        reason_for_outsourcing: text(p.reason_for_outsourcing, 'reason', 10000),
        job_description: text(p.job_description, 'job description', 10000),
        key_responsibilities: text(p.key_responsibilities, 'responsibilities', 10000),
        min_qualification: text(p.min_qualification, 'qualification'),
        required_skills: text(p.required_skills, 'skills', 10000),
        required_experience: text(p.required_experience, 'experience', 10000),
        est_monthly_cost_per_worker: perWorker,
        est_monthly_manpower_cost: monthly,
        budget_cost_center: text(p.budget_cost_center, 'cost center', 255, false),
        estimated_cost: money(p.estimated_cost, 'estimated cost', 9999999999.99, false),
        request_priority: text(p.request_priority, 'priority', 50)
    };
}

function validateDocument(file) {
    const b = file.buffer;

    if (!Buffer.isBuffer(b) || !b.length) {
        throw problem(400, 'Empty supporting document.');
    }

    let mime;

    if (b.subarray(0, 5).toString() === '%PDF-') {
        mime = 'application/pdf';
    } else if (
        b.subarray(0, 8).equals(
            Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
        )
    ) {
        mime = 'image/png';
    } else if (
        b[0] === 255 && b[1] === 216 && b[2] === 255
    ) {
        mime = 'image/jpeg';
    }

    if (!mime || file.mimetype !== mime) {
        throw problem(400, 'Only valid PDF, PNG and JPEG documents are accepted.');
    }

    const filename = path.basename(
        String(file.originalname).replace(/\\/g, '/')
    ).replace(/[\x00-\x1f\x7f]/g, '');

    if (!filename || filename.length > 255) {
        throw problem(400, 'Invalid document filename.');
    }

    return { filename, mime, content: b };
}

async function submit(connection, actor, payload, files = []) {
    if (!isHR(actor)) {
        throw problem(403, 'Only HR can submit Manpower Outsourcing.');
    }

    let positions = payload.positions;

    if (typeof positions === 'string') {
        try {
            positions = JSON.parse(positions);
        } catch {
            throw problem(400, 'Invalid positions array.');
        }
    }

    if (!Array.isArray(positions) ||
        positions.length < 1 || positions.length > 10) {
        throw problem(400, 'Between 1 and 10 positions are required.');
    }

    const validated = positions.map(validatePosition);
    const documents = new Map();

    for (const file of files || []) {
        const match = /^document_(\d+)$/.exec(file.fieldname);

        if (!match) {
            throw problem(400, 'Invalid attachment field.');
        }

        const index = Number(match[1]);

        if (index >= validated.length || documents.has(index)) {
            throw problem(400, 'Invalid or duplicate position attachment.');
        }

        documents.set(index, validateDocument(file));
    }

    for (let i = 0; i < positions.length; i++) {
        if (positions[i].supporting_document && !documents.has(i)) {
            throw problem(400, 'Supporting document content is missing.');
        }
    }

    const key = payload.submission_key;

    if (typeof key !== 'string' || !/^[a-f0-9]{32}$/i.test(key)) {
        throw problem(400, 'Invalid submission key.');
    }

    const [[duplicate]] = await connection.execute(
        `SELECT request_id
         FROM manpower_outsourcing_submissions
         WHERE requester_id = ? AND submission_key = ?`,
        [actor.user_id, key.toLowerCase()]
    );

    if (duplicate) {
        throw problem(409, 'Request already submitted.');
    }

    const [request] = await connection.execute(`
        INSERT INTO manpower_outsourcing_requests
        (requested_by, requester_id, requester_department,
         requester_position, request_date, status, created_at)
        VALUES (?, ?, ?, ?, CURDATE(), 'Pending', NOW())
    `, [
        actor.name,
        actor.user_id,
        actor.department,
        actor.position
    ]);

    const id = request.insertId;

    try {
        await connection.execute(`
            INSERT INTO manpower_outsourcing_submissions
            (requester_id, submission_key, request_id)
            VALUES (?, ?, ?)
        `, [actor.user_id, key.toLowerCase(), id]);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            throw problem(409, 'Request already submitted.');
        }
        throw error;
    }

    for (let i = 0; i < validated.length; i++) {
        const p = validated[i];
        const document = documents.get(i);

        const fields = Object.keys(p);

        const [position] = await connection.execute(
            `INSERT INTO manpower_outsourcing_positions
             (request_id, ${fields.join(', ')}, supporting_document)
             VALUES (${Array(fields.length + 2).fill('?').join(', ')})`,
            [id, ...Object.values(p), document?.filename || null]
        );

        if (document) {
            await connection.execute(`
                INSERT INTO manpower_outsourcing_documents
                (position_id, mime_type, content)
                VALUES (?, ?, ?)
            `, [
                position.insertId,
                document.mime,
                document.content
            ]);
        }
    }

    const messages = await workflow.initialize(
        connection, id, actor
    );

    return {
        requestId: id,
        messages,
        message: 'Manpower outsourcing request submitted successfully!'
    };
}

module.exports = {
    submit,
    parseSubmission,
    clearUploads,
    validatePosition
};
