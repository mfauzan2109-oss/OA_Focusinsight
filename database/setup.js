const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const root = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });

// Keep the import order in sync with DATABASE_SETUP.md. Legacy migrations
// are for existing installations and must stay out of a fresh import.
const schema = [
    'database/base_schema.sql',
    'sql/announcements.sql',
    'sql/contract_renewals.sql',
    'sql/hiring_approvals.sql',
    'sql/india_visa_applications.sql',
    'sql/job_transfer_requests.sql',
    'sql/leave_balances.sql',
    'sql/manpower_outsourcing_requests.sql',
    'sql/payroll_payment_requests.sql',
    'sql/printing_production_requests.sql',
    'sql/probation_confirmations.sql',
    'sql/recruitment_requests.sql',
    'sql/resignations.sql',
    'sql/salary_adjustments.sql',
    'sql/job_transfer_approval_steps.sql',
    'sql/manpower_outsourcing_positions.sql',
    'sql/recruitment_positions.sql',
    'sql/leave_date_entries.sql',
    'sql/leave_date_entries_migration.sql',
    'sql/salary_adjustments_next_position.sql',
    'database/p1_leave_travel_workflow.sql',
    'database/p1_overtime_workflow.sql',
    'database/p1_disbursement_workflow.sql',
    'database/p1_loan_workflow.sql',
    'database/p1_probation_workflow.sql',
    'database/p1_resignation_workflow.sql',
    'database/p1_salary_adjustment_workflow.sql',
];
const demo = [
    'database/demo_seed.sql',
    'sql/demo_leave_balances.sql',
    'database/demo_cc_seed.sql',
];

function readScript(file) {
    // The manual imports select portal_oa. Only the installer should select
    // a database here, even when a local portal_oa already exists.
    const sql = fs.readFileSync(path.join(root, file), 'utf8')
        .replace(/^CREATE DATABASE IF NOT EXISTS `portal_oa`\s+CHARACTER SET utf8mb4\s+COLLATE utf8mb4_general_ci;/im, '')
        .replace(/^USE `portal_oa`;/gim, '');
    if (/^\s*(USE\s|(?:CREATE|DROP|ALTER)\s+(?:DATABASE|SCHEMA)\s)|`portal_oa`\s*\./im.test(sql)) {
        throw new Error('Unexpected database selection in ' + file);
    }
    return { file, sql };
}

async function setup(args) {
    const [name, flag] = args;
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name || '') ||
        args.length > 2 || (flag !== undefined && flag !== '--demo')) {
        throw new Error('Usage: node database/setup.js NEW_DATABASE [--demo]');
    }

    const scripts = (flag ? schema.concat(demo) : schema).map(readScript);
    const db = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        multipleStatements: true
    });
    try {
        // No IF NOT EXISTS. A second attempt must fail before any imports.
        await db.query('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci', [name]);
        await db.query('USE ??', [name]);
        for (const { file, sql } of scripts) {
            try {
                await db.query(sql);
            } catch (err) {
                throw new Error(file + ' failed (' + err.code + '). ' + name +
                    ' may be incomplete. Check the error and retry with a new name.');
            }
        }
        const [tables] = await db.query('SHOW TABLES');
        console.log('Created ' + name + ' with ' + tables.length + ' tables.' +
            (flag ? ' Demo data included.' : ''));
    } finally {
        await db.end();
    }
}

setup(process.argv.slice(2)).catch(err => {
    console.error(err.code === 'ER_DB_CREATE_EXISTS'
        ? 'That database already exists. No changes made.'
        : err.message);
    process.exitCode = 1;
});
