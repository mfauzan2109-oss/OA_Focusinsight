const express = require('express');
const { saveResignationWithWorkflow } = require('../utils/resignation-workflow');
const { saveSalaryAdjustmentWithWorkflow } = require('../utils/salary-adjustment-workflow');
const { saveWithApprovalSteps } = require('../utils/p1-workflow');
const db = require('../config/database');
const { requireLogin, requireHRAccess } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { normalizeFilePath, safeVal } = require('../utils/helpers');
const claims = require('../utils/travel-disbursement');
const p1Approval = require('../utils/p1-approval');
const projectManagers = require('../utils/project-manager');
const transferApproval = require('../utils/job-transfer-approval');
const salaryApproval = require('../utils/salary-adjustment-approval');
const resignationApproval = require('../utils/resignation-approval');
const router = express.Router();

router.get('/api/project-managers', requireLogin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const data = await projectManagers.list(db.promise(), req.session.user.user_id);
        res.json({ success: true, data });
    } catch (error) {
        console.error('PM lookup failed:', error.code);
        res.status(500).json({ success: false, message: 'Unable to load Project Managers.' });
    }
});

// RM per travel day, matching the existing Travel form.
router.get('/api/allowance-rates', requireLogin, (req, res) => {
    res.json({ travel: claims.dailyRate });
});

