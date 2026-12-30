function getPayrollPeriod(month) {
    if (
        typeof month !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
    ) {
        const error = new Error('Invalid payroll month. Use YYYY-MM.');
        error.status = 400;
        throw error;
    }

    const [year, monthNumber] = month.split('-').map(Number);

    if (year < 1900 || year > 9999) {
        const error = new Error('Invalid payroll year.');
        error.status = 400;
        throw error;
    }

    const lastDay = new Date(
        Date.UTC(year, monthNumber, 0)
    ).getUTCDate();

    const cutoffDay = Math.min(30, lastDay);

    return {
        month,
        month_start: `${month}-01`,
        preparation_start: `${month}-24`,
        preparation_end: `${month}-25`,
        cutoff_date: `${month}-${String(cutoffDay).padStart(2, '0')}`
    };
}

async function getPayrollReport(connection, month) {
    const period = getPayrollPeriod(month);

    const params = [
        period.month_start,
        period.cutoff_date
    ];

    const [overtime] = await connection.query(`
        SELECT
            id,
            employee_id,
            employee_name,
            department,
            company_name,
            ot_date,
            period AS ot_hours,
            ot_allowance,
            night_allowance,
            meal_allowance,
            total_claim,
            status,
            created_at
        FROM overtime
        WHERE ot_date BETWEEN ? AND ?
        ORDER BY employee_id, ot_date, id
    `, params);

    const [travel] = await connection.query(`
        SELECT
            id,
            employee_id,
            employee_name,
            department,
            company_name,
            allowance_type,
            claim_month,
            total_amount,
            status,
            created_at
        FROM travel
        WHERE DATE(created_at) BETWEEN ? AND ?
        ORDER BY employee_id, created_at, id
    `, params);

    const [disbursements] = await connection.query(`
        SELECT
            id,
            employee_id,
            employee_name,
            department,
            company_name,
            total_amount,
            status,
            created_at
        FROM disbursements
        WHERE DATE(created_at) BETWEEN ? AND ?
        ORDER BY employee_id, created_at, id
    `, params);

    return {
        period,
        overtime,
        travel,
        disbursements
    };
}

module.exports = {
    getPayrollPeriod,
    getPayrollReport
};