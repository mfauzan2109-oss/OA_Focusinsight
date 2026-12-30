-- Payroll payment processing audit fields

SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'paid_by'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN paid_by VARCHAR(20) DEFAULT NULL',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @migration_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'paid_at'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN paid_at DATETIME DEFAULT NULL',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @migration_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'actual_payment_date'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN actual_payment_date DATE DEFAULT NULL',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @migration_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'payment_reference'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN payment_reference VARCHAR(100) DEFAULT NULL',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @migration_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'payment_remarks'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN payment_remarks TEXT',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @migration_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;
