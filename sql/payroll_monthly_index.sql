SET @payroll_index_exists = (
    SELECT COUNT(*)
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = 'payroll_payment_requests'
      AND index_name = 'idx_payroll_employee_period'
);

SET @payroll_index_sql = IF(
    @payroll_index_exists = 0,
    'ALTER TABLE payroll_payment_requests ADD INDEX idx_payroll_employee_period (employee_id, payment_period)',
    'SELECT ''Payroll monthly index already exists'' AS migration_status'
);

PREPARE payroll_index_stmt FROM @payroll_index_sql;
EXECUTE payroll_index_stmt;
DEALLOCATE PREPARE payroll_index_stmt;