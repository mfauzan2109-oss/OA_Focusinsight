'use strict';

function profileError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_PROFILE_INVALID';
    return error;
}

async function getVerifiedPayrollProfile(connection, employeeId) {
    const [rows] = await connection.query(`
        SELECT u.user_id,
               u.nationality,
               u.employment_type,
               DATE_FORMAT(u.date_of_birth, '%Y-%m-%d') AS date_of_birth,
               p.is_permanent_resident,
               p.epf_category,
               p.socso_category,
               p.eis_eligible,
               p.skbbk_eligible,
               p.tax_residency,
               p.verified_at,
               p.verified_by
        FROM users u
        LEFT JOIN employee_payroll_profiles p
          ON u.user_id = p.user_id
        WHERE u.user_id = ?
        LIMIT 2
    `, [employeeId]);

    if (rows.length !== 1) {
        throw profileError('Employee not found or ambiguous.');
    }

    const profile = rows[0];

    if (!profile.verified_at || !profile.verified_by) {
        throw profileError('Payroll profile has not been verified.');
    }

    if (!profile.date_of_birth) {
        throw profileError('Employee date of birth is required.');
    }

    if (!['Malaysian', 'Non-Malaysian'].includes(profile.nationality)) {
        throw profileError('Employee nationality is required.');
    }

    if (![0, 1].includes(profile.is_permanent_resident)) {
        throw profileError('Permanent resident status is required.');
    }

    if (![
        'EPF_PART_A',
        'EPF_PART_C',
        'EPF_PART_E',
        'EPF_PART_F'
    ].includes(profile.epf_category)) {
        throw profileError('Invalid EPF category.');
    }

    if (![
        'SOCSO_FIRST',
        'SOCSO_SECOND'
    ].includes(profile.socso_category)) {
        throw profileError('Invalid SOCSO category.');
    }

    if (![0, 1].includes(profile.eis_eligible)) {
        throw profileError('EIS eligibility is required.');
    }

    if (!['Resident', 'Non-Resident'].includes(profile.tax_residency)) {
        throw profileError('Tax residency is required.');
    }

    return profile;
}

module.exports = { getVerifiedPayrollProfile };