# FocusInsight OA database installation

Use MySQL 8 with InnoDB. Run the MySQL command-line client from the repository root. The client resolves SOURCE paths relative to that directory. Use a dedicated database account and a new schema name. Passwords are prompted interactively.

## Fresh installation using Node

From the repository root run `node database/setup.js oa_fresh` with the MySQL connection settings in your environment. This command reads `database/install.sql`, creates only a new database and refuses the live database name. Use `--demo` only for disposable development data.

## Fresh installation in PowerShell

~~~powershell
$mysql = 'C:\Program Files\Ampps\mysql\bin\mysql.exe'
& $mysql -u root -p -e "CREATE DATABASE oa_fresh CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci"
if ($LASTEXITCODE -ne 0) { throw 'Choose a new database name or review the error.' }
& $mysql -u root -p --default-character-set=utf8mb4 oa_fresh -e "source database/install.sql"
if ($LASTEXITCODE -ne 0) { throw 'Check the first SQL error before continuing.' }
& $mysql -u root -p oa_fresh -e "SELECT DATABASE(), COUNT(*) AS tables_created FROM information_schema.tables WHERE table_schema=DATABASE(); SELECT COUNT(*) AS foreign_keys FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE(); SELECT workflow_type, COUNT(*) AS steps FROM workflows GROUP BY workflow_type;"
~~~

The configured workflows have five Hiring Approval steps, five Resignation steps and four Salary Adjustment steps. Other workflows use their application-defined routes. A new schema contains no users, leave balances, request records or environment-specific CC recipients. Configure accounts and CC recipients separately before using the application. Travel Loan uses the loans table with a separate project record and approval steps. Personal Loan remains disabled.

## Execution order

The authoritative list is [install.sql](install.sql). Do not run the directories alphabetically.

1. Create shared tables and the Leave, Travel, Overtime and Disbursement parents, followed by Disbursement items and Travel Loan tables. The additive `sql/travel_disbursement_details.sql` script stores project and flight fields and private expense documents.
2. Create independent feature tables including Probation, Salary Adjustment, Resignation, Job Transfer, Hiring, Contract Renewal, Payroll, Printing, Recruitment, Manpower, Visa, leave balances and announcements.
3. Create Job Transfer approval steps, then run `sql/job_transfer_integration.sql` for the employee location, HR application audit fields, CC recipients and notifications. Create Leave entries, Manpower positions and Recruitment positions after their parents.
4. Apply the following additive migrations in order. These scripts add missing columns, related tables and workflow records. The Payroll integration and processing scripts run directly after the Payroll parent table.
   - `sql/profile_picture.sql`
   - `sql/recruitment_positions_migration.sql`
   - `sql/recruitment_integration.sql`
   - `sql/leave_date_entries_migration.sql`
   - `sql/hiring_approvals_migration.sql`
   - `sql/hiring_approval_integration.sql`
   - `sql/contract_renewal_integration.sql`
   - `sql/contract_renewal_active.sql`
   - `sql/probation_assessment_migration.sql`
   - `sql/resignations_migration.sql`
   - `sql/salary_adjustments_next_position.sql`
   - `sql/overtime_break_minutes.sql` adds the daily rows for multi-day claims. Historical claims remain readable.

5. Create approval steps, CC recipients and notifications for Disbursement, Leave and Travel, Overtime, Probation, Resignation and Salary Adjustment. Seed each configurable workflow only when that workflow type is absent.

## Upgrading an existing installation

Back up the database and test on a restored copy first. Substitute its name for oa_upgrade_copy below. Run one installer at a time. MySQL DDL commits implicitly. If a statement fails, resolve the cause and rerun the installer without --force.

~~~powershell
& $mysql -u root -p --default-character-set=utf8mb4 oa_upgrade_copy -e "source database/install.sql"
~~~

The installer uses the selected database throughout. It leaves existing rows, historical Loan tables and custom workflow definitions intact. It does not backfill missing values, replace existing column types, rebuild indexes on existing tables or repair partial workflow definitions outside Hiring Approval. Review incompatible legacy schemas and incomplete workflows separately. The Recruitment handler expects the original position_title column and the additional legacy fields from the migration. Apply the installer before deploying that handler.

## Hiring Approval

Run the installer before starting the updated server. On an otherwise current installation with the parent tables in place, source `sql/hiring_approvals_migration.sql` followed by `sql/hiring_approval_integration.sql`. Rerun the latter even if the original candidate columns already exist. It adds a nullable form submission key with a unique index per requester, fills absent steps and leaves existing decisions and legacy requests intact. Verify five steps in order for the hiring department HOD, VGM, CEO, Chairman and HR Specialist. An incompatible existing role needs manual review.

Populate `hiring_approval_cc_recipients(user_id)` with confirmed account IDs only. No default recipients are included. CC grants no assessment access. The form supplies one submission key per page load. API clients should reuse the same 32-character lowercase hex key when retrying a submission. A duplicate returns HTTP 409.

### Hiring decisions before deployment

- Confirm whether an initiating HR Specialist may also give final approval. This is currently allowed. If separation is required, designate another eligible final reviewer.
- Confirm whether all HR and Human Resources department members should retain submission and assessment access. CC membership alone grants neither permission.
- Confirm duplicate handling across reloads and independent API submissions. Requests without a key or with different keys remain separate.
- Confirm the designated HR and Admin account IDs and the IT recipient before populating the CC table.
- Verify live SMTP configuration and delivery with approved recipients. Testing used local capture only. Delivery failures are logged after commit without automatic retries.

## Job Transfer

Run `SOURCE sql/job_transfer_integration.sql;` on existing schemas with the Job Transfer request and approval tables before deploying this change. It does not backfill past transfers. Review existing approved transfers before using the HR action. Populate `job_transfer_cc_recipients(user_id)` with the designated HR and Admin accounts only. No recipients are seeded. A CC notification does not grant request access. Configure SMTP for email delivery. In-app notifications persist independently of mail delivery.

## Optional local demo

Only on an isolated test database, after installation, run these commands in the MySQL client from the repository root. The demo includes known test passwords and fixed 2026 leave balances. Never load it on shared or production systems.

~~~sql
SOURCE database/demo_seed.sql;
SOURCE sql/demo_leave_balances.sql;
SOURCE database/demo_cc_seed.sql;
~~~
