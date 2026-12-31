'use strict';

const multer = require('multer');
const fs = require('node:fs/promises');
const os = require('node:os');

const dailyRate = 150;
const hotelRate = 300;

function invalid(message) {
    throw Object.assign(new Error(message), { status: 400 });
}

function text(value, max = 255, required = false) {
    if (value == null) value = '';
    if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
        invalid('Please check the required text fields and their lengths.');
    }
    return value.trim() || null;
}

function date(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value < '1000-01-01' ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
        invalid('Please check the dates.');
    }
    return value;
}

function array(value) {
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { invalid('Invalid form rows.'); }
    }
    if (!Array.isArray(value) || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
        invalid('Invalid form rows.');
    }
    return value;
}

// Work in integer cents, including the RM 3,000 approval boundary.
function cents(value, maximum = 9999999999) {
    if (!['string', 'number'].includes(typeof value)) invalid('Invalid amount.');
    const match = /^(?:RM\s*)?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/i.exec(String(value).trim());
    if (!match) invalid('Invalid amount.');
    const result = Number(match[1].replaceAll(',', '')) * 100 + Number((match[2] || '').padEnd(2, '0'));
    if (!Number.isSafeInteger(result) || result > maximum) invalid('Amount exceeds the supported range.');
    return result;
}

function checkTotal(submitted, expected, maximum) {
    if (expected > maximum || (submitted != null && submitted !== '' && cents(submitted, maximum) !== expected)) {
        invalid('The submitted amount does not match the form. Please check the total.');
    }
}

function project(body) {
    return [text(body.proj_name), text(body.model_no), text(body.person_in_charge)];
}

function travel(body, user) {
    const departure = date(body.expected_departure || body.expected_departure_date);
    const arrival = body.expected_arrival || body.expected_arrival_date;
    const end = date(body.return_date || body.estimated_return_date);
    if (departure > end || (arrival && (date(arrival) < departure || arrival > end))) {
        invalid('Please check the departure, arrival and return dates.');
    }
    const members = array(body.assigned_employees || body.employees_json || []);
    const limit = /^(hr|human resources)$/i.test(user.department.trim()) ? 1 : 10;
    if (members.length > limit) invalid('Too many travellers for this form.');
    const seen = new Set();
    for (const member of members) {
        const id = text(member.employee_id || member.id, 50, true).toLowerCase();
        if (seen.has(id)) invalid('Each traveller may be added only once.');
        seen.add(id);
    }
    const days = (Date.parse(end) - Date.parse(departure)) / 86400000 + 1;
    const total = days * Math.max(members.length, 1) * dailyRate;
    checkTotal(body.total_amount, total * 100, 9999999999);
    const accommodation = text(body.accommodation || body.required_accommodation || 'Yes', 10);
    if (!/^(yes|no)$/i.test(accommodation)) invalid('Invalid accommodation choice.');
    const needsHotel = /^yes$/i.test(accommodation);
    const nights = needsHotel && body.hotel_nights ? String(body.hotel_nights).trim() : '0';
    const hotel = needsHotel ? cents(body.hotel_price || 0) : 0;
    if (!/^\d+$/.test(nights) || !Number.isSafeInteger(Number(nights)) || hotel > Number(nights) * hotelRate * 100) {
        invalid('Check the number of nights and the RM 300 per night hotel budget.');
    }
    const details = project(body);
    for (const prefix of ['dep_', 'ret_']) {
        details.push(text(body[prefix + 'departure_dest']), text(body[prefix + 'arrival_dest']));
        for (const field of ['date', 'arr_date']) {
            const value = body[prefix + field];
            details.push(value ? date(value) : null);
        }
    }
    return {
        total, members: members.length ? JSON.stringify(members) : null, accommodation, hotel: hotel / 100,
        depPrice: cents(body.dep_price || 0) / 100, retPrice: cents(body.ret_price || 0) / 100,
        async afterInsert(connection, result) {
            if (!details.some(Boolean)) return;
            await connection.query(`INSERT INTO travel_form_details
                (travel_id, proj_name, model_no, person_in_charge,
                 dep_departure_dest, dep_arrival_dest, dep_date, dep_arr_date,
                 ret_departure_dest, ret_arrival_dest, ret_date, ret_arr_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [result.insertId, ...details]);
        }
    };
}

function disbursement(body) {
    let total = 0;
    const items = array(body.items).map(item => {
        const amount = cents(item.amount);
        if (!amount) invalid('Expense amounts must be positive.');
        total += amount;
        return [date(item.invoice_date), text(item.invoice_no, 100, true), text(item.supplier_name, 150, true),
            text(item.description, 65535, true), amount / 100, text(item.remark) || ''];
    });
    if (!items.length) invalid('Please include an expense or recurring expense.');
    checkTotal(body.total_amount, total, 999999999999999);
    const details = project(body);
    return {
        total: total / 100,
        async save(connection, id, files) {
            await connection.query(`INSERT INTO disbursement_items
                (disbursement_id, invoice_date, invoice_no, supplier_name, description, amount, remark)
                VALUES ?`, [items.map(row => [id, ...row])]);
            if (details.some(Boolean)) {
                await connection.query(`INSERT INTO disbursement_project_details
                    (disbursement_id, proj_name, model_no, person_in_charge) VALUES (?, ?, ?, ?)`, [id, ...details]);
            }
            for (const file of files) {
                const content = await fs.readFile(file.path);
                const magic = signatures.get(file.mimetype);
                if (!content.subarray(0, magic.length).equals(magic)) invalid('Invalid attachment contents.');
                await connection.execute(`INSERT INTO disbursement_documents
                    (disbursement_id, file_name, mime_type, content) VALUES (?, ?, ?, ?)`,
                    [id, file.originalname, file.mimetype, content]);
            }
        }
    };
}

const signatures = new Map([
    ['application/pdf', Buffer.from('%PDF-')],
    ['image/png', Buffer.from('89504e470d0a1a0a', 'hex')],
    ['image/jpeg', Buffer.from('ffd8ff', 'hex')]
]);

// Employee posts "attachments" and HR posts "attachment". Neither is a public file.
const documents = multer({
    dest: os.tmpdir(),
    limits: { fileSize: 5 * 1024 * 1024, files: 50 },
    fileFilter(_req, file, done) {
        const extension = { 'application/pdf': /\.pdf$/i, 'image/png': /\.png$/i, 'image/jpeg': /\.jpe?g$/i };
        if (!signatures.has(file.mimetype) || !extension[file.mimetype].test(file.originalname) ||
            file.originalname.length > 255 || /[\x00-\x1f\x7f]/.test(file.originalname)) {
            return done(new Error('Invalid attachment.'));
        }
        done(null, true);
    }
}).fields([{ name: 'attachment' }, { name: 'attachments' }]);

function upload(req, res, next) {
    documents(req, res, error => {
        if (error) return res.status(400).json({ success: false, message: 'Use PDF, JPG or PNG files up to 5 MB each.' });
        req.expenseFiles = Object.values(req.files || {}).flat();
        next();
    });
}

async function cleanup(files) {
    for (const file of files) {
        try { await fs.unlink(file.path); }
        catch (error) { if (error.code !== 'ENOENT') console.warn('Temporary expense document cleanup:', error.code); }
    }
}

module.exports = { dailyRate, travel, disbursement, upload, cleanup };
