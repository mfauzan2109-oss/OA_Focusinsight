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

    // Payroll is grouped by calculation month. The existing claim cutoff remains separate.
    const [payments] = await connection.query(`
        SELECT p.id, p.employee_id, p.payment_type, p.classification,
               p.status, p.payment_status, p.actual_payment_date, p.gross_amount,
               p.epf_amount, p.socso_amount, p.eis_amount, p.skbbk_amount, p.tax_amount, p.net_pay,
               s.epf_employer, s.socso_employer, s.eis_employer, s.skbbk_employer,
               CASE WHEN s.id IS NULL THEN 'Missing snapshot'
                    WHEN m.employee_id = p.employee_id
                     AND DATE_FORMAT(m.payroll_month,'%Y-%m') = p.payment_period
                     AND s.calculation_version <= m.calculation_version
                     AND (SELECT COUNT(*) FROM payroll_calculation_snapshots ss
                          WHERE ss.payroll_payment_id = p.id) = 1
                     AND (p.payment_status <> 'Paid' OR (p.status = 'Approved' AND
                          DATE_FORMAT(p.actual_payment_date, '%Y-%m') = p.payment_period))
                     AND s.gross_amount = p.gross_amount AND s.net_pay = p.net_pay
                     AND s.epf_employee = p.epf_amount AND s.socso_employee = p.socso_amount
                     AND s.eis_employee = p.eis_amount AND s.pcb_amount = p.tax_amount
                     AND s.gross_amount = s.net_pay + s.epf_employee + s.socso_employee +
                         s.eis_employee + COALESCE(s.skbbk_employee, 0) + s.pcb_amount
                      AND (
                          (
                              JSON_UNQUOTE(JSON_EXTRACT(
                                  s.calculation_details, '$.schema_version'
                              )) IN ('1', '2')
                              AND p.skbbk_amount IS NULL
                              AND s.skbbk_employee IS NULL
                              AND s.skbbk_employer IS NULL
                              AND s.skbbk_eligible_wages IS NULL
                          )
                          OR
                          (
                              JSON_UNQUOTE(JSON_EXTRACT(
                                  s.calculation_details, '$.schema_version'
                              )) = '3'
                              AND p.skbbk_amount = s.skbbk_employee
                              AND s.skbbk_employer = 0
                              AND s.skbbk_eligible_wages IS NOT NULL
                          )
                      ) THEN 'Matched'
                    ELSE 'Review' END AS reconciliation
        FROM payroll_payment_requests p
        LEFT JOIN payroll_calculation_snapshots s ON s.payroll_payment_id = p.id
          AND s.calculation_version = (SELECT MAX(ss.calculation_version)
            FROM payroll_calculation_snapshots ss WHERE ss.payroll_payment_id = p.id)
        LEFT JOIN payroll_monthly_records m ON m.id = s.monthly_record_id
        WHERE p.payment_period = ?
        ORDER BY p.employee_id, p.id
    `, [month]);
    const counts = { Pending: 0, Rejected: 0, Approved: 0, Unpaid: 0, Paid: 0, Review: 0 };
    let paidNet = 0;
    for (const row of payments) {
        if (['Pending', 'Rejected', 'Approved'].includes(row.status)) counts[row.status]++;
        if (row.reconciliation !== 'Matched') counts.Review++;
        if (row.status === 'Approved') {
            if (row.payment_status === 'Unpaid') counts.Unpaid++;
            if (row.payment_status === 'Paid') {
                counts.Paid++;
                if (row.reconciliation === 'Matched') paidNet += Math.round(Number(row.net_pay) * 100);
            }
        }
    }

    return {
        payments,
        payment_counts: counts,
        matched_paid_net: (paidNet / 100).toFixed(2),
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