'use strict';

const multer = require('multer');
const path = require('node:path');
const { problem } = require('./contract-renewal-workflow');
const workflow = require('./printing-production-workflow');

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
    { name: 'artwork_attachment', maxCount: 1 },
    { name: 'oth_reference_attachment', maxCount: 1 },
    { name: 'quotation_attachment', maxCount: 1 }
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

function positiveInteger(value, label, required = true) {
    const result = text(value, label, 10, required);
    if (result === null) return null;

    if (!/^\d+$/.test(result) ||
        Number(result) < 1 ||
        Number(result) > 2147483647) {
        throw problem(400, 'Invalid ' + label);
    }

    return Number(result);
}

function validateFields(body) {
    const data = {};

    data.request_type = choice(
        body.request_type,
        'Request type',
        ['Business Card', 'Perfect Binding',
         'Banner / Poster', 'Other']
    );

    const required = {
        required_size: 100,
        material_specification: 150,
        content_title: 150,
        delivery_location: 255,
        purpose: 255
    };

    for (const [key, max] of Object.entries(required)) {
        data[key] = text(body[key], key, max);
    }

    data.quantity = positiveInteger(body.quantity, 'Quantity');

    data.required_completion_date = date(
        body.required_completion_date,
        'Required completion date'
    );

    const cost = text(body.estimated_cost, 'Estimated cost', 11);

    if (!/^\d{1,8}(\.\d{1,2})?$/.test(cost)) {
        throw problem(400, 'Invalid estimated cost.');
    }

    data.estimated_cost = Number(cost).toFixed(2);
    data.vendor_supplier = text(
        body.vendor_supplier, 'Vendor', 150, false
    );
    data.remarks = text(body.remarks, 'Remarks', 5000, false);

    const groups = {
        'Business Card': {
            bc_name: 100,
            bc_position: 100,
            bc_department: 100,
            bc_email: 150,
            bc_phone: 50
        },
        'Banner / Poster': {
            bp_width: 50,
            bp_height: 50,
            bp_material: 100,
            bp_installation_required: 3,
            bp_installation_location: 5000
        },
        'Perfect Binding': {
            pb_document_title: 150,
            pb_paper: 100,
            pb_cover: 100,
            pb_binding_specification: 5000
        },
        'Other': {
            please_specify: 150,
            oth_item_name: 150,
            oth_unit: 50,
            oth_required_size: 100,
            oth_material: 150,
            oth_specification: 5000
        }
    };

    for (const [type, fields] of Object.entries(groups)) {
        for (const [key, max] of Object.entries(fields)) {
            data[key] = data.request_type === type
                ? text(body[key], key, max, key === 'please_specify')
                : null;
        }
    }

    const numbers = {
        bc_no_of_cards: 'Business Card',
        pb_no_of_copies: 'Perfect Binding',
        pb_page_count: 'Perfect Binding',
        oth_quantity: 'Other'
    };

    for (const [key, type] of Object.entries(numbers)) {
        data[key] = data.request_type === type
            ? positiveInteger(body[key], key, false)
            : null;
    }

    if (data.bc_email &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.bc_email)) {
        throw problem(400, 'Invalid business card email.');
    }

    if (data.bp_installation_required &&
        !['Yes', 'No'].includes(data.bp_installation_required)) {
        throw problem(400, 'Invalid installation option.');
    }

    if (data.bp_installation_required === 'Yes' &&
        !data.bp_installation_location) {
        throw problem(400, 'Installation location required.');
    }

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
        false) {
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

    documents.artwork = validateDocument(
        files?.artwork_attachment?.[0], 'artwork'
    );

    if (files?.oth_reference_attachment?.[0]) {
        if (data.request_type !== 'Other') {
            throw problem(400, 'Unexpected reference attachment.');
        }

        documents.other_reference = validateDocument(
            files.oth_reference_attachment[0], 'other_reference'
        );
    }

    if (files?.quotation_attachment?.[0]) {
        documents.quotation = validateDocument(
            files.quotation_attachment[0], 'quotation'
        );
    }

    const [[existing]] = await connection.execute(
        `SELECT request_id FROM printing_production_submissions
         WHERE requester_id = ? AND submission_key = ?`,
        [actor.user_id, key]
    );

    if (existing) {
        throw problem(409, 'Application already submitted.');
    }

    const record = {
        employee_id: actor.user_id,
        name: actor.name,
        department: actor.department,
        position: actor.position,
        company_name: actor.company_name,
        request_date: new Date().toLocaleDateString('en-CA', {
            timeZone: 'Asia/Kuala_Lumpur'
        }),
        ...data,
        artwork_attachment_path: documents.artwork.originalName,
        oth_reference_attachment_path:
            documents.other_reference?.originalName || null,
        quotation_attachment_path:
            documents.quotation?.originalName || null,
        status: 'Pending'
    };
    const columns = Object.keys(record);

    const [result] = await connection.execute(
        `INSERT INTO printing_production_requests
         (${columns.map(k => '`' + k + '`').join(',')})
         VALUES (${columns.map(() => '?').join(',')})`,
        Object.values(record)
    );

    const id = result.insertId;

    try {
        await connection.execute(
            `INSERT INTO printing_production_submissions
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
            `INSERT INTO printing_production_documents
             (request_id, document_type, original_name, mime_type, content)
             VALUES (?, ?, ?, ?, ?)`,
            [id, type, document.originalName, document.mime, document.content]
        );
    }

    const messages = await workflow.initialize(connection, id, actor);

    return {
        requestId: id,
        messages,
        message: 'Printing & Production Request submitted successfully.'
    };
}

module.exports = {
    parseSubmission,
    clearUploads,
    validateFields,
    validateDocument,
    submit
};