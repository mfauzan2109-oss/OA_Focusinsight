# FocusInsight OA Database Setup

Use this list to check dependencies before running setup scripts. Review
existing columns before applying any migration. Some scripts add columns
already present in the table definitions.

**Fresh installation is incomplete.** The base schema lacks `travel`,
`disbursements`, `disbursement_items` and `overtime`. Verify these parent
tables and `resignations.last_reminder_sent` before testing the workflows.
Review the remaining schema gaps separately.

## 1. Base schema (fresh database only)

1. `database/base_schema.sql` creates `departments`, `users`, `workflows`,
   `system_config` and `leave`. Skip it on databases with existing data.

## 2. Feature tables with no dependencies

Run in any order:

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

Run after their parent table exists:

- `sql/job_transfer_approval_steps.sql` — needs `job_transfer_requests`
- `sql/manpower_outsourcing_positions.sql` — needs `manpower_outsourcing_requests`
- `sql/recruitment_positions.sql` — needs `recruitment_requests`
- `sql/leave_date_entries.sql` — needs `leave` (from `base_schema.sql`)
- `sql/profile_picture.sql` — adds a column to `users` (from `base_schema.sql`)

## 4. Migrations on existing tables

These `ALTER TABLE` a table created above. Several are **run-once**: a
second run fails with "Duplicate column name", which just means it's
already applied.

- `sql/leave_date_entries_migration.sql` — adds `Date Entries` to `leave`
- `sql/hiring_approvals_migration.sql` — adds `employment_period` to `hiring_approvals` (run-once)
- `sql/probation_assessment_migration.sql` — adds assessment columns to `probation_confirmations` (run-once)
- `sql/resignations_migration.sql` — adds `requested_by_name`, `requester_position` to `resignations`
- `sql/salary_adjustments_next_position.sql` — adds `next_position` to `salary_adjustments`
- `sql/overtime_break_minutes.sql` requires the `overtime` table.

## 5. Workflow tables (approval/CC/notification)

Each needs its base table from step 1 or step 2 to already exist:

- `database/p1_leave_travel_workflow.sql` — needs `leave`, `travel`
- `database/p1_overtime_workflow.sql` — needs `overtime`
- `database/p1_disbursement_workflow.sql` — needs `disbursements`
- `database/p1_probation_workflow.sql` — needs `probation_confirmations`
- `database/p1_resignation_workflow.sql` — needs `resignations`
- `database/p1_salary_adjustment_workflow.sql` — needs `salary_adjustments`

## 6. Demo/testing data (optional)

Only needed for local demo data, never on a shared or live database:

1. `database/demo_seed.sql`
2. `sql/demo_leave_balances.sql` — needs `leave_balances` (step 2)
3. `database/demo_cc_seed.sql` — needs the workflow tables from step 5

## Notes

- Loan is retired. Fresh installs omit it. Keep all existing Loan tables,
  records and historical reports intact. No database action is required for retirement.
- Do not import a full development database dump into another developer's
  database unless you intentionally want its test requests, approval
  history, and notifications.
- Demo credentials in `demo_seed.sql` are for local testing only.
- **Keep this file in sync.** When a new `.sql` file is added under `sql/`
  or `database/`, add it here in the right section before merging, so the
  next person (or your own future self) doesn't hit a missing-table error
  the way this list used to cause.
