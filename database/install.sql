-- Run from the repository root using the MySQL client with a selected database.

-- Core
SOURCE database/base_schema.sql;
SOURCE sql/travel_disbursement_details.sql;
SOURCE database/travel_loan_schema.sql;
SOURCE database/p1_loan_workflow.sql;

-- Feature tables
SOURCE sql/announcements.sql;
SOURCE sql/contract_renewals.sql;
SOURCE sql/hiring_approvals.sql;
SOURCE sql/india_visa_applications.sql;
SOURCE sql/india_visa_integration.sql;
SOURCE sql/job_transfer_requests.sql;
SOURCE sql/leave_balances.sql;
SOURCE sql/manpower_outsourcing_requests.sql;
SOURCE sql/payroll_payment_requests.sql;
SOURCE sql/payroll_payment_integration.sql;
SOURCE sql/payroll_payment_processing.sql;
SOURCE sql/payroll_employee_profiles.sql;
SOURCE sql/employee_tax_profiles.sql;
SOURCE sql/payroll_tp1_claims.sql;
SOURCE sql/payroll_tp3_records.sql;
SOURCE sql/payroll_zakat_records.sql;
SOURCE sql/payroll_monthly_records.sql;
SOURCE sql/payroll_monthly_index.sql;
SOURCE sql/payroll_classification.sql;
SOURCE sql/payroll_calculation_snapshots.sql;
SOURCE sql/payroll_contribution_rates.sql;
SOURCE sql/payroll_skbbk_integration.sql;
SOURCE sql/payroll_epf_rates_2025_10.sql;
SOURCE sql/payroll_socso_rates.sql;
SOURCE sql/payroll_eis_rates.sql;
SOURCE sql/payroll_skbbk_rates.sql;
SOURCE sql/printing_production_requests.sql;
SOURCE sql/printing_production_integration.sql;
SOURCE sql/printing_production_completion.sql;
SOURCE sql/probation_confirmations.sql;
SOURCE sql/recruitment_requests.sql;
SOURCE sql/resignations.sql;
SOURCE sql/salary_adjustments.sql;

-- Dependent tables
SOURCE sql/job_transfer_approval_steps.sql;
SOURCE sql/job_transfer_integration.sql;
SOURCE sql/leave_date_entries.sql;
SOURCE sql/manpower_outsourcing_positions.sql;
SOURCE sql/manpower_outsourcing_integration.sql;
SOURCE sql/recruitment_positions.sql;

-- Additive upgrades
SOURCE sql/profile_picture.sql;
SOURCE sql/recruitment_positions_migration.sql;
SOURCE sql/recruitment_integration.sql;
SOURCE sql/leave_date_entries_migration.sql;
SOURCE sql/hiring_approvals_migration.sql;
SOURCE sql/hiring_approval_integration.sql;
SOURCE sql/contract_renewal_integration.sql;
SOURCE sql/contract_renewal_active.sql;
SOURCE sql/probation_assessment_migration.sql;
SOURCE sql/resignations_migration.sql;
SOURCE sql/salary_adjustments_next_position.sql;
SOURCE sql/overtime_break_minutes.sql;
SOURCE sql/overtime_pm_assignment.sql;
SOURCE sql/first_approver_pm_assignment.sql;

-- Approval workflows
SOURCE database/p1_disbursement_workflow.sql;
SOURCE database/p1_leave_travel_workflow.sql;
SOURCE database/p1_overtime_workflow.sql;
SOURCE database/p1_probation_workflow.sql;
SOURCE database/p1_resignation_workflow.sql;
SOURCE database/p1_salary_adjustment_workflow.sql;

-- Payroll overtime source tracking
SOURCE sql/payroll_overtime_sources.sql;

SOURCE sql/public_holidays.sql;
