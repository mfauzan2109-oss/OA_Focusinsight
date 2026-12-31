'use strict';

const express = require('express');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

async function requirePayrollHR(req, res, next) {
    res.set('Cache-Control', 'no-store');

    try {
        const [users] = await db.promise().query(`
            SELECT user_id, department, position
            FROM users
            WHERE user_id = ?
        `, [req.session.user.user_id]);

        const actor = users[0];

        if (!actor) {
            return res.status(401).json({
                success: false,
                message: 'Account not found.'
            });
        }

        if (
            String(actor.department || '')
                .trim().toLowerCase() !== 'hr'
        ) {
            return res.status(403).json({
                success: false,
                message: 'HR access required.'
            });
        }

        req.payrollActor = actor;
        return next();

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Unable to verify HR access.'
        });
    }
}

router.get(
    '/api/hr/payroll-profile/:employeeId/:year',
    requireLogin,
    requirePayrollHR,
    async (req, res) => {
        const employeeId = String(
            req.params.employeeId || ''
        ).trim();

        const year = Number(req.params.year);

        if (
            !employeeId ||
            employeeId.length > 20 ||
            !/^\d{4}$/.test(req.params.year) ||
            !Number.isInteger(year) ||
            year < 2000 ||
            year > 2100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid employee or assessment year.'
            });
        }

        try {
            const [employees] = await db.promise().query(`
                SELECT
                    user_id,
                    name,
                    department,
                    position,
                    nationality,
                    date_of_birth,
                    employment_type,
                    basic_salary
                FROM users
                WHERE user_id = ?
            `, [employeeId]);

            if (employees.length !== 1) {
                return res.status(404).json({
                    success: false,
                    message: 'Employee not found.'
                });
            }

            const employee = employees[0];

            const [profiles] = await db.promise().query(`
                SELECT
                    user_id,
                    is_permanent_resident,
                    epf_category,
                    socso_category,
                    eis_eligible,
                    skbbk_eligible,
                    tax_residency,
                    verified_at,
                    verified_by,
                    updated_at
                FROM employee_payroll_profiles
                WHERE user_id = ?
            `, [employee.user_id]);

            const [taxProfiles] = await db.promise().query(`
                SELECT
                    user_id,
                    assessment_year,
                    tax_scheme,
                    employee_category,
                    spouse_relief_eligible,
                    employee_disabled,
                    spouse_disabled,
                    qualifying_child_units,
                    verified_at,
                    verified_by,
                    updated_at
                FROM employee_tax_profiles
                WHERE user_id = ?
                  AND assessment_year = ?
            `, [employee.user_id, year]);

            const [tp1] = await db.promise().query(`
                SELECT
                    id,
                    (SELECT v.voided_at FROM payroll_record_voids v
                     WHERE v.record_kind = 'TP1' AND v.record_id = r.id) AS voided_at,
                    deduction_month,
                    category_code,
                    claimed_amount,
                    approved_amount,
                    form_reference,
                    status,
                    verified_by,
                    verified_at
                FROM payroll_tp1_claims r
                WHERE employee_id = ?
                  AND assessment_year = ?
                ORDER BY deduction_month, id
            `, [employee.user_id, year]);

            const [tp3] = await db.promise().query(`
                SELECT
                    id,
                    (SELECT v.voided_at FROM payroll_record_voids v
                     WHERE v.record_kind = 'TP3' AND v.record_id = r.id) AS voided_at,
                    previous_employer_name,
                    employment_start_date,
                    employment_end_date,
                    taxable_remuneration,
                    exempt_remuneration,
                    employee_epf,
                    pcb_paid,
                    zakat_paid,
                    departure_levy,
                    optional_reliefs,
                    form_reference,
                    status,
                    verified_by,
                    verified_at
                FROM payroll_tp3_records r
                WHERE employee_id = ?
                  AND assessment_year = ?
                ORDER BY employment_start_date, id
            `, [employee.user_id, year]);

            const [zakat] = await db.promise().query(`
                SELECT
                    id,
                    (SELECT v.voided_at FROM payroll_record_voids v
                     WHERE v.record_kind = 'Zakat' AND v.record_id = r.id) AS voided_at,
                    deduction_month,
                    amount,
                    receipt_reference,
                    verified_by,
                    verified_at
                FROM payroll_zakat_records r
                WHERE employee_id = ?
                  AND assessment_year = ?
                ORDER BY deduction_month, id
            `, [employee.user_id, year]);

            const payrollProfile = profiles[0] || null;
            const taxProfile = taxProfiles[0] || null;

            return res.json({
                success: true,
                data: {
                    employee,
                    assessment_year: year,
                    payroll_profile: payrollProfile,
                    tax_profile: taxProfile,
                    tp1,
                    tp3,
                    zakat,
                    verification: {
                        payroll_verified: Boolean(
                            payrollProfile &&
                            payrollProfile.verified_at &&
                            payrollProfile.verified_by
                        ),
                        tax_verified: Boolean(
                            taxProfile &&
                            taxProfile.verified_at &&
                            taxProfile.verified_by
                        )
                    }
                }
            });

        } catch (error) {
            console.warn(
                'Payroll profile retrieval failed:',
                error.code || 'UNKNOWN'
            );

            return res.status(500).json({
                success: false,
                message: 'Unable to retrieve payroll profile.'
            });
        }
    }
);

