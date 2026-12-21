# FocusInsight OA Database Setup

## Quick start for a new local database

Use MySQL 8 or MariaDB and install the project dependencies first
(`npm.cmd ci` in Windows PowerShell). Check `DB_HOST`, `DB_USER` and
`DB_PASSWORD` in the environment or the project's `.env` file. The installer
defaults to localhost, root and an empty password. The account needs permission
to create a database and its tables.

From the project root, run this command once with a new database name.

```powershell
node database/setup.js portal_oa_test
```

Append `--demo` to the command to include step 6 for local testing. Keep
outgoing email disabled when using demo accounts. The installer ignores
`DB_NAME`, refuses an existing database and leaves the SQL files unchanged.
If an import fails, the new database may be incomplete. Fix the cause and
retry with a different name.

To use the new database with the app, set `$env:DB_NAME = 'portal_oa_test'`
in PowerShell before running `node server.js`. Use the same credentials for
both commands. The installer has already run steps 1–5.

## Manual alternative

Only use the manual steps below on an instance with no existing `portal_oa`.
The base and demo scripts explicitly select `portal_oa`. Run each file once
in the order shown with that database selected. Step 6 is optional.

For an existing installation, see **Existing databases** below. Some workflow
scripts replace workflow settings and demo scripts update existing rows.

## 1. Base schema (fresh database only)

1. `database/base_schema.sql` creates the shared tables and the request tables
   for leave, travel, overtime, disbursements (including `disbursement_items`)
   and legacy loans.

## 2. Feature tables with no dependencies

- `sql/announcements.sql`
- `sql/contract_renewals.sql`
- `sql/hiring_approvals.sql`
- `sql/india_visa_applications.sql`
- `sql/job_transfer_requests.sql`
- `sql/leave_balances.sql`
- `sql/manpower_outsourcing_requests.sql`
- `sql/payroll_payment_requests.sql`
- `sql/printing_production_requests.sql`
- `sql/probation_confirmations.sql`
- `sql/recruitment_requests.sql`
- `sql/resignations.sql`
- `sql/salary_adjustments.sql`

## 3. Feature tables that depend on step 2 or step 1

- `sql/job_transfer_approval_steps.sql` — needs `job_transfer_requests`
- `sql/manpower_outsourcing_positions.sql` — needs `manpower_outsourcing_requests`
- `sql/recruitment_positions.sql` — needs `recruitment_requests`
- `sql/leave_date_entries.sql` — needs `leave` (from `base_schema.sql`)

## 4. Additional columns for a new installation

- `sql/leave_date_entries_migration.sql` adds `Date Entries` to `leave`.
- `sql/salary_adjustments_next_position.sql` adds `next_position` to `salary_adjustments`.

## 5. Workflow tables (approval/CC/notification)

The approval queue still reads the loan tables even though the Loan cards have been removed.

- `database/p1_leave_travel_workflow.sql` — needs `leave`, `travel`
- `database/p1_overtime_workflow.sql` — needs `overtime`
- `database/p1_disbursement_workflow.sql` — needs `disbursements`
- `database/p1_loan_workflow.sql` — needs `loans`
- `database/p1_probation_workflow.sql` — needs `probation_confirmations`
- `database/p1_resignation_workflow.sql` — needs `resignations`
- `database/p1_salary_adjustment_workflow.sql` — needs `salary_adjustments`

## 6. Demo/testing data (optional)

Only needed for local demo data, never on a shared or live database:

1. `database/demo_seed.sql`
2. `sql/demo_leave_balances.sql` — needs `leave_balances` (step 2)
3. `database/demo_cc_seed.sql` — needs the workflow tables from step 5

## Existing databases

Apply only the missing changes after checking the table definition with
`SHOW CREATE TABLE`. Fresh installs already include the columns below.

- `sql/profile_picture.sql` adds `users.profile_picture`.
- `sql/hiring_approvals_migration.sql` adds `hiring_approvals.employment_period`.
- `sql/probation_assessment_migration.sql` adds the probation assessment fields.
- `sql/resignations_migration.sql` adds `requested_by_name` and `requester_position`.
- `sql/loan_remove_repayment_salary.sql` removes two obsolete loan columns and
  applies only to older installations that still have both columns.

If the approval queue reports a missing `r.last_reminder_sent`, check
`SHOW COLUMNS FROM resignations LIKE 'last_reminder_sent'`. Only if this
returns no rows, run the following once in the affected database.

```sql
ALTER TABLE resignations ADD COLUMN last_reminder_sent TIMESTAMP NULL DEFAULT NULL;
```