const handleTravelSubmission = (req, res) => {
    const employee_id = req.session.user.user_id;
    const employee_name = req.session.user.name;
    const department = req.session.user.department;

    const company_name =
        req.session.user.company_name || 'focusinsight';

    let travelDestination = safeVal(req.body.travel_destination || req.body.destination, 255) || 'N/A';
    let travelMode = safeVal(req.body.travel_mode, 100) || 'Flight';
    if (travelMode === 'others' && req.body.travel_mode_others) {
        travelMode = safeVal(req.body.travel_mode_others, 100);
    }

    const allowance_type = safeVal(req.body.allowance_type, 100) || `Travel to ${travelDestination} (${travelMode})`;

    const depDateVal = safeVal(req.body.expected_departure || req.body.expected_departure_date, 20);
    const claim_month = safeVal(req.body.claim_month, 20) || (depDateVal ? depDateVal.substring(0, 7) : new Date().toISOString().substring(0, 7));

    let trip;
    try {
        trip = claims.travel(req.body, req.session.user);
    } catch (error) {
        if (req.file) void claims.cleanup([req.file]);
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
    const venueAddress = safeVal(req.body.venue_address, 0);
    const reason = safeVal(req.body.reason, 0) || `Company: ${company_name} | Venue: ${venueAddress || 'N/A'}`;

    const attachment_path = req.file ? `uploads/${req.file.filename}` : null;

    const query = `
        INSERT INTO \`travel\`
        (
            \`assigned_pm_id\`, \`employee_id\`, \`employee_name\`, \`assigned_employees\`, \`department\`, \`company_name\`,
            \`allowance_type\`, \`claim_month\`, \`total_amount\`, \`reason\`, \`supporting_document\`,
            \`travel_destination\`, \`travel_mode\`, \`departure_destination\`, \`arrival_destination\`,
            \`expected_departure_date\`, \`expected_arrival_date\`, \`estimated_return_date\`, \`mileage\`,
            \`required_accommodation\`, \`primary_contact\`, \`contact_phone\`, \`venue_address\`,
            \`departure_channel\`, \`departure_time\`, \`arrival_time\`, \`airline\`, \`flight_type\`,
            \`checked_baggage\`, \`flight_cost\`, \`return_channel\`, \`return_departure_time\`,
            \`return_arrival_time\`, \`return_airline\`, \`return_flight_type\`, \`return_checked_baggage\`,
            \`return_flight_cost\`, \`hotel_channel\`, \`hotel_name\`, \`hotel_duration\`, \`hotel_nights\`,
            \`hotel_cost\`, \`status\`, \`created_at\`
        )
        VALUES (
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, 'Pending', NOW()
        )
    `;

    const values = [
        employee_id, employee_name, trip.members, department, company_name,
        allowance_type, claim_month, trip.total, reason, attachment_path,
        travelDestination, travelMode, safeVal(req.body.departure_destination, 255), safeVal(req.body.arrival_destination, 255),
        safeVal(req.body.expected_departure || req.body.expected_departure_date, 20), safeVal(req.body.expected_arrival || req.body.expected_arrival_date, 20), safeVal(req.body.return_date || req.body.estimated_return_date, 20), safeVal(req.body.mileage, 50),
        trip.accommodation, safeVal(req.body.primary_contact, 150), safeVal(req.body.phone_number || req.body.contact_phone, 50), venueAddress,
        safeVal(req.body.dep_channel, 255), safeVal(req.body.dep_time, 20), safeVal(req.body.dep_arr_time, 20), safeVal(req.body.dep_airline, 100), safeVal(req.body.dep_airline_type, 50) || 'Direct flight',
        safeVal(req.body.dep_baggage, 50) || '25kg', trip.depPrice, safeVal(req.body.ret_channel, 255), safeVal(req.body.ret_time, 20),
        safeVal(req.body.ret_arr_time, 20), safeVal(req.body.ret_airline, 100), safeVal(req.body.ret_airline_type, 50) || 'Direct flight', safeVal(req.body.ret_baggage, 50) || '25kg',
        trip.retPrice, safeVal(req.body.hotel_channel, 255), safeVal(req.body.hotel_name, 150), safeVal(req.body.hotel_duration, 50), safeVal(req.body.hotel_nights, 50),
        trip.hotel
    ];

    const roles = [
        'Project Manager',
        'Head of Department',
        'VGM',
        'CEO',
        'Chairman'
    ];

    saveWithApprovalSteps({
        type: 'travel',
        requesterId: employee_id,
        assignedPmId: req.body.assigned_pm_id,
        afterInsert: trip.afterInsert,
        insertQuery: query,
        values: pmId => [pmId, ...values],
        roles,
        department
    })
        .then(result => {
            console.log(
                'Successfully saved travel record ID:',
                result.insertId
            );

            return res.json({
                success: true,
                id: result.insertId,
                message: 'Travel application submitted successfully!'
            });
        })
        .catch(err => {
            if (req.file) void claims.cleanup([req.file]);
            if (err.status === 400) return res.status(400).json({ success: false, message: err.message });
            console.error('Travel workflow error:', err.code);

            return res.status(500).json({
                success: false,
                message: 'Failed to submit travel application.'
            });
        });
}

router.post(
    '/api/submit-disbursement',
    requireLogin,
    claims.upload,
    async (req, res) => {
        const user = req.session.user;
        try {
            const claim = claims.disbursement(req.body);
            const roles = ['Project Manager', 'Head of Department', 'VGM'];
            if (claim.total > 3000) roles.push('CEO', 'Chairman');
            const result = await saveWithApprovalSteps({
                type: 'disbursement',
                requesterId: user.user_id,
                assignedPmId: req.body.assigned_pm_id,
                insertQuery: `INSERT INTO disbursements
                    (assigned_pm_id, employee_id, employee_name, department, company_name, total_amount, status, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'Pending', NOW())`,
                values: pmId => [pmId, user.user_id, user.name, user.department, user.company_name || 'focusinsight', claim.total],
                roles,
                department: user.department,
                afterInsert: (connection, row) => claim.save(connection, row.insertId, req.expenseFiles)
            });
            return res.json({ success: true, id: result.insertId, message: 'Disbursement submitted successfully!' });
        } catch (error) {
            if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
            console.error('Disbursement workflow error:', error.code);
            return res.status(500).json({ success: false, message: 'Failed to submit disbursement.' });
        } finally {
            await claims.cleanup(req.expenseFiles);
        }
    }
);

router.post(
    '/api/submit-travel',
    requireLogin,
    upload.single('attachment'),
    handleTravelSubmission
);

router.post(
    '/api/submit-allowance',
    requireLogin,
    upload.single('attachment'),
    handleTravelSubmission
);

// ==========================================================================
// OVERTIME: one claim per submit. The monthly sheet can contain many dates; they are saved as
//   - one row in `overtime`        (the claim itself: totals, goes through the approval steps)
//   - N rows in `overtime_items`   (one per date)
// All calculations are done here so the numbers cannot be edited from the browser.
// The old single-day payload (ot_date, start_time, end_time ...) is still accepted.
// ==========================================================================
const OT_MEAL_ALLOWANCE = 5.00;        // OT allowance, automatic for 3 hrs or more of payable OT
const OT_NIGHT_ALLOWANCE = 50.00;      // per ticked day
const OT_AFTERNOON_ALLOWANCE = 25.00;  // per ticked day
const OT_MAX_DAYS = 31;

router.post(
    '/api/submit-overtime',
    requireLogin,
    upload.none(),
    async (req, res) => {

        const employee_id = req.session.user.user_id;
        const employee_name = req.session.user.name;
        const department = req.session.user.department;
        const body = req.body || {};

        const invalid = message => res.status(400).json({ success: false, message });

        // The monthly form sends an array. Keep the original flat form working,
        // but never fall back to a single claim if the supplied sheet is invalid.
        let rawItems = body.items;
        if (rawItems === undefined) {
            rawItems = [{
                ...body,
                is_holiday: body.is_holiday ?? /^(holiday|sunday|public holiday)$/i.test(String(body.day_type || '').trim())
            }];
        } else if (typeof rawItems === 'string') {
            try { rawItems = JSON.parse(rawItems); }
            catch { return invalid('Invalid overtime rows.'); }
        }
        if (!Array.isArray(rawItems) || !rawItems.length || rawItems.length > OT_MAX_DAYS) {
            return invalid(`Please enter overtime for between 1 and ${OT_MAX_DAYS} dates.`);
        }

        let claimPeriod = body.claim_period;
        if (claimPeriod !== undefined && (typeof claimPeriod !== 'string' ||
            !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(claimPeriod))) {
            return invalid('Invalid overtime claim period.');
        }

        function timeToMinutes(time) {
            const match = typeof time === 'string' && /^([01]?\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(time);
            return match ? Number(match[1]) * 60 + Number(match[2]) : null;
        }

        function flag(value) {
            if (value === undefined) return false;
            if (!['string', 'number', 'boolean'].includes(typeof value)) return null;
            const key = String(value).trim().toLowerCase();
            if (['1', 'true', 'yes', 'on'].includes(key)) return true;
            if (['0', 'false', 'no', 'off', ''].includes(key)) return false;
            return null;
        }

        const pad = n => String(n).padStart(2, '0');
        const fmtTime = mins => `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}:00`;

        // Validate the entire sheet before starting the transaction.
        const seenDates = new Set();
        const parsed = [];
        for (const [index, row] of rawItems.entries()) {
            const date = row && row.ot_date;
            const d = typeof date === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)
                ? new Date(`${date}T00:00:00Z`) : null;
            if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
                return invalid(`Row ${index + 1}: invalid date.`);
            }
            if (seenDates.has(date)) return invalid(`${date}: the same date appears more than once.`);
            seenDates.add(date);

            // The sheet runs from the 21st of the preceding month through the 20th.
            const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + (d.getUTCDate() > 20 ? 1 : 0), 1));
            const period = month.toISOString().slice(0, 7);
            if (!claimPeriod) claimPeriod = period;
            if (month.getUTCFullYear() > 9999 || claimPeriod !== period) {
                return invalid(`${date}: outside the selected claim period.`);
            }

            const startMinutes = timeToMinutes(row.start_time);
            const endMinutes = timeToMinutes(row.end_time);
            if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) {
                return invalid(`${date}: invalid overtime time.`);
            }
            const totalMinutes = (endMinutes - startMinutes + 1440) % 1440; // allow crossing midnight
            const reason = typeof row.reason === 'string' ? row.reason.trim() : '';
            if (!reason || Buffer.byteLength(reason) > 65535) {
                return invalid(`${date}: enter a valid reason for overtime.`);
            }

            // Default to an hour per full five hours, allowing an explicit zero override.
            let breakMinutes = Math.floor(totalMinutes / 300) * 60;
            const value = row.break_minutes;
            if (value !== undefined && value !== null && value !== '') {
                if (!(Number.isInteger(value) || (typeof value === 'string' && /^\d+$/.test(value))) ||
                    Number(value) < 0 || Number(value) >= totalMinutes) {
                    return invalid(`${date}: enter whole break minutes shorter than the overtime duration.`);
                }
                breakMinutes = Number(value);
            }

            const holiday = flag(row.is_holiday);
            const night = flag(row.night_allowance_check);
            const afternoon = flag(row.afternoon_allowance_check);
            if ([holiday, night, afternoon].includes(null)) {
                return invalid(`${date}: invalid holiday or allowance selection.`);
            }
            parsed.push({
                date, startMinutes, totalMinutes, breakMinutes,
                isHoliday: d.getUTCDay() === 0 || holiday,
                night, afternoon, reason
            });
        }
        parsed.sort((x, y) => x.date.localeCompare(y.date));

        try {
            // ---- 3. Salary -> hourly rate ----
            const salaryResults = await new Promise((resolve, reject) => {
                db.query(
                    `SELECT basic_salary FROM users WHERE LOWER(user_id) = LOWER(?) LIMIT 1`,
                    [employee_id],
                    (err, rows) => (err ? reject(err) : resolve(rows))
                );
            });

            if (!salaryResults || salaryResults.length === 0) {
                return res.status(404).json({ success: false, message: 'Employee record not found.' });
            }

            const basicSalary = parseFloat(salaryResults[0].basic_salary) || 0;

            const rateFor = isHoliday => {
                if (basicSalary > 0) {
                    if (basicSalary <= 3999.99) {
                        const multiplier = isHoliday ? 2.0 : 1.5;
                        return { hourly: (basicSalary / 26 / 8) * multiplier, code: `${multiplier.toFixed(1)}x` };
                    }
                    return { hourly: isHoliday ? 20.00 : 15.00, code: isHoliday ? 'Fixed RM20' : 'Fixed RM15' };
                }
                return { hourly: 0, code: `${(isHoliday ? 2.0 : 1.5).toFixed(1)}x` };
            };

            // ---- 4. Calculate each row ----
            const round2 = n => Number(n.toFixed(2));
            const items = parsed.map(p => {
                const payableHours = (p.totalMinutes - p.breakMinutes) / 60;
                const rate = rateFor(p.isHoliday);
                const otPay = round2(payableHours * rate.hourly);
                const meal = payableHours >= 3 ? OT_MEAL_ALLOWANCE : 0;
                const night = p.night ? OT_NIGHT_ALLOWANCE : 0;
                const afternoon = p.afternoon ? OT_AFTERNOON_ALLOWANCE : 0;
                return {
                    date: p.date,
                    start: fmtTime(p.startMinutes),
                    end: fmtTime(p.startMinutes + p.totalMinutes),
                    dayType: p.isHoliday ? 'holiday' : 'weekdays',
                    rateCode: rate.code,
                    breakMinutes: p.breakMinutes,
                    payableHours: round2(payableHours),
                    otPay,
                    meal,
                    night,
                    afternoon,
                    reason: p.reason,
                    total: round2(otPay + meal + night + afternoon)
                };
            });

            const sum = fn => items.reduce((acc, i) => acc + fn(i), 0);
            const totalClaim = round2(sum(i => i.total));
            const totalOtPay = round2(sum(i => i.otPay));
            const totalPayableHours = parsed.reduce((mins, p) => mins + p.totalMinutes - p.breakMinutes, 0) / 60;
            const totalBreakMinutes = sum(i => i.breakMinutes);

            const first = items[0];
            const last = items[items.length - 1];
            const single = items.length === 1;

            const headerReason = single
                ? first.reason
                : `Overtime claim: ${items.length} days (${first.date} to ${last.date})`;

            // ---- 5. Save the claim + its rows in one transaction ----
            const query = `
                INSERT INTO overtime
                (
                    employee_id,
                    assigned_pm_id,
                    employee_name,
                    department,
                    company_name,
                    claim_period,
                    ot_date,
                    start_time,
                    end_time,
                    period,
                    day_type,
                    ot_allowance,
                    ot_rate,
                    night_allowance,
                    meal_allowance,
                    afternoon_allowance,
                    break_minutes,
                    reason,
                    total_claim,
                    status,
                    created_at
                )
                VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    'Pending',
                    NOW()
                )
            `;

            const roles = [
                'Head of Department',
                'Project Manager',
                'VGM'
            ];

            if (totalClaim > 3000) {
                roles.push('CEO', 'Chairman');
            }

            const result = await saveWithApprovalSteps({
                type: 'overtime',

                insertQuery: query,

                requesterId: employee_id,
                assignedPmId: body.assigned_pm_id,
                values: pmId => [
                    employee_id,
                    pmId,
                    employee_name,
                    department,
                    req.session.user.company_name || 'focusinsight',
                    claimPeriod,
                    first.date,
                    first.start,
                    first.end,
                    `${totalPayableHours.toFixed(1)} hrs`,
                    single ? first.dayType : 'monthly',
                    totalOtPay,
                    single ? first.rateCode : 'Monthly',
                    items.some(i => i.night > 0) ? 1 : 0,
                    items.some(i => i.meal > 0) ? 1 : 0,
                    items.some(i => i.afternoon > 0) ? 1 : 0,
                    totalBreakMinutes,
                    headerReason,
                    totalClaim
                ],

                roles,

                department,

                afterInsert: async (connection, headerResult) => {
                    const rows = items.map(i => [
                        headerResult.insertId,
                        i.date,
                        i.start,
                        i.end,
                        i.dayType,
                        i.breakMinutes,
                        i.payableHours,
                        i.otPay,
                        i.meal,
                        i.night,
                        i.afternoon,
                        i.reason,
                        i.total
                    ]);

                    await connection.query(
                        `
                        INSERT INTO overtime_items
                        (
                            overtime_id,
                            ot_date,
                            start_time,
                            end_time,
                            day_type,
                            break_minutes,
                            payable_hours,
                            ot_pay,
                            meal_allowance,
                            night_allowance,
                            afternoon_allowance,
                            reason,
                            item_total
                        )
                        VALUES ?
                        `,
                        [rows]
                    );
                }
            });

            return res.json({
                success: true,
                message: 'Overtime claim submitted successfully!',
                id: result.insertId,
                days: items.length,
                total_claim: totalClaim
            });

        } catch (err) {
            if (err.status === 400) return invalid(err.message);
            console.error('Overtime workflow error:', err.code || err.name);

            return res.status(500).json({
                success: false,
                message: 'Failed to submit overtime claim.'
            });
        }
    }
);

