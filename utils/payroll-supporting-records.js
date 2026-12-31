'use strict';

const { randomBytes } = require('node:crypto');
const { getVerifiedTaxProfile } = require('./payroll-tax-profile');
const { getVerifiedTp1Reliefs } = require('./payroll-tp1-reliefs');
const { getVerifiedTp3History } = require('./payroll-tp3-history');
const { getVerifiedZakatHistory } = require('./payroll-zakat-history');

function check(condition, message, status = 422) {
    if (!condition) throw Object.assign(new Error(message), { status });
}

function amount(value, allowZero = false) {
    check(typeof value === 'string' && /^\d{1,8}(?:\.\d{1,2})?$/.test(value) &&
        (allowZero || Number(value) > 0), 'Enter a valid RM amount.');
    return value;
}

async function requireUnused(connection, employee, kind, month) {
    const period = '2027-' + String(month).padStart(2, '0');
    const [history] = await connection.query(`
        SELECT id FROM payroll_payment_requests WHERE employee_id = ?
          AND payment_period BETWEEN ? AND '2027-12' AND status <> 'Rejected'
        LIMIT 1 FOR UPDATE
    `, [employee, kind === 'TP3' ? '2027-01' : period]);
    check(!history.length, 'A payroll calculation already covers this period.', 409);
}

// Caller holds the employee lock and owns the transaction, including rollback on
// cumulative validation failure. No client-supplied status, totals or verifier.
async function saveSupportingRecord(connection, employee, actor, body) {
    const year = 2027;
    const { kind, month, reference } = body;
    const fields = {
        TP1: ['amount'],
        Zakat: ['amount'],
        TP3: ['employer', 'start', 'end', 'taxable', 'epf', 'pcb']
    };
    check(typeof kind === 'string' && Object.hasOwn(fields, kind), 'Unknown record type.');
    if (body.action === 'void') {
        const table = { TP1: 'payroll_tp1_claims', TP3: 'payroll_tp3_records',
            Zakat: 'payroll_zakat_records' }[kind];
        check(Number.isSafeInteger(body.id) && body.id > 0 &&
            typeof body.reason === 'string' && body.reason.trim() && body.reason.length <= 500,
        'A valid record and reason are required.');
        const [[record]] = await connection.query(`
            SELECT * FROM ?? WHERE id = ? AND employee_id = ? AND assessment_year = ?
            FOR UPDATE
        `, [table, body.id, employee, year]);
        check(record && (kind === 'Zakat' ? record.rebate_source === 'TP1_D1A_EXTERNAL' :
            record.status === 'Approved' && (kind === 'TP3' ?
                record.verification_remarks === 'TP3_STANDARD' :
                record.verification_remarks === 'C5A_BOOKS_RECEIPT')),
        'Only verified test records created here can be voided.', 409);
        await requireUnused(connection, employee, kind, record.deduction_month);
        await connection.query('INSERT INTO payroll_record_voids SET ?', {
            record_kind: kind, record_id: body.id, employee_id: employee,
            reason: body.reason.trim(), voided_by: actor
        });
        return;
    }
    const allowed = ['kind', 'month', 'reference', 'verified', ...fields[kind]];
    check(Object.keys(body).every(key => allowed.includes(key)) && body.verified === true,
        'Confirm the supported case and remove unsupported fields.');
    check(Number.isInteger(month) && month >= 1 && month <= 12, 'Invalid deduction month.');
    check(typeof reference === 'string' && reference.trim() && reference.length <= 100,
        'Document reference required.');
    const tax = await getVerifiedTaxProfile(connection, employee, year);
    check(tax.tax_scheme === 'Standard' && tax.tax_residency === 'Resident',
        'Supporting records require a verified standard resident profile.');
    await requireUnused(connection, employee, kind, month);
    const common = {
        employee_id: employee, assessment_year: year,
        verified_by: actor, verified_at: new Date()
    };
    const ref = reference.trim();
    if (kind === 'Zakat') {
        await connection.query('INSERT INTO payroll_zakat_records SET ?', {
            ...common, deduction_month: month, amount: amount(body.amount),
            receipt_reference: ref, rebate_source: 'TP1_D1A_EXTERNAL'
        });
        const checked = await getVerifiedZakatHistory(connection, employee, year, 12);
        check(checked.calculation_ready, 'Unverified zakat history.');
        return;
    }
    const form = {
        ...common, submission_key: randomBytes(16).toString('hex'),
        form_reference: ref, status: 'Approved'
    };
    if (kind === 'TP1') {
        const [matching] = await connection.query(`
            SELECT id FROM payroll_tp1_claims r WHERE employee_id = ? AND assessment_year = ?
              AND NOT EXISTS (SELECT 1 FROM payroll_record_voids v
                  WHERE v.record_kind = 'TP1' AND v.record_id = r.id)
              AND form_reference = ? AND status <> 'Rejected' FOR UPDATE
        `, [employee, year, ref]);
        check(!matching.length, 'Duplicate TP1 form.', 409);
        await connection.query('INSERT INTO payroll_tp1_claims SET ?', {
            ...form, deduction_month: month, category_code: 'C5',
            claimed_amount: amount(body.amount), approved_amount: body.amount,
            verification_remarks: 'C5A_BOOKS_RECEIPT'
        });
        const checked = await getVerifiedTp1Reliefs(connection, employee, year, 12);
        check(checked.calculation_ready, 'Unverified TP1 history.');
        return;
    }
    check(typeof body.employer === 'string' && body.employer.trim() && body.employer.length <= 255,
        'Previous employer required.');
    for (const date of [body.start, body.end]) {
        check(typeof date === 'string' && /^2027-\d{2}-\d{2}$/.test(date) &&
            Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date),
        'Enter a valid 2027 employment period.');
    }
    const taxable = amount(body.taxable);
    const epf = amount(body.epf, true);
    const pcb = amount(body.pcb, true);
    check(Math.round(Number(epf) * 100) + Math.round(Number(pcb) * 100) <=
        Math.round(Number(taxable) * 100), 'Prior deductions exceed remuneration.');
    await connection.query('INSERT INTO payroll_tp3_records SET ?', {
        ...form, verification_remarks: 'TP3_STANDARD', previous_employer_name: body.employer.trim(),
        employment_start_date: body.start, employment_end_date: body.end,
        taxable_remuneration: taxable, employee_epf: epf, pcb_paid: pcb, optional_reliefs: '{}'
    });
    const checked = await getVerifiedTp3History(connection, employee, year, month);
    check(checked.calculation_ready, 'Verify prior employment and first payroll month.');
}

module.exports = { saveSupportingRecord };
