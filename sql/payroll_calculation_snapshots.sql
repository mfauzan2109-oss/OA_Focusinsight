CREATE TABLE IF NOT EXISTS payroll_calculation_snapshots (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    monthly_record_id BIGINT UNSIGNED NOT NULL,
    payroll_payment_id INT NOT NULL,
    calculation_version INT UNSIGNED NOT NULL,

    gross_amount DECIMAL(12,2) NOT NULL,

    epf_eligible_wages DECIMAL(12,2) NOT NULL,
    socso_eligible_wages DECIMAL(12,2) NOT NULL,
    eis_eligible_wages DECIMAL(12,2) NOT NULL,
    taxable_wages DECIMAL(12,2) NOT NULL,

    epf_employee DECIMAL(12,2) NOT NULL,
    epf_employer DECIMAL(12,2) NOT NULL,
    socso_employee DECIMAL(12,2) NOT NULL,
    socso_employer DECIMAL(12,2) NOT NULL,
    eis_employee DECIMAL(12,2) NOT NULL,
    eis_employer DECIMAL(12,2) NOT NULL,

    pcb_amount DECIMAL(12,2) NOT NULL,
    net_pay DECIMAL(12,2) NOT NULL,

    calculation_details JSON NOT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_payroll_month_version (
        monthly_record_id,
        calculation_version
    ),

    KEY idx_payroll_snapshot_request (
        payroll_payment_id
    ),

    CONSTRAINT fk_payroll_snapshot_month
        FOREIGN KEY (monthly_record_id)
        REFERENCES payroll_monthly_records(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_payroll_snapshot_request
        FOREIGN KEY (payroll_payment_id)
        REFERENCES payroll_payment_requests(id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_payroll_snapshot_version
        CHECK (calculation_version > 0),

    CONSTRAINT chk_payroll_snapshot_wages
        CHECK (
            gross_amount >= 0
            AND epf_eligible_wages >= 0
            AND socso_eligible_wages >= 0
            AND eis_eligible_wages >= 0
            AND taxable_wages >= 0
        )

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;