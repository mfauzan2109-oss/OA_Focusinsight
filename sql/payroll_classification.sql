-- Additive upgrade. Leave legacy snapshots and request rows unchanged.
SET @add_classification = IF(EXISTS(
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'payroll_payment_requests'
      AND column_name = 'classification'
), 'SELECT 1', 'ALTER TABLE payroll_payment_requests ADD COLUMN classification VARCHAR(48) NULL');
PREPARE classification_stmt FROM @add_classification;
EXECUTE classification_stmt;
DEALLOCATE PREPARE classification_stmt;

CREATE TABLE IF NOT EXISTS payroll_profile_revisions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    employee_id VARCHAR(20) NOT NULL,
    effective_period CHAR(7) NOT NULL,
    prior_profile JSON NOT NULL,
    verified_profile JSON NOT NULL,
    verified_by VARCHAR(20) NOT NULL,
    verified_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_payroll_revision (employee_id, effective_period, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Older receipts lack a source distinction and must be reconciled before use.
SET @add_receipt_source = IF(EXISTS(
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'payroll_zakat_records'
      AND column_name = 'rebate_source'
), 'SELECT 1', 'ALTER TABLE payroll_zakat_records ADD COLUMN rebate_source VARCHAR(24) NULL');
PREPARE receipt_stmt FROM @add_receipt_source;
EXECUTE receipt_stmt;
DEALLOCATE PREPARE receipt_stmt;

-- Retain the original verified tax record, verifier and evidence reference.
CREATE TABLE IF NOT EXISTS payroll_record_voids (
    record_kind ENUM('TP1', 'TP3', 'Zakat') NOT NULL,
    record_id BIGINT UNSIGNED NOT NULL,
    employee_id VARCHAR(20) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    voided_by VARCHAR(20) NOT NULL,
    voided_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (record_kind, record_id),
    INDEX idx_void_employee (employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
