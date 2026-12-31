'use strict';

function configurationError(message) {
    const error = new Error(message);
    error.status = 503;
    error.code = 'PAYROLL_RATE_CONFIGURATION_ERROR';
    return error;
}

async function validateContributionSchedules(connection) {
    const [overlaps] = await connection.query(`
        SELECT
            a.id AS bracket_a,
            b.id AS bracket_b,
            a.contribution_type,
            a.employee_category
        FROM payroll_contribution_rates a
        JOIN payroll_contribution_rates b
          ON a.id < b.id
          AND a.contribution_type = b.contribution_type
          AND a.employee_category = b.employee_category
          AND (b.wage_to IS NULL OR a.wage_from <= b.wage_to)
          AND (a.wage_to IS NULL OR b.wage_from <= a.wage_to)
          AND (b.effective_to IS NULL OR a.effective_from <= b.effective_to)
          AND (a.effective_to IS NULL OR b.effective_from <= a.effective_to)
        LIMIT 1
    `);

    if (overlaps.length > 0) {
        throw configurationError(
            'Overlapping statutory contribution brackets detected.'
        );
    }

    return true;
}

async function findContributionRate(
    connection,
    contributionType,
    employeeCategory,
    wage,
    effectiveDate
) {
    const [rows] = await connection.query(`
        SELECT *
        FROM payroll_contribution_rates
        WHERE contribution_type = ?
          AND employee_category = ?
          AND wage_from <= ?
          AND (wage_to IS NULL OR wage_to >= ?)
          AND effective_from <= ?
          AND (effective_to IS NULL OR effective_to >= ?)
        LIMIT 2
    `, [
        contributionType,
        employeeCategory,
        wage,
        wage,
        effectiveDate,
        effectiveDate
    ]);

    if (rows.length === 0) {
        throw configurationError(
            'No matching statutory contribution bracket found.'
        );
    }

    if (rows.length > 1) {
        throw configurationError(
            'Multiple statutory contribution brackets matched.'
        );
    }

    return rows[0];
}

module.exports = {
    validateContributionSchedules,
    findContributionRate
};