router.get('/api/salary-adjustment/employee/:id', requireLogin, async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const norm = value => String(value || '').trim().toLowerCase();

    try {
        const [[actor]] = await db.promise().query(`
            SELECT user_id, department, position
            FROM users
            WHERE user_id = ?
        `, [req.session.user.user_id]);

        if (!actor) {
            return res.status(401).json({
                success: false,
                message: 'Invalid session.'
            });
        }

        const isHOD = [
            'manager',
            'head of department',
            'hod'
        ].includes(norm(actor.position));

        if (!isHOD || !norm(actor.department)) {
            return res.status(403).json({
                success: false,
                message: 'Only HOD or Manager can access this resource.'
            });
        }

        const [[employee]] = await db.promise().query(`
            SELECT
                user_id,
                name,
                department,
                position,
                employment_type,
                join_date
            FROM users
            WHERE LOWER(user_id) = LOWER(?)
              AND LOWER(TRIM(department)) = ?
        `, [req.params.id.trim(), norm(actor.department)]);

        if (!employee) {
            return res.status(404).json({
                success: false,
                message: 'Employee not found in your department.'
            });
        }

        return res.json({
            success: true,
            data: employee
        });

    } catch (error) {
        console.error('Salary adjustment lookup failed:', error.code);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve employee information.'
        });
    }
});
router.post(
    '/api/submit-salary-adjustment',
    requireLogin,
    upload.single('attachment'),
    (req, res) => {

        const {
            employee_id,
            next_position,
            adjustment_type,
            proposed_basic_salary,
            effective_date,
            justification
        } = req.body;

        const requester = req.session.user;

        const requesterPosition =
            String(requester.position || '')
                .trim()
                .toLowerCase();

        const isHOD = [
            'manager',
            'head of department',
            'hod'
        ].includes(requesterPosition);

        if (!isHOD) {
            return res.status(403).json({
                success: false,
                message:
                    'Access Denied: Only HOD or Manager can submit salary adjustment requests.'
            });
        }

        if (
            !employee_id ||
            !adjustment_type ||
            !proposed_basic_salary ||
            !effective_date
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Employee ID, Adjustment Type, Proposed Basic Salary, and Effective Date are required.'
            });
        }

        const proposedSalaryNum =
            parseFloat(proposed_basic_salary);

        if (
            Number.isNaN(proposedSalaryNum) ||
            proposedSalaryNum <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid proposed basic salary.'
            });
        }

        const employeeQuery = `
            SELECT
                user_id,
                name,
                department,
                position,
                employment_type,
                join_date,
                basic_salary
            FROM users
            WHERE LOWER(user_id) = LOWER(?)
            LIMIT 1
        `;

        db.query(
            employeeQuery,
            [employee_id],
            (employeeErr, employeeResults) => {

                if (employeeErr) {
                    console.error(
                        'Salary Adjustment Employee Lookup Error:',
                        employeeErr
                    );

                    return res.status(500).json({
                        success: false,
                        message: 'Failed to retrieve employee information.'
                    });
                }

                if (
                    !employeeResults ||
                    employeeResults.length === 0
                ) {
                    return res.status(404).json({
                        success: false,
                        message: 'Employee not found.'
                    });
                }

                const employee = employeeResults[0];

                const requesterDepartment =
                    String(requester.department || '')
                        .trim()
                        .toLowerCase();

                const employeeDepartment =
                    String(employee.department || '')
                        .trim()
                        .toLowerCase();

                if (
                    !requesterDepartment ||
                    requesterDepartment !== employeeDepartment
                ) {
                    return res.status(403).json({
                        success: false,
                        message:
                            'Access Denied: You can only submit salary adjustments for employees in your own department.'
                    });
                }

                const currentSalaryNum =
                    parseFloat(employee.basic_salary) || 0;

                const adjustmentAmount =
                    proposedSalaryNum - currentSalaryNum;

                const adjustmentPercentage =
                    currentSalaryNum > 0
                        ? (
                            adjustmentAmount /
                            currentSalaryNum
                        ) * 100
                        : 0;

                const attachment_path =
                    req.file
                        ? `uploads/${req.file.filename}`
                        : null;

                const requestDate =
                    new Date()
                        .toISOString()
                        .split('T')[0];

                const query = `
                    INSERT INTO salary_adjustments
                    (
                        requested_by,
                        requested_by_name,
                        request_date,
                        department,
                        employee_id,
                        employee_name,
                        employee_department,
                        position,
                        employment_type,
                        employment_date,
                        current_basic_salary,
                        next_position,
                        adjustment_type,
                        proposed_basic_salary,
                        adjustment_amount,
                        adjustment_percentage,
                        effective_date,
                        justification,
                        supporting_document,
                        status,
                        created_at
                    )
                    VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        'Pending',
                        NOW()
                    )
                `;

                saveSalaryAdjustmentWithWorkflow(
                    query,
                    [
                        requester.user_id,
                        requester.name,
                        requestDate,
                        requester.department,

                        employee.user_id,
                        employee.name,
                        employee.department,
                        employee.position,
                        employee.employment_type,
                        employee.join_date,

                        currentSalaryNum,
                        safeVal(next_position, 100) || null,
                        adjustment_type,
                        proposedSalaryNum,
                        adjustmentAmount,
                        adjustmentPercentage,
                        effective_date,
                        justification || '',
                        attachment_path
                    ]
                )
                    .then((result) => {
                        return res.json({
                            success: true,
                            message:
                                'Salary adjustment request submitted successfully!',
                            id: result.insertId
                        });
                    })
                    .catch((err) => {
                        console.error(
                            'Salary Adjustment SQL Error:',
                            err
                        );

                        return res.status(500).json({
                            success: false,
                            message:
                                'Database Error: ' +
                                err.message
                        });
                    });
            }
        );
    }
);

