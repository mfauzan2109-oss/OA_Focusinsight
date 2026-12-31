'use strict';

const multer = require('multer');
const path = require('node:path');
const { problem } = require('./contract-renewal-workflow');
const workflow = require('./india-visa-workflow');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 3,
        fields: 60,
        fieldSize: 65536,
        parts: 63
    }
}).fields([
    { name: 'photo', maxCount: 1 },
    { name: 'passport_page', maxCount: 1 },
    { name: 'invitation_letter', maxCount: 1 }
]);

function clearUploads(files) {
    for (const file of Object.values(files || {}).flat()) {
        if (Buffer.isBuffer(file.buffer)) file.buffer.fill(0);
    }
}

function parseSubmission(req, res, next) {
    if (!req.is('multipart/form-data')) {
        return res.status(400).json({
            success: false,
            message: 'Multipart form data required.'
        });
    }

    upload(req, res, error => {
        if (error) {
            clearUploads(req.files);
            return res.status(400).json({
                success: false,
                message: 'Invalid attachment or upload limit exceeded.'
            });
        }
        next();
    });
}

function text(value, label, max, required = true) {
    if (value == null || value === '') {
        if (required) throw problem(400, label + ' is required.');
        return null;
    }

    if (typeof value !== 'string') {
        throw problem(400, 'Invalid ' + label);
    }

    const result = value.trim();

    if (!result && required) {
        throw problem(400, label + ' is required.');
    }

    if (result.length > max || result.includes('\0')) {
        throw problem(400, 'Invalid ' + label);
    }

    return result || null;
}

function choice(value, label, allowed) {
    const result = text(value, label, 50);
    if (!allowed.includes(result)) {
        throw problem(400, 'Invalid ' + label);
    }
    return result;
}

function date(value, label) {
    const result = text(value, label, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) {
        throw problem(400, 'Invalid ' + label);
    }

    const parsed = new Date(result + 'T00:00:00Z');

    if (!Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== result ||
        Number(result.slice(0, 4)) < 1000) {
        throw problem(400, 'Invalid ' + label);
    }

    return result;
}

function validateFields(body) {
    const data = {};

    const required = {
        ic_passport_no: 50,
        phone_no: 50,
        company_email: 150,
        religion: 100,
        edu_qualification: 150,
        course_qualification: 150,
        port_of_arrival: 150,
        present_address: 5000,
        father_full_name: 255,
        father_nationality: 100,
        father_place_of_birth: 150,
        father_country_of_birth: 100,
        mother_full_name: 255,
        mother_nationality: 100,
        mother_place_of_birth: 150,
        mother_country_of_birth: 100
    };

    const optional = {
        permanent_address: 5000,
        father_prev_nationality: 100,
        mother_prev_nationality: 100
    };

    for (const [key, max] of Object.entries(required)) {
        data[key] = text(body[key], key, max);
    }

    for (const [key, max] of Object.entries(optional)) {
        data[key] = text(body[key], key, max, false);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.company_email)) {
        throw problem(400, 'Invalid company email.');
    }

    data.marital_status = choice(
        body.marital_status,
        'Marital status',
        ['Single', 'Married', 'Divorce']
    );

    const spouseFields = {
        spouse_name: 255,
        spouse_nationality: 100,
        spouse_prev_nationality: 100,
        spouse_place_of_birth: 150,
        spouse_country_of_birth: 100
    };

    for (const [key, max] of Object.entries(spouseFields)) {
        data[key] = data.marital_status === 'Married'
            ? text(body[key], key, max, key !== 'spouse_prev_nationality')
            : null;
    }

    data.visited_india_before = choice(
        body.visited_india_before,
        'Previous India visit',
        ['Yes', 'No']
    );

    const visitFields = {
        address_of_stay: 5000,
        city_visited: 150,
        visa_no: 50,
        visa_type: 100,
        place_of_issue: 150
    };

    for (const [key, max] of Object.entries(visitFields)) {
        data[key] = data.visited_india_before === 'Yes'
            ? text(body[key], key, max)
            : null;
    }

    data.date_of_issue = data.visited_india_before === 'Yes'
        ? date(body.date_of_issue, 'Visa issue date')
        : null;

    data.permission_refused = choice(
        body.permission_refused,
        'Permission refused',
        ['Yes', 'No']
    );

    const refused = data.permission_refused === 'Yes';

    data.control_no = refused
        ? text(body.control_no, 'Control number', 100)
        : null;

    data.refusal_date = refused
        ? date(body.refusal_date, 'Refusal date')
        : null;

    data.refused_by_authority = refused
        ? text(body.refused_by_authority, 'Refusing authority', 150)
        : null;

    data.refusal_remarks = refused
        ? text(body.refusal_remarks, 'Refusal remarks', 5000, false)
        : null;

    return data;
}

