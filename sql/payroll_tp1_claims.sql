CREATE TABLE IF NOT EXISTS payroll_tp1_claims (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id VARCHAR(20) NOT NULL,
    assessment_year SMALLINT UNSIGNED NOT NULL,
    deduction_month TINYINT UNSIGNED NOT NULL,
    category_code VARCHAR(10) NOT NULL,
    claimed_amount DECIMAL(12,2) NOT NULL,
    approved_amount DECIMAL(12,2) DEFAULT NULL,
    form_reference VARCHAR(255) NOT NULL,
    submission_key CHAR(32) NOT NULL,
    status ENUM(
        'Pending',
        'Approved',
        'Rejected'
    ) NOT NULL DEFAULT 'Pending',
    verified_by VARCHAR(20) DEFAULT NULL,
    verified_at DATETIME DEFAULT NULL,
    verification_remarks VARCHAR(1000) DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_tp1_submission (
        employee_id,
        submission_key
    ),

    KEY idx_tp1_employee_year_month (
        employee_id,
        assessment_year,
        deduction_month,
        status
    ),

    CONSTRAINT fk_tp1_tax_profile
        FOREIGN KEY (employee_id, assessment_year)
        REFERENCES employee_tax_profiles (
            user_id,
            assessment_year
        )
        ON DELETE RESTRICT
        ON UPDATE CASCADE,

    CONSTRAINT chk_tp1_month
        CHECK (deduction_month BETWEEN 1 AND 12),

    CONSTRAINT chk_tp1_claimed_amount
        CHECK (claimed_amount > 0),

    CONSTRAINT chk_tp1_approved_amount
        CHECK (
            approved_amount IS NULL
            OR (
                approved_amount >= 0
                AND approved_amount <= claimed_amount
            )
        ),

    CONSTRAINT chk_tp1_review_status
        CHECK (
            (
                status = 'Pending'
                AND approved_amount IS NULL
                AND verified_by IS NULL
                AND verified_at IS NULL
            )
            OR
            (
                status = 'Approved'
                AND approved_amount IS NOT NULL
                AND approved_amount > 0
                AND verified_by IS NOT NULL
                AND verified_at IS NOT NULL
            )
            OR
            (
                status = 'Rejected'
                AND approved_amount IS NOT NULL
                AND approved_amount = 0
                AND verified_by IS NOT NULL
                AND verified_at IS NOT NULL
            )
        )

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;