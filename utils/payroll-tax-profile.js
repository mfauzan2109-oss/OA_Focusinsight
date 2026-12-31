'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

async function getVerifiedTaxProfile(
    connection,
    employeeId,
    assessmentYear
) {
    function invalid(message) {
        const error = new Error(message);
        error.status = 422;
        error.code = 'PAYROLL_TAX_PROFILE_INVALID';
        throw error;
    }

    getPcbConfiguration(assessmentYear);

    if (
        typeof employeeId !== 'string' ||
        !employeeId.trim() ||
        employeeId.length > 20
    ) {
        invalid('Invalid employee ID.');
    }

    const [rows] = await connection.query(`
        SELECT
            t.user_id,
            t.assessment_year,
            t.tax_scheme,
            t.employee_category,
            t.spouse_relief_eligible,
            t.employee_disabled,
            t.spouse_disabled,
            t.qualifying_child_units,
            t.verified_at,
            t.verified_by,
            p.tax_residency,
            p.verified_at AS payroll_verified_at,
            p.verified_by AS payroll_verified_by
        FROM employee_tax_profiles t
        INNER JOIN employee_payroll_profiles p
            ON p.user_id = t.user_id
        WHERE t.user_id = ?
        AND t.assessment_year = ?
        LIMIT 2
    `, [employeeId, assessmentYear]);

    if (rows.length !== 1) {
        invalid('Employee tax profile is missing.');
    }

    const profile = rows[0];

    for (const field of [
        'verified_at',
        'verified_by',
        'payroll_verified_at',
        'payroll_verified_by'
    ]) {
        if (!profile[field] || !String(profile[field]).trim()) {
            invalid('Employee tax profile is not verified.');
        }
    }

    if (
        !['Resident', 'Non-Resident']
            .includes(profile.tax_residency)
    ) {
        invalid('Invalid tax residency.');
    }

    if (!profile.tax_scheme) {
        invalid('Employee tax scheme is missing.');
    }

    if (profile.tax_scheme !== 'Standard') {
        const error = new Error(
            'Employee tax scheme is not supported.'
        );

        error.status = 503;
        error.code = 'PAYROLL_PCB_SCHEME_UNAVAILABLE';
        throw error;
    }

    if (profile.tax_residency === 'Resident') {
        if (![1, 2, 3].includes(profile.employee_category)) {
            invalid('Invalid employee tax category.');
        }

        for (const field of [
            'spouse_relief_eligible',
            'employee_disabled',
            'spouse_disabled'
        ]) {
            if (![0, 1].includes(profile[field])) {
                invalid(`Invalid or missing ${field}.`);
            }
        }

        if (
            profile.qualifying_child_units === null ||
            profile.qualifying_child_units === undefined ||
            !/^\d{1,4}(\.\d{1,2})?$/.test(
                String(profile.qualifying_child_units)
            )
        ) {
            invalid('Invalid or missing qualifying child units.');
        }

        const childUnits = Number(
            profile.qualifying_child_units
        );

        if (
            !Number.isFinite(childUnits) ||
            childUnits < 0
        ) {
            invalid('Invalid qualifying child units.');
        }

        if (
            profile.employee_category === 1 &&
            (
                profile.spouse_relief_eligible !== 0 ||
                profile.spouse_disabled !== 0 ||
                childUnits !== 0
            )
        ) {
            invalid('Category 1 dependant information is inconsistent.');
        }

        if (
            profile.employee_category === 2 &&
            profile.spouse_relief_eligible !== 1
        ) {
            invalid('Category 2 requires verified spouse relief eligibility.');
        }

        if (
            profile.employee_category === 3 &&
            profile.spouse_relief_eligible !== 0
        ) {
            invalid('Category 3 spouse relief information is inconsistent.');
        }
    }

    return profile;
}

module.exports = { getVerifiedTaxProfile };