router.post(
    '/api/submit-probation-confirmation',
    requireHRAccess,
    upload.single('attachment'),
    (req, res) => {

        const {
            employee_id,
            probation_period,
            probation_end_date,
            overall_performance,
            work_performance,
            attendance_punctuality,
            work_attitude_teamwork,
            recommendation,
            justification
        } = req.body;

        if (
            !employee_id ||
            !probation_period ||
            !probation_end_date
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Employee ID, Probation Period, and Probation End Date are required.'
            });
        }

        if (
            !overall_performance ||
            !work_performance ||
            !attendance_punctuality ||
            !work_attitude_teamwork ||
            !recommendation
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Please complete all Probation Assessment fields.'
            });
        }

        const employeeQuery = `
            SELECT
                user_id,
                name,
                department,
                position,
                employment_type,
                join_date
            FROM users
            WHERE LOWER(user_id) = LOWER(?)
            LIMIT 1
        `;

        db.query(
            employeeQuery,
            [employee_id],
            (employeeErr, employeeResults) => {

                if (employeeErr) {
                    console.error(
                        'Probation Employee Lookup Error:',
                        employeeErr
                    );

                    return res.status(500).json({
                        success: false,
                        message:
                            'Failed to retrieve employee information.'
                    });
                }

                if (
                    !employeeResults ||
                    employeeResults.length === 0
                ) {
                    return res.status(404).json({
                        success: false,
                        message: 'Employee not found.'
                    });
                }

                const employee = employeeResults[0];

                const attachment_path =
                    req.file
                        ? `uploads/${req.file.filename}`
                        : null;

                const requestDate =
                    new Date()
                        .toISOString()
                        .split('T')[0];

                const requester =
                    req.session.user;

                const query = `
                    INSERT INTO probation_confirmations
                    (
                        requested_by,
                        request_date,
                        department,
                        employee_id,
                        employee_name,
                        employee_department,
                        position,
                        employment_type,
                        employment_date,
                        probation_period,
                        probation_end_date,
                        overall_performance,
                        work_performance,
                        attendance_punctuality,
                        work_attitude_teamwork,
                        recommendation,
                        justification,
                        supporting_document,
                        status,
                        created_at
                    )
                    VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?, ?, ?, ?,
                        'Pending',
                        NOW()
                    )
                `;

                db.query(
                    query,
                    [
                        requester.user_id,
                        requestDate,
                        requester.department,

                        employee.user_id,
                        employee.name,
                        employee.department,
                        employee.position,
                        employee.employment_type,
                        employee.join_date,

                        probation_period,
                        probation_end_date,
                        overall_performance,
                        work_performance,
                        attendance_punctuality,
                        work_attitude_teamwork,
                        recommendation,
                        justification || '',
                        attachment_path
                    ],
                    (err, result) => {

                        if (err) {
                            console.error(
                                'Probation Confirmation SQL Error:',
                                err
                            );

                            return res.status(500).json({
                                success: false,
                                message:
                                    'Database Error: ' +
                                    err.message
                            });
                        }

                        return res.json({
                            success: true,
                            message:
                                'Probation confirmation form submitted successfully!',
                            id: result.insertId
                        });
                    }
                );
            }
        );
    }
);

// Contract Renewal submission is handled by
// routes/contract-renewal.routes.js.

router.post(
    '/api/submit-resignation',
    requireLogin,
    upload.single('attachment'),
    (req, res) => {

        const requesterId = req.session.user.user_id;
        const requesterName = req.session.user.name;
        const requesterPosition = req.session.user.position;
        const requesterDepartment = req.session.user.department;

        const employeeId = requesterId;
        if (req.body.employee_id != null &&
            String(req.body.employee_id).trim().toLowerCase() !== requesterId.toLowerCase()) {
            return res.status(403).json({ success: false, message: 'You can only submit your own resignation.' });
        }

        const lastWorkingDate =
            safeVal(req.body.last_working_date, 20);

        const noticeDate =
            safeVal(req.body.notice_date, 20);

        const noticePeriod =
            safeVal(req.body.notice_period, 100);

        const reason =
            safeVal(req.body.reason, 0);

        const hrRemarks = null;

        const supportingDocument =
            req.file
                ? `uploads/${req.file.filename}`
                : null;

        if (
            !employeeId ||
            !lastWorkingDate ||
            !noticeDate ||
            !noticePeriod ||
            !reason
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Employee ID, resignation date, last working date, notice period and reason are required.'
            });
        }

        const noticeDateObj = new Date(noticeDate);
        const lastWorkingDateObj = new Date(lastWorkingDate);

        if (
            Number.isNaN(noticeDateObj.getTime()) ||
            Number.isNaN(lastWorkingDateObj.getTime())
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid resignation date.'
            });
        }

        if (lastWorkingDateObj < noticeDateObj) {
            return res.status(400).json({
                success: false,
                message:
                    'Last working date cannot be earlier than resignation date.'
            });
        }

        const employeeQuery = `
            SELECT
                user_id,
                name,
                department,
                position,
                employment_type,
                join_date
            FROM users
            WHERE LOWER(user_id) = LOWER(?)
            LIMIT 1
        `;

        db.query(
            employeeQuery,
            [employeeId],
            (employeeErr, employeeResults) => {

                if (employeeErr) {
                    console.error(
                        'Resignation Employee Lookup Error:',
                        employeeErr
                    );

                    return res.status(500).json({
                        success: false,
                        message:
                            'Failed to retrieve employee information.'
                    });
                }

                if (
                    !employeeResults ||
                    employeeResults.length === 0
                ) {
                    return res.status(404).json({
                        success: false,
                        message: 'Employee not found.'
                    });
                }

                const employee = employeeResults[0];

                const insertQuery = `
                    INSERT INTO resignations
                    (
                        requested_by,
                        requested_by_name,
                        requester_position,
                        request_department,
                        request_date,

                        employee_id,
                        employee_name,
                        department,
                        position,
                        employment_type,
                        employment_date,

                        last_working_date,
                        notice_date,
                        notice_period,
                        reason,
                        hr_remarks,

                        supporting_document,
                        status,
                        created_at
                    )
                    VALUES
                    (
                        ?, ?, ?, ?, CURDATE(),
                        ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?,
                        ?, 'Pending', NOW()
                    )
                `;

                const values = [
                    requesterId,
                    requesterName,
                    requesterPosition,
                    requesterDepartment,

                    employee.user_id,
                    employee.name,
                    employee.department,
                    employee.position,
                    employee.employment_type,
                    employee.join_date,

                    lastWorkingDate,
                    noticeDate,
                    noticePeriod,
                    reason,
                    hrRemarks,

                    supportingDocument
                ];

                saveResignationWithWorkflow(insertQuery, values)
                    .then(result => {
                        return res.json({
                            success: true,
                            message: 'Resignation form submitted successfully!',
                            id: result.insertId
                        });
                    })
                    .catch(error => {
                        console.error(
                            'Resignation Submission Error:',
                            error
                        );

                        return res.status(500).json({
                            success: false,
                            message: 'Failed to save resignation and approval workflow.'
                        });
                    });
            }
        );
    }
);

// Loads the real per-stage approval history so the Approval Timeline shows who
// approved each stage and when (read straight from the database).
// Leave is confirmed: `leave_approval_steps` / `leave_id`. Overtime and
// Disbursement follow the same naming convention; if a table or column doesn't
// exist, we fall back to [] and the page keeps its expected-route timeline.
// (Travel already loads its steps inline below.)
const APPROVAL_STEP_TYPES = ['leave', 'overtime', 'disbursement'];

function attachApprovalSteps(record, reqType, done) {
    const key = APPROVAL_STEP_TYPES.find(t => reqType.includes(t));
    const requestId = record.ID || record.id;
    if (!key || !requestId) return done();

    const sql = `SELECT step_order, step_label, approver_role, status, acted_by, acted_at, remarks
        FROM \`${key}_approval_steps\` WHERE \`${key}_id\` = ? ORDER BY step_order ASC`;

    db.query(sql, [requestId], (stepErr, rows) => {
        if (stepErr) {
            console.error(`[approval_steps] ${key} (id ${requestId}):`, stepErr.code || stepErr.message);
            record.approval_steps = [];
        } else {
            record.approval_steps = rows || [];
            projectManagers.annotateSteps(record, record.approval_steps);
        }
        done();
    });
}

// Keep approval identifiers for clients that need them and resolve display names separately.
function sendWorkflowDetails(res, record, key) {
    const sql = `SELECT s.step_order, s.step_label, s.approver_role, s.status,
                       s.acted_by, u.name AS acted_by_name, s.acted_at, s.remarks
                FROM ${key}_approval_steps s
                LEFT JOIN users u ON u.user_id = s.acted_by
                WHERE s.${key}_id = ? ORDER BY s.step_order`;
    db.query(sql, [record.id], (err, steps) => {
        if (err) {
            console.error('Approval history lookup failed', err.code);
            return res.status(500).json({ success: false, message: 'Unable to load approval history.' });
        }
        record.approval_steps = steps;
        res.json({ success: true, data: record });
    });
}

router.get('/api/request-details', requireLogin, requestDetails);
router.post('/api/job-transfers/:id/email', requireLogin, requestDetails);
router.get('/api/job-transfers/:id/document', requireLogin, requestDetails);
router.get('/api/disbursements/:id/documents/:documentId', requireLogin, requestDetails);