const {
    validateEmployeeEligibility
} = require('../utils/payroll-employee-eligibility');

function profileError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function requireFlag(value, label) {
    if (value !== 0 && value !== 1) {
        throw profileError(422, `Invalid ${label}.`);
    }

    return value;
}

router.put(
    ['/api/hr/payroll-profile/:employeeId/:year',
        '/api/hr/payroll-profile/:employeeId/:year/records'],
    requireLogin,
    requirePayrollHR,
    async (req, res) => {
        let connection;

        try {
            if (
                process.env.PAYROLL_PROFILE_EDIT_ENABLED !== 'true' ||
                process.env.DB_NAME !== 'oa_payroll_test'
            ) {
                throw profileError(
                    503,
                    'Payroll profile editing is not enabled.'
                );
            }

            const employeeId = String(
                req.params.employeeId || ''
            ).trim();

            const year = Number(req.params.year);
            const body = req.body || {};

            if (
                !/^TESTEMP\d{2}$/.test(employeeId) ||
                req.params.year !== '2027'
            ) {
                throw profileError(
                    422,
                    'Only synthetic 2027 profiles are supported.'
                );
            }

            connection = await db.createDedicatedConnection();

            const [[database]] = await connection.query(
                'SELECT DATABASE() AS name'
            );

            if (database.name !== 'oa_payroll_test') {
                throw profileError(
                    503,
                    'Incorrect profile editing database.'
                );
            }

            await connection.beginTransaction();

            const [actors] = await connection.query(`
                SELECT user_id, department
                FROM users
                WHERE user_id = ?
                FOR UPDATE
            `, [req.payrollActor.user_id]);

            const actor = actors[0];

            if (
                !actor ||
                String(actor.department || '')
                    .trim().toLowerCase() !== 'hr'
            ) {
                throw profileError(403, 'HR access required.');
            }

            const [employees] = await connection.query(`
                SELECT
                    user_id,
                    nationality,
                    DATE_FORMAT(
                        date_of_birth, '%Y-%m-%d'
                    ) AS date_of_birth
                FROM users
                WHERE user_id = ?
                FOR UPDATE
            `, [employeeId]);

            const employee = employees[0];

            if (!employee) {
                throw profileError(404, 'Employee not found.');
            }

            if (/\/records\/?$/i.test(req.path)) {
                await require('../utils/payroll-supporting-records').saveSupportingRecord(
                    connection, employee.user_id, actor.user_id, body
                );
                await connection.commit();
                return res.json({ success: true, message: body.action === 'void' ? 'Record voided.' : 'Supporting record verified.' });
            }

            const payroll = {
                is_permanent_resident: requireFlag(
                    body.is_permanent_resident,
                    'permanent resident status'
                ),
                epf_category: body.epf_category,
                socso_category: body.socso_category,
                eis_eligible: requireFlag(
                    body.eis_eligible,
                    'EIS eligibility'
                ),
                tax_residency: body.tax_residency
            };

            const tax = {
                tax_scheme: body.tax_scheme,
                employee_category: body.employee_category,
                spouse_relief_eligible: requireFlag(
                    body.spouse_relief_eligible,
                    'spouse relief'
                ),
                employee_disabled: requireFlag(
                    body.employee_disabled,
                    'employee disability'
                ),
                spouse_disabled: requireFlag(
                    body.spouse_disabled,
                    'spouse disability'
                ),
                qualifying_child_units:
                    body.qualifying_child_units
            };

            if (
                !['EPF_PART_A', 'EPF_PART_C',
                  'EPF_PART_E', 'EPF_PART_F']
                    .includes(payroll.epf_category) ||
                !['SOCSO_FIRST', 'SOCSO_SECOND']
                    .includes(payroll.socso_category) ||
                !['Resident', 'Non-Resident']
                    .includes(payroll.tax_residency)
            ) {
                throw profileError(
                    422,
                    'Invalid statutory profile.'
                );
            }

            if (
                tax.tax_scheme !== 'Standard' ||
                ![1, 2, 3].includes(tax.employee_category) ||
                typeof tax.qualifying_child_units !== 'string' ||
                !/^\d{1,4}(\.\d{1,2})?$/
                    .test(tax.qualifying_child_units)
            ) {
                throw profileError(
                    422,
                    'Invalid or unsupported tax profile.'
                );
            }

            const children = Number(
                tax.qualifying_child_units
            );

            if (
                (
                    tax.employee_category === 1 &&
                    (
                        tax.spouse_relief_eligible !== 0 ||
                        tax.spouse_disabled !== 0 ||
                        children !== 0
                    )
                ) ||
                (
                    tax.employee_category === 2 &&
                    tax.spouse_relief_eligible !== 1
                ) ||
                (
                    tax.employee_category === 3 &&
                    tax.spouse_relief_eligible !== 0
                ) ||
                (
                    tax.spouse_disabled === 1 &&
                    tax.spouse_relief_eligible !== 1
                )
            ) {
                throw profileError(
                    422,
                    'Tax category conflicts with relief information.'
                );
            }

            if (
                payroll.tax_residency === 'Non-Resident' &&
                (
                    tax.employee_category !== 1 ||
                    tax.employee_disabled !== 0 ||
                    tax.spouse_disabled !== 0 ||
                    tax.spouse_relief_eligible !== 0 ||
                    children !== 0
                )
            ) {
                throw profileError(
                    422,
                    'Non-resident reliefs are unsupported.'
                );
            }

            const [existingProfiles] =
                await connection.query(`
                    SELECT *
                    FROM employee_payroll_profiles
                    WHERE user_id = ?
                    FOR UPDATE
                `, [employee.user_id]);

            const [history] = await connection.query(`
                SELECT payment_period, status, payment_status
                FROM payroll_payment_requests
                WHERE employee_id = ? AND payment_period BETWEEN '2027-01' AND '2027-12'
                  AND status <> 'Rejected'
                ORDER BY payment_period DESC FOR UPDATE
            `, [employee.user_id]);
            if (history.some(row => row.status !== 'Approved' || row.payment_status !== 'Paid')) {
                throw profileError(409, 'Complete pending payroll before amending the profile.');
            }
            const nextMonth = history.length ? Number(history[0].payment_period.slice(5)) + 1 : 1;
            const effective = '2027-' + String(nextMonth).padStart(2, '0');
            if (nextMonth > 12 || (history.length && body.effective_period !== effective)) {
                throw profileError(409, 'Confirm the first unprocessed month for this amendment (' +
                    (nextMonth > 12 ? '2027 closed' : effective) + ').');
            }
            if (existingProfiles.length && existingProfiles[0].tax_residency !== payroll.tax_residency) {
                const [records] = await connection.query(`
                    SELECT id FROM payroll_tp1_claims WHERE employee_id = ? AND assessment_year = 2027
                    UNION ALL SELECT id FROM payroll_tp3_records WHERE employee_id = ? AND assessment_year = 2027
                    UNION ALL SELECT id FROM payroll_zakat_records WHERE employee_id = ? AND assessment_year = 2027
                `, [employeeId, employeeId, employeeId]);
                if (history.length || records.length) {
                    throw profileError(409, 'Mid-year tax residency changes require review.');
                }
            }

            validateEmployeeEligibility({
                ...employee,
                ...payroll,
                verified_at: new Date(),
                verified_by: actor.user_id
            }, effective);

            const payrollRecord = {
                user_id: employee.user_id,
                ...payroll,
                verified_by: actor.user_id,
                verified_at: new Date()
            };

            if (existingProfiles.length) {
                await connection.query(`
                    UPDATE employee_payroll_profiles
                    SET ?
                    WHERE user_id = ?
                `, [payrollRecord, employee.user_id]);
            } else {
                await connection.query(`
                    INSERT INTO employee_payroll_profiles
                    SET ?
                `, [payrollRecord]);
            }

            const [existingTax] = await connection.query(`
                SELECT *
                FROM employee_tax_profiles
                WHERE user_id = ?
                  AND assessment_year = ?
                FOR UPDATE
            `, [employee.user_id, year]);

            const taxRecord = {
                user_id: employee.user_id,
                assessment_year: year,
                ...tax,
                verified_by: actor.user_id,
                verified_at: new Date()
            };

            if (existingTax.length) {
                await connection.query(`
                    UPDATE employee_tax_profiles
                    SET ?
                    WHERE user_id = ?
                      AND assessment_year = ?
                `, [taxRecord, employee.user_id, year]);
            } else {
                await connection.query(`
                    INSERT INTO employee_tax_profiles
                    SET ?
                `, [taxRecord]);
            }

            await connection.query('INSERT INTO payroll_profile_revisions SET ?', {
                employee_id: employeeId, effective_period: effective, verified_by: actor.user_id,
                prior_profile: JSON.stringify({ payroll: existingProfiles[0], tax: existingTax[0] }),
                verified_profile: JSON.stringify({ payroll: payrollRecord, tax: taxRecord })
            });
            await connection.commit();

            return res.json({
                success: true,
                effective_period: effective,
                message: 'Payroll and tax profiles saved.',
                employee_id: employee.user_id,
                assessment_year: year
            });

        } catch (error) {
            if (connection) {
                await connection.rollback().catch(() => {});
            }

            const status = Number.isInteger(error.status)
                && error.status >= 400
                && error.status <= 599
                ? error.status : 500;

            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({ success: false, message: 'Duplicate supporting record.' });
            }
            console.warn(
                'Payroll profile save failed:',
                error.code || status
            );

            return res.status(status).json({
                success: false,
                message: status < 500 || status === 503
                    ? error.message
                    : 'Unable to save payroll profile.'
            });

        } finally {
            if (connection) {
                await connection.end().catch(() => {});
            }
        }
    }
);

