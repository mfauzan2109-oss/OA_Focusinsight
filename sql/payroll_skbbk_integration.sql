-- Extend statutory contribution support for SKBBK.

ALTER TABLE payroll_contribution_rates
MODIFY COLUMN contribution_type
ENUM('EPF','SOCSO','EIS','SKBBK') NOT NULL;

-- NULL means participation has not been verified.

SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'employee_payroll_profiles'
      AND COLUMN_NAME = 'skbbk_eligible'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE employee_payroll_profiles ADD COLUMN skbbk_eligible TINYINT(1) DEFAULT NULL AFTER eis_eligible',
    'SELECT ''SKBBK column already exists'' AS migration_status'
);

PREPARE migration_stmt FROM @migration_sql;
EXECUTE migration_stmt;
DEALLOCATE PREPARE migration_stmt;