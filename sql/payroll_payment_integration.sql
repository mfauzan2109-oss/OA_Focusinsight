-- Payroll Payment Request integration migration

SET @has_ic_number = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'ic_number'
);

SET @payroll_sql = IF(
    @has_ic_number = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN ic_number VARCHAR(14) DEFAULT NULL AFTER employee_id',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @payroll_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

-- Payroll approval steps
CREATE TABLE IF NOT EXISTS payroll_payment_steps (
    id INT AUTO_INCREMENT PRIMARY KEY,
    payroll_payment_id INT NOT NULL,
    step_order INT NOT NULL,
    step_label VARCHAR(100) NOT NULL,
    approver_role VARCHAR(100) NOT NULL,
    status ENUM('Waiting','Pending','Approved','Rejected')
        NOT NULL DEFAULT 'Waiting',
    acted_by VARCHAR(20) DEFAULT NULL,
    acted_at DATETIME DEFAULT NULL,
    remarks TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_payroll_step (payroll_payment_id, step_order),
    FOREIGN KEY (payroll_payment_id)
        REFERENCES payroll_payment_requests(id)
        ON DELETE CASCADE
);

-- Payroll notifications
CREATE TABLE IF NOT EXISTS payroll_payment_notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    payroll_payment_id INT NOT NULL,
    recipient_id VARCHAR(20) NOT NULL,
    step_order INT NOT NULL,
    kind ENUM('review','outcome') NOT NULL,
    outcome ENUM('Pending','Approved','Rejected') NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_payroll_notification (
        payroll_payment_id, recipient_id,
        step_order, kind, outcome
    ),
    KEY idx_payroll_recipient (recipient_id),
    FOREIGN KEY (payroll_payment_id)
        REFERENCES payroll_payment_requests(id)
        ON DELETE CASCADE
);

-- Duplicate submission protection
SET @has_payroll_submission_key = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'submission_key'
);

SET @payroll_sql = IF(
    @has_payroll_submission_key = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN submission_key CHAR(32) DEFAULT NULL',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @payroll_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

SET @has_payroll_submission_index = (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND INDEX_NAME = 'uq_payroll_submission'
);

SET @payroll_sql = IF(
    @has_payroll_submission_index = 0,
    'ALTER TABLE payroll_payment_requests ADD UNIQUE KEY uq_payroll_submission (requested_by, submission_key)',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @payroll_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;

-- Separate payment status from approval status
SET @has_payroll_payment_status = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'payroll_payment_requests'
      AND COLUMN_NAME = 'payment_status'
);

SET @payroll_sql = IF(
    @has_payroll_payment_status = 0,
    'ALTER TABLE payroll_payment_requests ADD COLUMN payment_status ENUM(''Unpaid'',''Paid'') NOT NULL DEFAULT ''Unpaid''',
    'SELECT 1'
);

PREPARE payroll_stmt FROM @payroll_sql;
EXECUTE payroll_stmt;
DEALLOCATE PREPARE payroll_stmt;