const {
    getAvailableOvertimeSources
} = require('../utils/payroll-overtime-sources');

router.get(
    '/api/hr/payroll-overtime-sources/:employeeId/:month',
    requireLogin,
    requirePayrollHR,
    async (req, res) => {
        res.set('Cache-Control', 'no-store');

        try {
            const employeeId = String(
                req.params.employeeId || ''
            ).trim();

            const month = req.params.month;

            if (
                !employeeId ||
                employeeId.length > 20
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid employee ID.'
                });
            }

            const [employees] = await db.promise().query(`
                SELECT user_id, name
                FROM users
                WHERE user_id = ?
            `, [employeeId]);

            if (employees.length !== 1) {
                return res.status(404).json({
                    success: false,
                    message: 'Employee not found.'
                });
            }

            const sources = await getAvailableOvertimeSources(
                db.promise(),
                employees[0].user_id,
                month
            );

            return res.json({
                success: true,
                data: {
                    ...sources,
                    employee_name: employees[0].name
                }
            });

        } catch (error) {
            const status =
                Number.isInteger(error.status) &&
                error.status >= 400 &&
                error.status <= 499
                    ? error.status
                    : 500;

            if (status === 500) {
                console.warn(
                    'Overtime source retrieval failed:',
                    error.code || 'UNKNOWN'
                );
            }

            return res.status(status).json({
                success: false,
                message: status === 500
                    ? 'Unable to retrieve overtime sources.'
                    : error.message
            });
        }
    }
);

module.exports = router;