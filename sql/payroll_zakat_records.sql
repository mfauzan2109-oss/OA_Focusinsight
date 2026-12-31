CREATE TABLE IF NOT EXISTS payroll_zakat_records (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id VARCHAR(20) NOT NULL,
    assessment_year SMALLINT UNSIGNED NOT NULL,
    deduction_month TINYINT UNSIGNED NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    receipt_reference VARCHAR(255) NOT NULL,
    verified_by VARCHAR(20) NOT NULL,
    verified_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_zakat_receipt (
        employee_id,
        assessment_year,
        receipt_reference
    ),

    KEY idx_zakat_employee_period (
        employee_id,
        assessment_year,
        deduction_month
    ),

    CONSTRAINT fk_zakat_tax_profile
        FOREIGN KEY (employee_id, assessment_year)
        REFERENCES employee_tax_profiles (
            user_id, assessment_year
        )
        ON DELETE RESTRICT
        ON UPDATE CASCADE,

    CONSTRAINT chk_zakat_month
        CHECK (deduction_month BETWEEN 1 AND 12),

    CONSTRAINT chk_zakat_amount
        CHECK (amount > 0)

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;