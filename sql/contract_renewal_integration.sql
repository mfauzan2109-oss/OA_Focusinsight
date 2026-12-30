
CREATE TABLE IF NOT EXISTS contract_renewal_steps (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    contract_renewal_id INT NOT NULL,
    step_order INT NOT NULL,
    step_label VARCHAR(100) NOT NULL,
    approver_role VARCHAR(100) NOT NULL,
    approver_department VARCHAR(100) DEFAULT NULL,
    status ENUM(
        'Waiting',
        'Pending',
        'Approved',
        'Rejected',
        'Cancelled'
    ) NOT NULL DEFAULT 'Waiting',
    acted_by VARCHAR(20) DEFAULT NULL,
    acted_at DATETIME DEFAULT NULL,
    remarks TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_contract_step (
        contract_renewal_id, step_order
    ),
    CONSTRAINT fk_contract_renewal_request
        FOREIGN KEY (contract_renewal_id)
        REFERENCES contract_renewals(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;


CREATE TABLE IF NOT EXISTS contract_renewal_cc_recipients (
    user_id VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;


CREATE TABLE IF NOT EXISTS contract_renewal_notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    contract_renewal_id INT NOT NULL,
    recipient_id VARCHAR(20) NOT NULL,
    step_order INT NOT NULL,
    kind ENUM('review', 'outcome', 'cc') NOT NULL,
    outcome ENUM('Pending', 'Approved', 'Rejected') NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_contract_event (
        contract_renewal_id,
        step_order,
        kind,
        recipient_id
    ),
    KEY recipient_inbox (recipient_id, id),

    FOREIGN KEY (contract_renewal_id)
        REFERENCES contract_renewals(id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;


-- Add submission retry key if missing
SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'contract_renewals'
          AND column_name = 'submission_key'
    ),
    'DO 0',
    'ALTER TABLE contract_renewals
     ADD COLUMN submission_key CHAR(32) NULL'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;


-- Add unique index if missing
SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.statistics
        WHERE table_schema = DATABASE()
          AND table_name = 'contract_renewals'
          AND index_name = 'uq_contract_submission'
    ),
    'DO 0',
    'ALTER TABLE contract_renewals
     ADD UNIQUE KEY uq_contract_submission
     (requested_by, submission_key)'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;


-- Fixed Contract Renewal workflow
INSERT INTO workflows (
    workflow_type,
    workflow_name,
    step_order,
    step_label,
    approver_role
)
SELECT * FROM (
    SELECT 'contract_renewal', 'Contract Renewal', 1 AS step_order,
           'HOD Approval', 'Head of Department'
    UNION ALL
    SELECT 'contract_renewal', 'Contract Renewal', 2,
           'VGM Approval', 'VGM'
    UNION ALL
    SELECT 'contract_renewal', 'Contract Renewal', 3,
           'CEO Approval', 'CEO'
    UNION ALL
    SELECT 'contract_renewal', 'Contract Renewal', 4,
           'Chairman Approval', 'Chairman'
    UNION ALL
    SELECT 'contract_renewal', 'Contract Renewal', 5,
           'HR Specialist Approval', 'HR Specialist'
) AS defaults
WHERE NOT EXISTS (
    SELECT 1
    FROM workflows
    WHERE workflow_type = 'contract_renewal'
      AND step_order = defaults.step_order
);
-- Add employee contract start date if missing
SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'users'
          AND column_name = 'contract_start_date'
    ),
    'DO 0',
    'ALTER TABLE users
     ADD COLUMN contract_start_date DATE NULL'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;


-- Add employee contract end date if missing
SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'users'
          AND column_name = 'contract_end_date'
    ),
    'DO 0',
    'ALTER TABLE users
     ADD COLUMN contract_end_date DATE NULL'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
-- Index for upcoming contract expiry queries
SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.statistics
        WHERE table_schema = DATABASE()
          AND table_name = 'users'
          AND index_name = 'idx_users_contract_expiry'
    ),
    'DO 0',
    'ALTER TABLE users
     ADD INDEX idx_users_contract_expiry
     (contract_end_date)'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
CREATE TABLE IF NOT EXISTS contract_expiry_reminders (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id VARCHAR(20) NOT NULL,
    recipient_id VARCHAR(20) NOT NULL,
    contract_end_date DATE NOT NULL,
    reminder_days SMALLINT UNSIGNED NOT NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    email_status ENUM(
        'Pending',
        'Sent',
        'Failed',
        'Skipped'
    ) NOT NULL DEFAULT 'Pending',

    email_sent_at DATETIME DEFAULT NULL,

    PRIMARY KEY (id),

    UNIQUE KEY uq_contract_expiry_reminder (
        employee_id,
        recipient_id,
        contract_end_date,
        reminder_days
    ),

    KEY idx_contract_expiry_recipient (
        recipient_id,
        created_at
    ),

    KEY idx_contract_expiry_email_status (
        email_status
    )

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;
SET @has_manager_id = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND COLUMN_NAME = 'manager_id'
);

SET @sql = IF(
    @has_manager_id = 0,
    'ALTER TABLE users ADD COLUMN manager_id VARCHAR(20) DEFAULT NULL',
    'SELECT 1'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
-- Ensure manager assignments reference valid users.
SET @has_manager_fk = (
    SELECT COUNT(*)
    FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND CONSTRAINT_NAME = 'fk_users_manager'
);

SET @sql = IF(
    @has_manager_fk = 0,
    'ALTER TABLE users
     ADD CONSTRAINT fk_users_manager
     FOREIGN KEY (manager_id)
     REFERENCES users(user_id)
     ON DELETE SET NULL
     ON UPDATE CASCADE',
    'SELECT 1'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
-- CR-09: Track HR implementation
SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'contract_renewals'
          AND column_name = 'applied_by'
    ),
    'DO 0',
    'ALTER TABLE contract_renewals
     ADD COLUMN applied_by VARCHAR(20) NULL'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

SET @oa_sql = IF(
    EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'contract_renewals'
          AND column_name = 'applied_at'
    ),
    'DO 0',
    'ALTER TABLE contract_renewals
     ADD COLUMN applied_at DATETIME NULL'
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;