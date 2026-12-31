CREATE TABLE IF NOT EXISTS payroll_contribution_rates (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    contribution_type ENUM('EPF','SOCSO','EIS') NOT NULL,
    employee_category VARCHAR(50) NOT NULL,

    wage_from DECIMAL(12,2) NOT NULL,
    wage_to DECIMAL(12,2) DEFAULT NULL,

    calculation_method ENUM('Fixed','Percentage') NOT NULL,

    employee_amount DECIMAL(12,2) DEFAULT NULL,
    employer_amount DECIMAL(12,2) DEFAULT NULL,

    employee_rate DECIMAL(9,6) DEFAULT NULL,
    employer_rate DECIMAL(9,6) DEFAULT NULL,

    effective_from DATE NOT NULL,
    effective_to DATE DEFAULT NULL,

    source_reference VARCHAR(500) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_contribution_bracket (
        contribution_type,
        employee_category,
        effective_from,
        wage_from
    ),

    CONSTRAINT chk_contribution_wage
        CHECK (
            wage_from >= 0
            AND (wage_to IS NULL OR wage_to >= wage_from)
        ),

    CONSTRAINT chk_contribution_dates
        CHECK (
            effective_to IS NULL
            OR effective_to >= effective_from
        ),

    CONSTRAINT chk_contribution_values
        CHECK (
            (
                calculation_method = 'Fixed'
                AND employee_amount IS NOT NULL
                AND employer_amount IS NOT NULL
                AND employee_amount >= 0
                AND employer_amount >= 0
                AND employee_rate IS NULL
                AND employer_rate IS NULL
            )
            OR
            (
                calculation_method = 'Percentage'
                AND employee_rate IS NOT NULL
                AND employer_rate IS NOT NULL
                AND employee_rate BETWEEN 0 AND 1
                AND employer_rate BETWEEN 0 AND 1
                AND employee_amount IS NULL
                AND employer_amount IS NULL
            )
        )

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;