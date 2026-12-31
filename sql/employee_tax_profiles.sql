CREATE TABLE IF NOT EXISTS employee_tax_profiles (
    user_id VARCHAR(20) NOT NULL,
    assessment_year SMALLINT UNSIGNED NOT NULL,

    tax_scheme ENUM(
        'Standard',
        'REP',
        'KnowledgeWorker',
        'C-Suite'
    ) DEFAULT NULL,

    employee_category TINYINT UNSIGNED DEFAULT NULL,
    spouse_relief_eligible TINYINT UNSIGNED DEFAULT NULL,
    employee_disabled TINYINT UNSIGNED DEFAULT NULL,
    spouse_disabled TINYINT UNSIGNED DEFAULT NULL,
    qualifying_child_units DECIMAL(6,2) DEFAULT NULL,

    verified_at DATETIME DEFAULT NULL,
    verified_by VARCHAR(20) DEFAULT NULL,

    created_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (user_id, assessment_year),

    CONSTRAINT fk_employee_tax_profile_user
        FOREIGN KEY (user_id)
        REFERENCES users(user_id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE,

    CONSTRAINT chk_tax_profile_year
        CHECK (assessment_year BETWEEN 2000 AND 2100),

    CONSTRAINT chk_tax_profile_category
        CHECK (employee_category IN (1, 2, 3)),

    CONSTRAINT chk_tax_profile_spouse
        CHECK (spouse_relief_eligible IN (0, 1)),

    CONSTRAINT chk_tax_profile_employee_disabled
        CHECK (employee_disabled IN (0, 1)),

    CONSTRAINT chk_tax_profile_spouse_disabled
        CHECK (spouse_disabled IN (0, 1)),

    CONSTRAINT chk_tax_profile_child_units
        CHECK (qualifying_child_units >= 0),

    CONSTRAINT chk_tax_profile_verification
        CHECK (
            (verified_at IS NULL AND verified_by IS NULL)
            OR
            (verified_at IS NOT NULL AND verified_by IS NOT NULL)
        )

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;