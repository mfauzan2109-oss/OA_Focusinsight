CREATE TABLE IF NOT EXISTS payroll_tp3_records (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id VARCHAR(20) NOT NULL,
    assessment_year SMALLINT UNSIGNED NOT NULL,

    previous_employer_name VARCHAR(255) NOT NULL,
    previous_employer_tin VARCHAR(50) DEFAULT NULL,
    employment_start_date DATE NOT NULL,
    employment_end_date DATE NOT NULL,

    taxable_remuneration DECIMAL(12,2) NOT NULL DEFAULT 0,
    exempt_remuneration DECIMAL(12,2) NOT NULL DEFAULT 0,
    employee_epf DECIMAL(12,2) NOT NULL DEFAULT 0,
    pcb_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
    zakat_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
    departure_levy DECIMAL(12,2) NOT NULL DEFAULT 0,

    optional_reliefs JSON NOT NULL,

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

    UNIQUE KEY uq_tp3_submission (
        employee_id,
        submission_key
    ),

    KEY idx_tp3_employee_year (
        employee_id,
        assessment_year,
        status
    ),

    CONSTRAINT fk_tp3_tax_profile
        FOREIGN KEY (employee_id, assessment_year)
        REFERENCES employee_tax_profiles (
            user_id,
            assessment_year
        )
        ON DELETE RESTRICT
        ON UPDATE CASCADE,

    CONSTRAINT chk_tp3_employment_dates
        CHECK (
            employment_start_date <= employment_end_date
        ),

    CONSTRAINT chk_tp3_amounts
        CHECK (
            taxable_remuneration >= 0
            AND exempt_remuneration >= 0
            AND employee_epf >= 0
            AND pcb_paid >= 0
            AND zakat_paid >= 0
            AND departure_levy >= 0
        ),

    CONSTRAINT chk_tp3_relief_json
        CHECK (
            JSON_TYPE(optional_reliefs) = 'OBJECT'
        ),

    CONSTRAINT chk_tp3_verification
        CHECK (
            (
                status = 'Pending'
                AND verified_by IS NULL
                AND verified_at IS NULL
            )
            OR
            (
                status IN ('Approved', 'Rejected')
                AND verified_by IS NOT NULL
                AND verified_at IS NOT NULL
            )
        )

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;