function validateDocument(file, type) {
    if (!file || !Buffer.isBuffer(file.buffer) ||
        !file.buffer.length ||
        file.buffer.length > 5 * 1024 * 1024) {
        throw problem(400, type + ' attachment required.');
    }

    const b = file.buffer;

    const jpeg = b.length >= 4 &&
        b[0] === 255 && b[1] === 216 && b[2] === 255 &&
        b[b.length - 2] === 255 && b[b.length - 1] === 217;

    const png = b.length >= 8 &&
        b.subarray(0, 8).equals(
            Buffer.from('89504e470d0a1a0a', 'hex')
        );

    const pdf = b.subarray(0, 5).toString() === '%PDF-';

    const mime = jpeg ? 'image/jpeg'
        : png ? 'image/png'
        : pdf ? 'application/pdf'
        : null;

    if (!mime || file.mimetype !== mime ||
        (type === 'photo' && mime !== 'image/jpeg')) {
        throw problem(400, 'Invalid ' + type + ' file format.');
    }

    const originalName = path.win32.basename(
        String(file.originalname || 'document')
    ).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 255);

    return {
        originalName: originalName || 'document',
        mime,
        content: b
    };
}

async function submit(connection, actor, body, files) {
    if (!actor || !actor.user_id) {
        throw problem(401, 'Authentication required.');
    }

    const key = text(body.submission_key, 'Submission key', 32);

    if (!/^[a-f0-9]{32}$/i.test(key)) {
        throw problem(400, 'Invalid submission key.');
    }

    const data = validateFields(body);

    const documents = {};

    for (const type of ['photo', 'passport_page', 'invitation_letter']) {
        documents[type] = validateDocument(files?.[type]?.[0], type);
    }

    const [[existing]] = await connection.execute(
        `SELECT request_id FROM india_visa_submissions
         WHERE requester_id = ? AND submission_key = ?`,
        [actor.user_id, key]
    );

    if (existing) {
        throw problem(409, 'Application already submitted.');
    }

    const record = {
        employee_id: actor.user_id,
        full_name: actor.name,
        department: actor.department,
        position: actor.position,
        ...data,
        photo_document: documents.photo.originalName,
        passport_page_document: documents.passport_page.originalName,
        invitation_letter_document: documents.invitation_letter.originalName,
        status: 'Pending'
    };

    const columns = Object.keys(record);

    const [result] = await connection.execute(
        `INSERT INTO india_visa_applications
         (${columns.map(k => '`' + k + '`').join(',')})
         VALUES (${columns.map(() => '?').join(',')})`,
        Object.values(record)
    );

    const id = result.insertId;

    try {
        await connection.execute(
            `INSERT INTO india_visa_submissions
             (requester_id, submission_key, request_id)
             VALUES (?, ?, ?)`,
            [actor.user_id, key, id]
        );
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            throw problem(409, 'Application already submitted.');
        }
        throw error;
    }

    for (const [type, document] of Object.entries(documents)) {
        await connection.execute(
            `INSERT INTO india_visa_documents
             (request_id, document_type, original_name, mime_type, content)
             VALUES (?, ?, ?, ?, ?)`,
            [id, type, document.originalName, document.mime, document.content]
        );
    }

    const messages = await workflow.initialize(connection, id, actor);

    return {
        requestId: id,
        messages,
        message: 'Indian E-Business Visa Application submitted successfully!'
    };
}

module.exports = {
    parseSubmission,
    clearUploads,
    validateFields,
    validateDocument,
    submit
};