function requestDetails(req, res) {
    const { id, type } = req.params.id
        ? { id: req.params.id, type: req.params.documentId ? 'Disbursement' : 'Job Transfer' }
        : req.query;
    if (req.params.documentId && (!/^[1-9]\d*$/.test(id) || !/^[1-9]\d*$/.test(req.params.documentId))) {
        return res.status(400).json({ success: false, message: 'Invalid attachment ID.' });
    }

    if (!id || !type) {
        return res.status(400).json({ success: false, message: 'Both Request ID and Type parameters are required.' });
    }

    let query = '';
    const reqType = String(type).trim().toLowerCase();
    const isOvertime = /^overtime(?:[ _-](?:claim|request))?$/.test(reqType);
    const isTransfer = /^job[ _-]transfer$/.test(reqType);
    const isSalary = /^salary[ _-]adjustment$/.test(reqType);
    let isResignation = false;

    // 1. Join form tables with users table to fetch email & phone number
    if (reqType.includes('leave')) {
        query = `SELECT l.*, u.phone_no, u.email FROM \`leave\` l LEFT JOIN users u ON LOWER(l.\`Employee ID\`) = LOWER(u.user_id COLLATE utf8mb4_general_ci) WHERE l.ID = ? OR l.\`Employee ID\` = ?`;
    } else if (reqType.includes('disbursement')) {
        query = `SELECT d.*, pm.name AS assigned_pm_name, p.proj_name, p.model_no, p.person_in_charge, u.phone_no, u.email
            FROM disbursements d
            LEFT JOIN users pm ON pm.user_id = d.assigned_pm_id
            LEFT JOIN disbursement_project_details p ON p.disbursement_id = d.id
            LEFT JOIN users u ON LOWER(d.employee_id) = LOWER(u.user_id COLLATE utf8mb4_general_ci)
            WHERE d.id = ?`;
    } else if (reqType.includes('travel')) {
        // Retain the original names for existing clients and expose the form's field names.
        query = `SELECT t.*, pm.name AS assigned_pm_name, t.company_name AS company, p.proj_name, p.model_no, p.person_in_charge,
            DATE_FORMAT(t.expected_departure_date, '%Y-%m-%d') AS expected_departure,
            DATE_FORMAT(t.expected_arrival_date, '%Y-%m-%d') AS expected_arrival,
            DATE_FORMAT(t.estimated_return_date, '%Y-%m-%d') AS return_date,
            t.required_accommodation AS accommodation, t.contact_phone AS phone_number,
            p.dep_departure_dest, p.dep_arrival_dest,
            DATE_FORMAT(p.dep_date, '%Y-%m-%d') AS dep_date, DATE_FORMAT(p.dep_arr_date, '%Y-%m-%d') AS dep_arr_date,
            t.departure_channel AS dep_channel, t.departure_time AS dep_time, t.arrival_time AS dep_arr_time,
            t.airline AS dep_airline, t.flight_type AS dep_airline_type, t.checked_baggage AS dep_baggage,
            t.flight_cost AS dep_price, p.ret_departure_dest, p.ret_arrival_dest,
            DATE_FORMAT(p.ret_date, '%Y-%m-%d') AS ret_date, DATE_FORMAT(p.ret_arr_date, '%Y-%m-%d') AS ret_arr_date,
            t.return_channel AS ret_channel, t.return_departure_time AS ret_time, t.return_arrival_time AS ret_arr_time,
            t.return_airline AS ret_airline, t.return_flight_type AS ret_airline_type,
            t.return_checked_baggage AS ret_baggage, t.return_flight_cost AS ret_price, t.hotel_cost AS hotel_price,
            u.phone_no, u.email
            FROM travel t
            LEFT JOIN users pm ON pm.user_id = t.assigned_pm_id
            LEFT JOIN travel_form_details p ON p.travel_id = t.id
            LEFT JOIN users u ON LOWER(t.employee_id) = LOWER(u.user_id COLLATE utf8mb4_general_ci)
            WHERE t.id = ?`;
    } else if (isOvertime) {
        query = `SELECT o.*, u.phone_no, u.email, pm.name AS assigned_pm_name
            FROM overtime o
            LEFT JOIN users u ON LOWER(o.employee_id) = LOWER(u.user_id COLLATE utf8mb4_general_ci)
            LEFT JOIN users pm ON pm.user_id = o.assigned_pm_id
            WHERE o.id = ?`;
    } else if (isSalary) {
        query = `
        SELECT
            sa.*, u.phone_no, u.email
        FROM salary_adjustments sa
        LEFT JOIN users u
            ON LOWER(sa.employee_id) =
               LOWER(u.user_id COLLATE utf8mb4_general_ci)
        WHERE sa.id = ?
    `;
    } else if (isTransfer) {
        query = `
        SELECT jt.*, u.phone_no, u.email, jt.current_department AS department
        FROM job_transfer_requests jt
        LEFT JOIN users u
            ON LOWER(jt.employee_id) =
               LOWER(u.user_id COLLATE utf8mb4_general_ci)
        WHERE jt.id = ?
    `;
    } else if (reqType.includes('resign')) {
        isResignation = true;
        query = `
        SELECT r.*, u.phone_no, u.email
        FROM resignations r
        LEFT JOIN users u
            ON LOWER(r.employee_id) =
               LOWER(u.user_id COLLATE utf8mb4_general_ci)
        WHERE r.id = ?
    `;
    } else if (reqType.includes('hiring')) {
        return res.status(410).json({
            success: false,
            message: 'Please use the new Hiring Approval details API.'
        });
    } else if (reqType.includes('probation')) {
        query = `SELECT f.*, COALESCE(NULLIF(TRIM(f.employee_department), ''), f.department) AS department, u.phone_no, u.email FROM \`probation_confirmations\` f LEFT JOIN users u ON LOWER(f.employee_id) = LOWER(u.user_id COLLATE utf8mb4_general_ci) WHERE f.id = ?`;
    } else if (reqType.includes('contract')) {
        return res.status(410).json({
            success: false,
            message: 'Please use the new Contract Renewal details API.'
        });
    } else if (reqType.includes('manpower') || reqType.includes('outsourc')) {
        query = `SELECT f.*, f.requester_id AS employee_id, f.requested_by AS employee_name, f.requester_department AS department, u.phone_no, u.email FROM \`manpower_outsourcing_requests\` f LEFT JOIN users u ON LOWER(f.requester_id) = LOWER(u.user_id COLLATE utf8mb4_general_ci) WHERE f.id = ?`;
    } else {
        return res.status(400).json({ success: false, message: 'Invalid or unsupported request type.' });
    }

    db.query(query, [id, id], async (err, results) => {
        if (err || results.length === 0) {
            return res.status(404).json({ success: false, message: 'Record not found in database.' });
        }

        const record = { ...results[0] };
        if (isTransfer) {
            res.set('Cache-Control', 'no-store');
            try {
                const conn = db.promise();
                const actor = await transferApproval.freshUser(conn, req.session.user.user_id);
                const [steps] = await conn.query(`
                    SELECT s.step_order, s.step_label, s.approver_role, s.approver_department,
                           s.status, s.acted_by, u.name AS acted_by_name, s.acted_at, s.remarks
                    FROM job_transfer_approval_steps s
                    LEFT JOIN users u ON u.user_id = s.acted_by
                    WHERE s.job_transfer_id = ? ORDER BY s.step_order`, [record.id]);
                if (!transferApproval.canRead(actor, record, steps)) {
                    return res.status(403).json({ success: false, message: 'Access denied.' });
                }
                if (req.method === 'POST') {
                    const [[recipient]] = await conn.query('SELECT email FROM users WHERE user_id = ?', [actor.user_id]);
                    if (!recipient?.email) return res.status(409).json({ success: false, message: 'No email on this account.' });
                    const subject = 'Job Transfer #' + record.id + ' - ' + record.status;
                    const text = [subject, record.transfer_type, 'Proposed date: ' + record.proposed_transfer_date,
                        ...steps.map(s => s.step_label + ': ' + s.status),
                        record.applied_at ? 'Implemented' : 'Not implemented'].join('\n');
                    const sent = await require('../utils/email-service').sendEmail({ to: recipient.email, subject, text });
                    return res.status(sent.success ? 200 : 503).json({
                        success: sent.success, message: sent.success ? 'Summary sent to your account email.' : 'Email delivery unavailable.'
                    });
                }
                if (req.params.id) {
                    if (!record.supporting_document) return res.sendStatus(404);
                    const path = require('path');
                    return res.download(path.join(__dirname, '..', 'uploads', path.basename(record.supporting_document)));
                }
                record.supporting_document = record.supporting_document ? 'api/job-transfers/' + record.id + '/document' : null;
                record.can_apply_transfer = transferApproval.isHR(actor) &&
                    record.status === 'Approved' && !record.applied_at;
                record.approval_steps = steps;
                return res.json({ success: true, data: record });
            } catch (error) {
                return res.status(error.status || 500).json({
                    success: false, message: 'Unable to load transfer details.'
                });
            }
        }
        if (isSalary) {
            res.set('Cache-Control', 'no-store');
            try {
                const user = await salaryApproval.freshUser(db.promise(), req.session.user.user_id);
                if (!salaryApproval.canRead(user, record) && !sameDepartmentHead(user, record)) {
                    return res.status(403).json({ success: false, message: 'Access denied.' });
                }
                record.supporting_document = normalizeFilePath(record.supporting_document);
                return sendWorkflowDetails(res, record, 'salary_adjustment');
            } catch (error) {
                return res.status(error.status || 500).json({
                    success: false, message: 'Unable to verify account access.'
                });
            }
        }
        const sessionUser = req.session.user;

        const sessionUserId =
            String(sessionUser.user_id || '')
                .trim()
                .toLowerCase();

        const sessionDepartment =
            String(sessionUser.department || '')
                .trim()
                .toLowerCase();

        const sessionPosition =
            String(sessionUser.position || '')
                .trim()
                .toLowerCase();

        const recordEmployeeId =
            String(
                record.employee_id ||
                record['Employee ID'] ||
                ''
            )
                .trim()
                .toLowerCase();

        const recordDepartment =
            String(
                record.department ||
                record['Department'] ||
                ''
            )
                .trim()
                .toLowerCase();

        const isOwner =
            recordEmployeeId === sessionUserId;

        const isHR =
            sessionDepartment === 'hr' ||
            sessionDepartment.includes('human resources') ||
            sessionPosition === 'hr' ||
            sessionPosition.includes('human resources');

        const isGlobalApprover =
            sessionPosition.includes('ceo') ||
            sessionDepartment === 'management';

        const isDepartmentApprover =
            sessionDepartment !== '' &&
            recordDepartment !== '' &&
            (
                sessionPosition.includes('manager') ||
                sessionPosition.includes('supervisor')
            ) &&
            sessionDepartment === recordDepartment;

        // A PM's department alone no longer grants access to another PM's claim.
        if (record.assigned_pm_id != null && !isOwner && sessionPosition === 'project manager') {
            if (p1Approval.norm(record.assigned_pm_id) !== sessionUserId) {
                return res.status(403).json({ success: false, message: 'Access denied.' });
            }
        }

        // HOD titles are absent from the legacy manager check. Match the queue's
        // current step before granting these users access to a pending request.
        let pendingHead = false;
        if (['hod', 'head of department'].includes(sessionPosition) &&
            recordDepartment && (record.status || record.Status) === 'Pending') {
            const key = ['leave', 'disbursement', 'travel', 'overtime'].find(t => reqType.includes(t));
            if (key) {
                const { stepsTable, foreignKey } = p1Approval.TARGETS[key];
                try {
                    const conn = db.promise();
                    const actor = await p1Approval.freshUser(conn, sessionUser.user_id);
                    const [steps] = await conn.query(
                        "SELECT approver_role, status FROM ?? WHERE ?? = ? AND status = 'Pending'",
                        [stepsTable, foreignKey, record.ID || record.id]
                    );
                    pendingHead = steps.length === 1 && p1Approval.norm(steps[0].approver_role) === 'head of department' &&
                        p1Approval.canAct(actor, { department: recordDepartment }, steps[0]);
                } catch (error) {
                    return res.status(error.status || 500).json({ success: false, message: 'Unable to verify approval access.' });
                }
            }
        }

        // IT department may open the 5 forms listed in the IT Report page
        const isITFormViewer =
            /\b(it|information technology)\b/i.test(sessionDepartment) &&
            /hiring|probation|contract|resign|manpower|outsourc/.test(reqType);

        if (
            !isOwner &&
            !isHR &&
            !isGlobalApprover &&
            !isDepartmentApprover &&
            !pendingHead &&
            !isITFormViewer &&
            !(isResignation && resignationApproval.canRead(sessionUser, record))
        ) {
            return res.status(403).json({
                success: false,
                message:
                    'Access Denied: You cannot view this request.'
            });
        }

        // 2. Normalize attachment file path
        const rawDoc = record.supporting_document || record['Supporting Documen'] || record.attachment_path;
        record.supporting_document = normalizeFilePath(rawDoc);

        if (isResignation) {
            return sendWorkflowDetails(res, record, 'resignation');
        }

        // Check the same request permissions before returning either metadata or private file content.
        if (reqType.includes('disbursement')) {
            res.set('Cache-Control', 'no-store');
            try {
                const connection = db.promise();
                if (req.params.documentId) {
                    const [[file]] = await connection.execute(`SELECT file_name, mime_type, content
                        FROM disbursement_documents WHERE disbursement_id = ? AND id = ?`,
                        [record.id, req.params.documentId]);
                    if (!file) return res.sendStatus(404);
                    res.set('X-Content-Type-Options', 'nosniff');
                    return res.attachment(file.file_name).type(file.mime_type).send(file.content);
                }
                [record.items] = await connection.query(
                    'SELECT * FROM disbursement_items WHERE disbursement_id = ? ORDER BY id', [record.id]);
                [record.attachments] = await connection.query(`
                    SELECT file_name AS name, OCTET_LENGTH(content) AS size,
                           CONCAT('/api/disbursements/', disbursement_id, '/documents/', id) AS path
                    FROM disbursement_documents WHERE disbursement_id = ? ORDER BY id`, [record.id]);
                if (record.attachments.length) record.supporting_document = record.attachments[0].path;
                return attachApprovalSteps(record, reqType, () => res.json({ success: true, data: record }));
            } catch (error) {
                console.error('Disbursement detail lookup failed:', error.code);
                return res.status(500).json({ success: false, message: 'Unable to load the expenses.' });
            }
        }
        // 4. Parse assigned employees for Travel requests
        else if (reqType.includes('travel')) {
            let employeeList = [];
            try {
                employeeList = typeof record.assigned_employees === 'string'
                    ? JSON.parse(record.assigned_employees)
                    : (record.assigned_employees || []);
            } catch (e) {
                employeeList = [];
            }

            record.employees = employeeList.length > 0 ? employeeList : [{
                employee_id: record.employee_id,
                name: record.employee_name,
                phone_no: record.phone_no || 'ΓÇö',
                email: record.email || 'ΓÇö',
                purpose_of_travel: 'Business trip'
            }];

            const stepsQuery = `
    SELECT step_order, step_label, approver_role,
           status, acted_by, acted_at, remarks
    FROM travel_approval_steps
    WHERE travel_id = ?
    ORDER BY step_order
`;

            db.query(stepsQuery, [record.id], (stepsErr, steps) => {
                if (stepsErr) {
                    console.error('Travel approval timeline error:', stepsErr);
                    return res.status(500).json({
                        success: false,
                        message: 'Failed to load Travel approval history.'
                    });
                }

                projectManagers.annotateSteps(record, steps);
                record.approval_steps = steps;
                return res.json({ success: true, data: record });
            });
        }

        // 4b. Manpower Outsourcing: attach position rows
        else if (reqType.includes('manpower') || reqType.includes('outsourc')) {
            db.query('SELECT * FROM `manpower_outsourcing_positions` WHERE request_id = ?', [record.id], (posErr, posResults) => {
                record.positions = posResults || [];
                return res.json({ success: true, data: record });
            });
        }

        // Only attach rows to the authorized overtime claim. Historical claims
        // have no child rows and are rendered from their stored header instead.
        else if (isOvertime) {
            res.set('Cache-Control', 'no-store');
            db.query(
                'SELECT * FROM overtime_items WHERE overtime_id = ? ORDER BY ot_date, start_time',
                [record.id],
                (err, rows) => {
                    if (err) {
                        console.error('Overtime detail lookup failed:', err.code);
                        return res.status(500).json({ success: false, message: 'Unable to load overtime details.' });
                    }
                    record.ot_items = rows;
                    return attachApprovalSteps(record, 'overtime', () => res.json({ success: true, data: record }));
                }
            );
        }

        // Attach approval history for the remaining supported request types.
        else {
            attachApprovalSteps(record, reqType, () => res.json({ success: true, data: record }));
        }
    });
}

