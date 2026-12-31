'use strict';

const {
    getPcbConfiguration
} = require('./payroll-pcb-rates');

function invalid(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_TP3_INVALID';
    throw error;
}

function toCents(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{1,10}(\.\d{1,2})?$/.test(value)
    ) {
        invalid('Invalid TP3 monetary amount.');
    }

    const [whole, fraction = ''] = value.split('.');

    const cents =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, '0'));

    if (!Number.isSafeInteger(cents)) {
        invalid('TP3 amount exceeds supported range.');
    }

    return cents;
}

function validateDate(value, year) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        invalid('Invalid employment date.');
    }

    const date = new Date(value + 'T00:00:00Z');

    if (
        Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value ||
        date.getUTCFullYear() !== year
    ) {
        invalid('Employment date outside assessment year.');
    }

    return value;
}

function requiredText(value, name) {
    if (
        typeof value !== 'string' ||
        !value.trim()
    ) {
        invalid(`${name} is required.`);
    }

    return value.trim();
}

function aggregateTp3Records(
    employeeId,
    year,
    month,
    records
) {
    getPcbConfiguration(year);

    requiredText(employeeId, 'Employee ID');

    if (employeeId.length > 20) {
        invalid('Invalid employee ID.');
    }

    if (
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
    ) {
        invalid('Invalid payroll month.');
    }

    if (!Array.isArray(records)) {
        invalid('Invalid TP3 records.');
    }

    const fields = [
        'taxable_remuneration',
        'exempt_remuneration',
        'employee_epf',
        'pcb_paid',
        'zakat_paid',
        'departure_levy'
    ];

    const totals = Object.fromEntries(
        fields.map(field => [field + '_cents', 0])
    );

    const ids = new Set();
    const submissionKeys = new Set();
    const formReferences = new Set();
    const periods = [];
    const blockedReasons = new Set();

    const monthStart =
        `${year}-${String(month).padStart(2, '0')}-01`;

    for (const record of records) {
        if (!record || typeof record !== 'object') {
            invalid('Invalid TP3 record.');
        }

        if (
            !Number.isSafeInteger(record.id) ||
            record.id <= 0 ||
            ids.has(record.id)
        ) {
            invalid('Invalid or duplicate TP3 ID.');
        }

        ids.add(record.id);

        if (
            record.employee_id !== employeeId ||
            record.assessment_year !== year
        ) {
            invalid('TP3 employee or year mismatch.');
        }

        if (record.status !== 'Approved') {
            invalid('Only approved TP3 records are accepted.');
        }

        requiredText(
            record.previous_employer_name,
            'Previous employer'
        );

        requiredText(record.verified_by, 'Verifier');

        if (
            !record.verified_at ||
            Number.isNaN(
                new Date(record.verified_at).getTime()
            )
        ) {
            invalid('Invalid verification date.');
        }

        const reference = requiredText(
            record.form_reference,
            'Form reference'
        ).toLowerCase();

        if (formReferences.has(reference)) {
            invalid('Duplicate TP3 form reference.');
        }

        formReferences.add(reference);

        const key = requiredText(
            record.submission_key,
            'Submission key'
        ).toLowerCase();

        if (
            !/^[a-f0-9]{32}$/.test(key) ||
            submissionKeys.has(key)
        ) {
            invalid('Invalid or duplicate submission key.');
        }

        submissionKeys.add(key);

        const start = validateDate(
            record.employment_start_date,
            year
        );

        const end = validateDate(
            record.employment_end_date,
            year
        );

        if (start > end) {
            invalid('Invalid employment period.');
        }

        if (end >= monthStart) {
            blockedReasons.add(
                'CURRENT_OR_FUTURE_MONTH_EMPLOYMENT'
            );
        }

        for (const period of periods) {
            if (
                start <= period.end &&
                end >= period.start
            ) {
                invalid('Overlapping TP3 employment periods.');
            }
        }

        periods.push({start, end});

        for (const field of fields) {
            const amount = toCents(record[field]);
            const totalKey = field + '_cents';

            totals[totalKey] += amount;

            if (!Number.isSafeInteger(totals[totalKey])) {
                invalid('TP3 cumulative amount overflow.');
            }
        }

        let reliefs = record.optional_reliefs;

        if (typeof reliefs === 'string') {
            try {
                reliefs = JSON.parse(reliefs);
            } catch {
                invalid('Invalid TP3 relief JSON.');
            }
        }

        if (
            !reliefs ||
            typeof reliefs !== 'object' ||
            Array.isArray(reliefs)
        ) {
            invalid('Invalid TP3 relief object.');
        }

        if (Object.keys(reliefs).length > 0) {
            blockedReasons.add(
                'TP3_OPTIONAL_RELIEFS_REQUIRE_VALIDATION'
            );
        }
    }

    if (totals.exempt_remuneration_cents || totals.zakat_paid_cents) {
        blockedReasons.add('TP3_EXEMPTIONS_OR_REBATES_REQUIRE_VALIDATION');
    }

    if (totals.departure_levy_cents > 0) {
        blockedReasons.add(
            'DEPARTURE_LEVY_REQUIRES_VALIDATION'
        );
    }

    return {
        employee_id: employeeId,
        assessment_year: year,
        payroll_month: month,
        record_count: records.length,
        record_ids: [...ids],
        ...totals,
        blocked_reasons: [...blockedReasons],
        calculation_ready: blockedReasons.size === 0
    };
}

async function getVerifiedTp3History(
    connection,
    employeeId,
    year,
    month
) {
    aggregateTp3Records(
        employeeId, year, month, []
    );

    const [rows] = await connection.query(`
        SELECT
            id,
            employee_id,
            assessment_year,
            previous_employer_name,
            previous_employer_tin,
            DATE_FORMAT(
                employment_start_date, '%Y-%m-%d'
            ) AS employment_start_date,
            DATE_FORMAT(
                employment_end_date, '%Y-%m-%d'
            ) AS employment_end_date,
            taxable_remuneration,
            exempt_remuneration,
            employee_epf,
            pcb_paid,
            zakat_paid,
            departure_levy,
            optional_reliefs,
            form_reference,
            submission_key,
            status,
            verified_by,
            verified_at
        FROM payroll_tp3_records r
        WHERE employee_id = ?
          AND NOT EXISTS (SELECT 1 FROM payroll_record_voids v
              WHERE v.record_kind = 'TP3' AND v.record_id = r.id)
          AND assessment_year = ?
          AND status <> 'Rejected'
        ORDER BY employment_start_date, id
    `, [employeeId, year]);

    return aggregateTp3Records(
        employeeId, year, month, rows
    );
}

module.exports = {
    aggregateTp3Records,
    getVerifiedTp3History
};