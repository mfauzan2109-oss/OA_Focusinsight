const ExcelJS = require('exceljs');

function formatMalaysiaDateTime(value) {
    if (!value) return '';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kuala_Lumpur',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);

    const get = type => parts.find(p => p.type === type).value;

    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

async function buildPayrollWorkbook(report) {
    const workbook = new ExcelJS.Workbook();

    workbook.creator = 'FocusInsight OA System';

    function addSheet(name, columns, records) {
        const sheet = workbook.addWorksheet(name);

        sheet.columns = columns.map(([header, key, width]) => ({
            header,
            key,
            width
        }));

        sheet.getRow(1).font = {
            bold: true,
            color: { argb: 'FFFFFFFF' }
        };

        sheet.getRow(1).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF1D4ED8' }
        };

        sheet.views = [{ state: 'frozen', ySplit: 1 }];

        for (const record of records) {
            sheet.addRow(record);
        }

        return sheet;
    }

    addSheet('Summary', [
        ['Description', 'label', 32],
        ['Value', 'value', 45]
    ], [
        { label: 'Payroll Month', value: report.period.month },
        { label: 'Period Start', value: report.period.month_start },
        { label: 'Preparation Start', value: report.period.preparation_start },
        { label: 'Preparation End', value: report.period.preparation_end },
        { label: 'Cutoff Date', value: report.period.cutoff_date },
        { label: 'Overtime Records', value: report.overtime.length },
        { label: 'Travel Records', value: report.travel.length },
        { label: 'Disbursement Records', value: report.disbursements.length },
        ...Object.entries(report.payment_counts).map(([label, value]) => ({
            label: label === 'Review' ? 'Check snapshot' : label, value
        })),
        { label: 'Matched paid net (RM)', value: Number(report.matched_paid_net) },
        { label: 'Report Type', value: 'Preliminary - not payable totals' }
    ]);

    const amounts = [
        ['Gross', 'gross_amount'], ['EPF employee', 'epf_amount'],
        ['SOCSO employee', 'socso_amount'], ['EIS employee', 'eis_amount'], ['SKBBK employee', 'skbbk_amount'],
        ['PCB', 'tax_amount'], ['Net', 'net_pay'], ['EPF employer', 'epf_employer'],
        ['SOCSO employer', 'socso_employer'], ['EIS employer', 'eis_employer'], ['SKBBK employer', 'skbbk_employer']
    ];
    const payments = addSheet('Payments', [
        ['Request ID', 'id', 14], ['Employee ID', 'employee_id', 18],
        ['Payment type', 'payment_type', 20], ['Classification', 'classification', 26],
        ['Approval', 'status', 16], ['Payment', 'payment_status', 16],
        ['Payment date', 'actual_payment_date', 18], ['Deductions', 'reconciliation', 24],
        ...amounts.map(([label, key]) => [label + ' (RM)', key, 24])
    ], report.payments.map(row => ({
        ...row,
        payment_status: row.status === 'Approved' ? row.payment_status : 'N/A',
        ...Object.fromEntries(amounts.map(([, key]) => [key,
            row[key] == null ? null : Number(row[key])]))
    })));
    for (const [, key] of amounts) payments.getColumn(key).numFmt = '#,##0.00';
    payments.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: payments.columnCount } };

    const common = [
        ['Request ID', 'id', 14],
        ['Employee ID', 'employee_id', 18],
        ['Employee Name', 'employee_name', 28],
        ['Department', 'department', 22],
        ['Company', 'company_name', 18]
    ];

    const overtime = addSheet('Overtime', [
        ...common,
        ['OT Date', 'ot_date', 16],
        ['OT Hours', 'ot_hours', 14],
        ['OT Allowance (RM)', 'ot_allowance', 22],
        ['Night Allowance Flag', 'night_allowance', 24],
        ['Meal Allowance Flag', 'meal_allowance', 24],
        ['Total Claim (RM)', 'total_claim', 20],
        ['Status', 'status', 16]
    ], report.overtime.map(row => ({
        ...row,
        ot_allowance: Number(row.ot_allowance || 0),
        total_claim: Number(row.total_claim || 0)
    })));

    overtime.getColumn('ot_allowance').numFmt = '#,##0.00';
    overtime.getColumn('total_claim').numFmt = '#,##0.00';

    const travel = addSheet('Travel', [
        ...common,
        ['Allowance Type', 'allowance_type', 24],
        ['Claim Month', 'claim_month', 16],
        ['Total Amount (RM)', 'total_amount', 22],
        ['Status', 'status', 16],
        ['Submitted At (MYT)', 'created_at', 26]
    ], report.travel.map(row => ({
        ...row,
        created_at: formatMalaysiaDateTime(row.created_at),
        total_amount: Number(row.total_amount || 0)
    })));

    travel.getColumn('total_amount').numFmt = '#,##0.00';

    const disbursement = addSheet('Disbursement', [
        ...common,
        ['Total Amount (RM)', 'total_amount', 22],
        ['Status', 'status', 16],
        ['Submitted At (MYT)', 'created_at', 26]
    ], report.disbursements.map(row => ({
        ...row,
        created_at: formatMalaysiaDateTime(row.created_at),
        total_amount: Number(row.total_amount || 0)
    })));

    disbursement.getColumn('total_amount').numFmt = '#,##0.00';

    return workbook;
}

module.exports = { buildPayrollWorkbook };