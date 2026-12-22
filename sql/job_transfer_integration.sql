SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'location' THEN 1 END) = 0,
       'ADD COLUMN `location` VARCHAR(100) NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'users';
SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `users` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'applied_at' THEN 1 END) = 0,
       'ADD COLUMN `applied_at` DATETIME NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'applied_by' THEN 1 END) = 0,
       'ADD COLUMN `applied_by` VARCHAR(50) NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'job_transfer_requests';
SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `job_transfer_requests` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

-- Configure only designated HR and Admin account IDs per environment.
CREATE TABLE IF NOT EXISTS job_transfer_cc_recipients (
    user_id VARCHAR(50) PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS job_transfer_notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    job_transfer_id INT NOT NULL,
    recipient_id VARCHAR(50) NOT NULL,
    step_order TINYINT UNSIGNED NOT NULL,
    kind ENUM('review','employee','cc') NOT NULL,
    outcome ENUM('Pending','Approved','Rejected') NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY transfer_event (job_transfer_id, step_order, kind, recipient_id),
    KEY transfer_inbox (recipient_id, id),
    FOREIGN KEY (job_transfer_id) REFERENCES job_transfer_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