function sameDepartmentHead(user, record) {
    const department = salaryApproval.norm(user.department);
    const target = salaryApproval.norm(record.employee_department) || salaryApproval.norm(record.department);
    return resignationApproval.isHOD(user) && !!department && department === target;
}

router.get('/api/my-requests', requireLogin, (req, res) => {
    const req_user_id = req.session.user.user_id;

    res.set('Cache-Control', 'no-store');
    const roleQuery = 'SELECT position, department FROM users WHERE LOWER(user_id) = LOWER(?)';

    db.query(roleQuery, [req_user_id], (roleErr, roleResults) => {
        const viewer = roleResults?.[0];
        if (roleErr || !viewer) {
            return res.status(roleErr ? 500 : 401).json({ success: false, message: 'Unable to verify account access.' });
        }
        const isManagement = ['ceo', 'manager', 'supervisor', 'management'].includes(
            String(viewer.position || '').toLowerCase()
        );

        let leaveQuery = `SELECT * FROM \`leave\``;
        let disQuery = `SELECT * FROM \`disbursements\``;
        let travelQuery = `SELECT * FROM \`travel\``;
        let otQuery = `SELECT * FROM \`overtime\``;
        let resignationQuery = `SELECT * FROM \`resignations\``;
        // Scope salary metadata separately from the legacy management list.
        let salaryAdjustmentQuery = 'SELECT * FROM salary_adjustments';
        const salaryParams = [];
        if (salaryApproval.norm(viewer.position) !== 'ceo') {
            salaryAdjustmentQuery += ' WHERE LOWER(requested_by) = LOWER(?) OR LOWER(employee_id) = LOWER(?)';
            salaryParams.push(req_user_id, req_user_id);
            if (resignationApproval.isHOD(viewer) && salaryApproval.norm(viewer.department)) {
                salaryAdjustmentQuery += ` OR LOWER(COALESCE(NULLIF(TRIM(employee_department), ''), TRIM(department))) = ?`;
                salaryParams.push(salaryApproval.norm(viewer.department));
            }
        }
        let queryParams = [];

        if (!isManagement) {
            leaveQuery = `SELECT * FROM \`leave\` WHERE LOWER(\`Employee ID\`) = LOWER(?)`;
            disQuery = `SELECT * FROM \`disbursements\` WHERE LOWER(\`employee_id\`) = LOWER(?)`;
            travelQuery = `SELECT * FROM \`travel\` WHERE LOWER(\`employee_id\`) = LOWER(?)`;
            otQuery = `SELECT * FROM \`overtime\` WHERE LOWER(\`employee_id\`) = LOWER(?)`;
            resignationQuery = `SELECT * FROM \`resignations\`WHERE LOWER(\`requested_by\`) = LOWER(?)`;
            queryParams = [req_user_id];
        }

        db.query(leaveQuery, queryParams, (err, leaveResults) => {
            db.query(disQuery, queryParams, (err, disResults) => {
                db.query(travelQuery, queryParams, (err, travelResults) => {
                    db.query(otQuery, queryParams, (err, otResults) => {
                        db.query(resignationQuery, queryParams, (err, resignationResults) => {
                            db.query(
                                salaryAdjustmentQuery,
                                salaryParams,
                                (err, salaryAdjustmentResults) => {

                                    const combinedData = [];

                                    (leaveResults || []).forEach(row => {
                                        const rawDate = row['Created At'] || row['Start Date'] || 'ΓÇö';
                                        let formattedDate = 'ΓÇö';
                                        try { formattedDate = new Date(rawDate).toISOString().split('T')[0]; } catch (e) { }

                                        combinedData.push({
                                            id: row.id || row.ID || 0,
                                            employee_id: row['Employee ID'] || 'ΓÇö',
                                            employee_name: row['Employee Name'] || 'ΓÇö',
                                            request_type: 'Leave',
                                            details: row['Leave Type'] || 'Leave',
                                            start_date: row['Start Date'] || null,
                                            end_date: row['End Date'] || null,
                                            date_submitted: formattedDate,
                                            created_at: row['Created At'] || row['Start Date'] || null,
                                            last_reminder_sent: row.last_reminder_sent || null,
                                            amount: 'ΓÇö',
                                            status: (row['Status'] || 'Pending').trim()
                                        });
                                    });

                                    (disResults || []).forEach(row => {
                                        const rawDate = row['created_at'] || 'ΓÇö';
                                        let formattedDate = 'ΓÇö';
                                        try { formattedDate = new Date(rawDate).toISOString().split('T')[0]; } catch (e) { }

                                        combinedData.push({
                                            id: row.id || 0,
                                            employee_id: row['employee_id'] || 'ΓÇö',
                                            employee_name: row['employee_name'] || 'ΓÇö',
                                            request_type: 'Disbursement',
                                            details: 'Expense Claim',
                                            date_submitted: formattedDate,
                                            created_at: row['created_at'] || null,
                                            last_reminder_sent: row.last_reminder_sent || null,
                                            amount: `RM ${parseFloat(row['total_amount'] || 0).toFixed(2)}`,
                                            status: (row['status'] || 'Pending').trim()
                                        });
                                    });

                                    (travelResults || []).forEach(row => {
                                        const rawDate = row['created_at'] || 'ΓÇö';
                                        let formattedDate = 'ΓÇö';
                                        try { formattedDate = new Date(rawDate).toISOString().split('T')[0]; } catch (e) { }

                                        combinedData.push({
                                            id: row.id || 0,
                                            employee_id: row['employee_id'] || 'ΓÇö',
                                            employee_name: row['employee_name'] || 'ΓÇö',
                                            request_type: 'Travel',
                                            details: row['allowance_type'] || 'Travel Claim',
                                            date_submitted: formattedDate,
                                            created_at: row['created_at'] || null,
                                            last_reminder_sent: row.last_reminder_sent || null,
                                            amount: `RM ${parseFloat(row['total_amount'] || 0).toFixed(2)}`,
                                            status: (row['status'] || 'Pending').trim()
                                        });
                                    });

                                    (otResults || []).forEach(row => {
                                        const rawDate = row['created_at'] || 'ΓÇö';
                                        let formattedDate = 'ΓÇö';
                                        try { formattedDate = new Date(rawDate).toISOString().split('T')[0]; } catch (e) { }

                                        combinedData.push({
                                            id: row.id || 0,
                                            employee_id: row['employee_id'] || 'ΓÇö',
                                            employee_name: row['employee_name'] || 'ΓÇö',
                                            request_type: 'Overtime',
                                            details: `OT Claim (${row['period'] || '0 hrs'})`,
                                            date_submitted: formattedDate,
                                            created_at: row['created_at'] || null,
                                            last_reminder_sent: row.last_reminder_sent || null,
                                            amount: `RM ${parseFloat(row['total_claim'] || 0).toFixed(2)}`,
                                            status: (row['status'] || 'Pending').trim()
                                        });
                                    });

                                    (resignationResults || []).forEach(row => {
                                        const rawDate =
                                            row.created_at ||
                                            row.request_date ||
                                            'ΓÇö';

                                        let formattedDate = 'ΓÇö';

                                        try {
                                            formattedDate =
                                                new Date(rawDate)
                                                    .toISOString()
                                                    .split('T')[0];
                                        } catch (e) { }

                                        combinedData.push({
                                            id: row.id || 0,
                                            employee_id: row.employee_id || 'ΓÇö',
                                            employee_name: row.employee_name || 'ΓÇö',
                                            request_type: 'Resignation',
                                            details:
                                                `${row.employee_name || 'Employee'} Resignation`,
                                            date_submitted: formattedDate,
                                            created_at: row.created_at || null,
                                            last_reminder_sent:
                                                row.last_reminder_sent || null,
                                            amount: 'ΓÇö',
                                            status:
                                                (row.status || 'Pending').trim()
                                        });
                                    }); // <-- RESIGNATION HABIS DEKAT SINI


                                    (salaryAdjustmentResults || []).forEach(row => {
                                        const rawDate =
                                            row.created_at ||
                                            row.request_date ||
                                            'ΓÇö';

                                        let formattedDate = 'ΓÇö';

                                        try {
                                            formattedDate =
                                                new Date(rawDate)
                                                    .toISOString()
                                                    .split('T')[0];
                                        } catch (e) { }

                                        combinedData.push({
                                            id: row.id || 0,
                                            employee_id: row.employee_id || 'ΓÇö',
                                            employee_name: row.employee_name || 'ΓÇö',
                                            requested_by: row.requested_by || 'ΓÇö',
                                            requested_by_name: row.requested_by_name || 'ΓÇö',
                                            request_type: 'Salary Adjustment',
                                            details:
                                                row.adjustment_type ||
                                                'Salary Adjustment',
                                            date_submitted: formattedDate,
                                            created_at: row.created_at || null,
                                            last_reminder_sent:
                                                row.last_reminder_sent || null,
                                            amount:
                                                row.adjustment_amount != null
                                                    ? `RM ${parseFloat(row.adjustment_amount).toFixed(2)}`
                                                    : 'ΓÇö',
                                            status:
                                                (row.status || 'Pending').trim()
                                        });
                                    }); // <-- SALARY HABIS


                                    const jobTransferQuery = `
    SELECT id, employee_id, employee_name, transfer_type,
           created_at, status,
           DATE_FORMAT(created_at, '%Y-%m-%d') AS date_submitted
    FROM job_transfer_requests
    WHERE LOWER(employee_id) = LOWER(?)
`;

                                    db.query(jobTransferQuery, [req_user_id], async (jobErr, jobRows) => {
                                        if (jobErr) {
                                            console.error('My Requests Job Transfer error:', jobErr);
                                            return res.status(500).json({
                                                success: false,
                                                message: 'Failed to load Job Transfer requests.'
                                            });
                                        }

                                        try {
                                            const [hiringRows] = await db.promise().query(`
        SELECT
            h.id,
            h.requested_by AS employee_id,
            COALESCE(u.name, h.requested_by COLLATE utf8mb4_general_ci) AS employee_name,
            'Hiring Approval' AS request_type,
            'Candidate Assessment' AS details,
            DATE_FORMAT(h.created_at, '%Y-%m-%d') AS date_submitted,
            h.created_at,
            h.status,
            NULL AS amount,
            NULL AS last_reminder_sent
        FROM hiring_approvals h
        LEFT JOIN users u
            ON u.user_id = h.requested_by COLLATE utf8mb4_general_ci
        WHERE LOWER(h.requested_by) = LOWER(?)
    `, [req_user_id]);

                                            combinedData.push(...hiringRows);

                                        } catch (error) {
                                            console.error('My Requests Hiring Approval error:', error.code);

                                            return res.status(500).json({
                                                success: false,
                                                message: 'Failed to load Hiring Approval requests.'
                                            });
                                        }
                                        try {
                                            const [contractRows] = await db.promise().query(`
        SELECT
            c.id,
            c.employee_id,
            c.employee_name,
            'Contract Renewal' AS request_type,
            'Contract Renewal' AS details,
            DATE_FORMAT(c.created_at, '%Y-%m-%d') AS date_submitted,
            c.created_at,
            c.status,
            NULL AS amount,
            NULL AS last_reminder_sent
        FROM contract_renewals c
        WHERE LOWER(c.requested_by) = LOWER(?)
    `, [req_user_id]);

                                            combinedData.push(...contractRows);

                                        } catch (error) {
                                            console.error(
                                                'My Requests Contract Renewal error:',
                                                error.code
                                            );

                                            return res.status(500).json({
                                                success: false,
                                                message: 'Failed to load Contract Renewal requests.'
                                            });
                                        }
                                        try {
                                            const [payrollRows] = await db.promise().query(`
        SELECT
            p.id,
            p.employee_id,
            p.payee_name AS employee_name,
            p.requested_by,
            'Payroll Payment Request' AS request_type,
            p.payment_type AS details,
            DATE_FORMAT(p.created_at, '%Y-%m-%d') AS date_submitted,
            p.created_at,
            p.status,
            p.payment_status,
            CONCAT('RM ', FORMAT(p.gross_amount, 2)) AS amount,
            NULL AS last_reminder_sent
        FROM payroll_payment_requests p
        WHERE LOWER(p.requested_by) = LOWER(?)
    `, [req_user_id]);

                                            combinedData.push(...payrollRows);

                                        } catch (error) {
                                            console.error(
                                                'My Requests Payroll error:',
                                                error.code
                                            );

                                            return res.status(500).json({
                                                success: false,
                                                message: 'Failed to load Payroll requests.'
                                            });
                                        }
                                        try {
                                            const connection = db.promise();
                                            const [probationRows] = await connection.query(`
                                                SELECT p.id, p.employee_id, p.employee_name,
                                                    u.name AS requester_name, 'Probation Confirmation' AS request_type,
                                                    p.employee_name AS details, p.status, p.created_at,
                                                    DATE_FORMAT(p.created_at, '%Y-%m-%d') AS date_submitted,
                                                    NULL AS amount, NULL AS last_reminder_sent
                                                FROM probation_confirmations p
                                                LEFT JOIN users u ON u.user_id = p.requested_by
                                                WHERE p.requested_by = ?`, [req_user_id]);
                                            combinedData.push(...probationRows,
                                                ...await require('../utils/travel-loan').myRequests(connection, req_user_id),
                                                ...await require('../utils/recruitment-workflow').myRequests(connection, req_user_id),
                                                ...await require('../utils/manpower-outsourcing-workflow').myRequests(connection, req_user_id),
                                                ...await require('../utils/india-visa-workflow').myRequests(connection, req_user_id),
                                                ...await require('../utils/printing-production-workflow').myRequests(connection, req_user_id));
                                        } catch (error) {
                                            console.error('My Requests lookup failed:', error.code);
                                            return res.status(500).json({ success: false, message: 'Failed to load requests.' });
                                        }
                                        (jobRows || []).forEach(row => {
                                            combinedData.push({
                                                id: row.id,
                                                employee_id: row.employee_id,
                                                employee_name: row.employee_name,
                                                request_type: 'Job Transfer',
                                                details: ['Department', 'Position', 'Location'].includes(row.transfer_type)
                                                    ? row.transfer_type : 'Transfer Request',
                                                date_submitted: row.date_submitted || '—',
                                                created_at: row.created_at || null,
                                                last_reminder_sent: null,
                                                amount: '—',
                                                status: (row.status || 'Pending').trim()
                                            });
                                        });

                                        combinedData.sort((a, b) => {
                                            const timeA = Date.parse(a.created_at) || Date.parse(a.date_submitted) || 0;
                                            const timeB = Date.parse(b.created_at) || Date.parse(b.date_submitted) || 0;

                                            return timeB - timeA;
                                        });

                                        return res.json({ success: true, data: combinedData });
                                    });
                                });
                        });
                    });
                });
            });
        });
    });

})

