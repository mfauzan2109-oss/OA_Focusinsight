'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const multer = require('multer');
const { norm, problem } = require('./contract-renewal-workflow');
const { initialize } = require('./recruitment-workflow');

const maxPositions = 50;
const upload = multer({
    dest: os.tmpdir(),
    limits: { files: maxPositions, fileSize: 5 * 1024 * 1024, fields: 1, fieldSize: 6 * 1024 * 1024 },
    fileFilter(req, file, callback) {
        const type = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
        const extension = file.originalname.split('.').pop().toLowerCase();
        if (!/^document_(0|[1-9]\d?)$/.test(file.fieldname) ||
            !/\.(pdf|png|jpe?g)$/i.test(file.originalname) ||
            file.mimetype !== type[extension] || /[\x00-\x1f\x7f]/.test(file.originalname)) {
            return callback(problem(400, 'Only PDF, JPG or PNG documents are allowed.'));
        }
        callback(null, true);
    }
}).any();

async function parseSubmission(req, res) {
    if (!req.is('multipart/form-data')) return req.body || {};
    await new Promise((resolve, reject) =>
        upload(req, res, error => error ? reject(problem(400, 'Invalid supporting document or upload limit exceeded.')) : resolve()));
    try {
        return JSON.parse(req.body.payload);
    } catch {
        throw problem(400, 'Invalid recruitment form data.');
    }
}

async function clearUploads(files) {
    await Promise.all((files || []).filter(file => file.path).map(file =>
        fs.unlink(file.path).catch(error => {
            if (error.code !== 'ENOENT') console.warn('Recruitment upload cleanup failed:', error.code);
        })));
}

async function readDocument(file) {
    const content = await fs.readFile(file.path);
    const signatures = {
        'application/pdf': Buffer.from('%PDF-'),
        'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
        'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    };
    const signature = signatures[file.mimetype];
    if (!signature || !content.subarray(0, signature.length).equals(signature)) {
        throw problem(400, 'Document contents do not match the selected file type.');
    }
    return content;
}

const limits = {
    position_title: 255, recruitment_type: 50, employee_being_replaced: 255,
    employment_type: 100, work_location: 255, reason_for_recruitment: 10000,
    job_description: 10000, key_responsibilities: 10000, qualification: 255,
    skills: 10000, experience: 10000, salary_range: 100, budget_cost_center: 255,
    hiring_priority: 50, recruitment_source: 100,
    // Optional fields retained for requests from earlier versions.
    position_type: 255, reporting_to: 255, salary_min: 255, salary_max: 255,
    budget: 255, benefits: 10000, justification: 10000
};
const required = [
    'position_title', 'recruitment_type', 'employment_type', 'work_location',
    'reason_for_recruitment', 'job_description', 'key_responsibilities', 'qualification',
    'skills', 'experience', 'salary_range', 'budget_cost_center', 'hiring_priority', 'recruitment_source'
];
const choices = {
    recruitment_type: ['New Position', 'Replacement'],
    employment_type: ['Full Time', 'Part Time', 'Contract', 'Internship'],
    hiring_priority: ['Urgent', 'High', 'Medium', 'Low'],
    recruitment_source: ['Employee Recommendation', 'Job Portal', 'Referral', 'Campus Hiring']
};

function positionRow(position, file, department) {
    if (!position || typeof position !== 'object' || Array.isArray(position)) throw problem(400, 'Invalid position.');
    const vacancies = Number(position.vacancies);
    if (!['number', 'string'].includes(typeof position.vacancies) || !/^\d+$/.test(position.vacancies) ||
        !Number.isSafeInteger(vacancies) || vacancies < 1 || vacancies > 10000) throw problem(400, 'Invalid vacancies.');
    const start = position.required_start_date;
    const date = typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) && new Date(start + 'T00:00:00Z');
    if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== start || start < '1000-01-01') {
        throw problem(400, 'Invalid required start date.');
    }
    const row = { department, vacancies, required_start_date: start, supporting_document: file?.originalname || null };
    if (!file && position.supporting_document) throw problem(400, 'Please attach the selected supporting document.');
    for (const [key, max] of Object.entries(limits)) {
        const value = key === 'position_title' ? position.position_title || position.job_title : position[key];
        if (value != null && (typeof value !== 'string' || value.trim().length > max)) {
            throw problem(400, `Invalid ${key.replaceAll('_', ' ')}.`);
        }
        row[key] = value?.trim() || null;
    }
    for (const key of required) {
        if (!row[key] || (choices[key] && !choices[key].includes(row[key]))) {
            throw problem(400, `Please provide a valid ${key.replaceAll('_', ' ')} for each position.`);
        }
    }
    if (row.recruitment_type === 'Replacement' && !row.employee_being_replaced) {
        throw problem(400, 'Specify the employee being replaced.');
    }
    return row;
}

async function submit(connection, actor, payload, files = []) {
    if (!/^MGR/i.test(actor.user_id) && !/manager/i.test(actor.position)) {
        throw problem(403, 'Only managers can submit recruitment requests.');
    }
    const { positions, requester_id } = payload || {};
    if (requester_id && norm(requester_id) !== norm(actor.user_id)) throw problem(403, 'Requester identity mismatch.');
    if (!Array.isArray(positions) || !positions.length || positions.length > maxPositions) {
        throw problem(400, 'Submit between 1 and 50 positions.');
    }
    const documents = new Map();
    for (const file of files) {
        const index = Number(file.fieldname.slice('document_'.length));
        if (index >= positions.length || documents.has(index)) throw problem(400, 'Invalid document position.');
        documents.set(index, file);
    }
    const rows = positions.map((position, i) => positionRow(position, documents.get(i), actor.department));

    // The requester row is locked by the transaction. Ignore position ordering for duplicate detection.
    const columns = Object.keys(rows[0]);
    const signature = values => JSON.stringify(values.map(row => JSON.stringify(columns.map(k => row[k]))).sort());
    const [active] = await connection.execute(
        "SELECT id FROM recruitment_requests WHERE requester_id = ? AND status = 'Pending'", [actor.user_id]);
    for (const request of active) {
        const [existing] = await connection.execute('SELECT * FROM recruitment_positions WHERE request_id = ?', [request.id]);
        if (signature(existing) === signature(rows)) throw problem(409, 'An identical recruitment request is already pending.');
    }
    const [parent] = await connection.execute(`
        INSERT INTO recruitment_requests
            (requested_by, requester_id, requester_department, requester_position, request_date, status)
        VALUES (?, ?, ?, ?, CURDATE(), 'Pending')`, [actor.name, actor.user_id, actor.department, actor.position]);
    for (const [index, row] of rows.entries()) {
        const [position] = await connection.query('INSERT INTO recruitment_positions SET ?', { request_id: parent.insertId, ...row });
        const file = documents.get(index);
        if (file) {
            const content = await readDocument(file);
            await connection.execute('INSERT INTO recruitment_documents (position_id, mime_type, content) VALUES (?, ?, ?)',
                [position.insertId, file.mimetype, content]);
        }
    }
    const messages = await initialize(connection, parent.insertId, actor);
    return { messages, requestId: parent.insertId, message: 'Recruitment requisition submitted successfully!' };
}

module.exports = { parseSubmission, clearUploads, submit };
