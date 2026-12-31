-- Employee payroll profile foundation

SET @has_dob = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND COLUMN_NAME = 'date_of_birth'
);

SET @ddl = IF(
    @has_dob = 0,
    'ALTER TABLE users ADD COLUMN date_of_birth DATE DEFAULT NULL',
    'SELECT 1'
);

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS employee_payroll_profiles (
    user_id VARCHAR(20) NOT NULL,
    is_permanent_resident TINYINT(1) DEFAULT NULL,
    epf_category VARCHAR(50) DEFAULT NULL,
    socso_category VARCHAR(50) DEFAULT NULL,
    eis_eligible TINYINT(1) DEFAULT NULL,
    tax_residency ENUM('Resident','Non-Resident') DEFAULT NULL,
    verified_at DATETIME DEFAULT NULL,
    verified_by VARCHAR(20) DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (user_id),

    CONSTRAINT fk_payroll_profile_user
        FOREIGN KEY (user_id)
        REFERENCES users(user_id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;