router.post(
    '/api/submit-hiring-approval',
    requireHRAccess,
    upload.single('attachment'),
    (req, res) => {

        const {
            employee_name,
            hiring_type,
            employee_replaced_id,
            employment_type,
            employment_period,
            work_location,
            required_start_date,
            reason_for_hiring,
            job_description,
            key_responsibilities,
            minimum_qualification,
            required_skills,
            required_experience,
            salary_range,
            hiring_priority
        } = req.body;

        if (!employee_name || !hiring_type) {
            return res.status(400).json({
                success: false,
                message:
                    'Employee Name and Hiring type are required.'
            });
        }

        if (
            hiring_type === 'Replacement' &&
            !employee_replaced_id
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Employee being replaced is required for Replacement hiring type.'
            });
        }

        if (
            !employment_type ||
            !work_location ||
            !required_start_date ||
            !reason_for_hiring
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Please complete all Employment Information fields.'
            });
        }

        const PERIOD_REQUIRED_TYPES = [
            'Contract',
            'Intern',
            'Probation'
        ];

        if (
            PERIOD_REQUIRED_TYPES.includes(
                employment_type
            ) &&
            !employment_period
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Period is required for Contract, Intern, or Probation employment types.'
            });
        }

        if (
            !job_description ||
            !key_responsibilities ||
            !minimum_qualification ||
            !required_skills ||
            !required_experience
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Please complete all Job Requirement fields.'
            });
        }

        if (
            !salary_range ||
            !hiring_priority
        ) {
            return res.status(400).json({
                success: false,
                message:
                    'Please complete all Salary Info fields.'
            });
        }

        const requester =
            req.session.user;

        const requestDate =
            new Date()
                .toISOString()
                .split('T')[0];

        const attachment_path =
            req.file
                ? `uploads/${req.file.filename}`
                : null;

        const query = `
            INSERT INTO hiring_approvals
            (
                requested_by,
                request_date,
                department,

                employee_name,
                hiring_type,
                employee_replaced_id,

                employment_type,
                employment_period,
                work_location,
                required_start_date,

                reason_for_hiring,
                job_description,
                key_responsibilities,

                minimum_qualification,
                required_skills,
                required_experience,

                salary_range,
                hiring_priority,

                supporting_document,
                status,
                created_at
            )
            VALUES (
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?,
                ?,
                'Pending',
                NOW()
            )
        `;

        db.query(
            query,
            [
                requester.user_id,
                requestDate,
                requester.department,

                safeVal(employee_name, 100),
                safeVal(hiring_type, 50),
                safeVal(employee_replaced_id, 50),

                safeVal(employment_type, 50),
                safeVal(employment_period, 50),
                safeVal(work_location, 150),
                safeVal(required_start_date, 20),

                safeVal(reason_for_hiring, 0),
                safeVal(job_description, 0),
                safeVal(key_responsibilities, 0),

                safeVal(minimum_qualification, 255),
                safeVal(required_skills, 0),
                safeVal(required_experience, 0),

                safeVal(salary_range, 100),
                safeVal(hiring_priority, 20),

                attachment_path
            ],
            (err, result) => {

                if (err) {
                    console.error(
                        'Hiring Approval SQL Error:',
                        err
                    );

                    return res.status(500).json({
                        success: false,
                        message:
                            'Database Error: ' +
                            err.message
                    });
                }

                return res.json({
                    success: true,
                    message:
                        'Hiring approval form submitted successfully!',
                    id: result.insertId
                });
            }
        );
    }
);

module.exports = router;