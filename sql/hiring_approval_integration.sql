CREATE TABLE IF NOT EXISTS hiring_approval_steps (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    hiring_approval_id INT NOT NULL,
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
    UNIQUE KEY uq_hiring_step (
        hiring_approval_id, step_order
    ),
    CONSTRAINT fk_hiring_approval_request
        FOREIGN KEY (hiring_approval_id)
        REFERENCES hiring_approvals(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;


CREATE TABLE IF NOT EXISTS hiring_approval_cc_recipients (
    user_id VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;


CREATE TABLE IF NOT EXISTS hiring_approval_notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    hiring_approval_id INT NOT NULL,
    recipient_id VARCHAR(20) NOT NULL,
    step_order INT NOT NULL,
    kind ENUM('review', 'outcome', 'cc') NOT NULL,
    outcome ENUM('Pending', 'Approved', 'Rejected') NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_hiring_event (
        hiring_approval_id,
        step_order,
        kind,
        recipient_id
    ),
    KEY recipient_inbox (recipient_id, id),

    FOREIGN KEY (hiring_approval_id)
        REFERENCES hiring_approvals(id)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_general_ci;

  SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'hiring_department' THEN 1 END) = 0,
       'ADD COLUMN hiring_department VARCHAR(100) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'candidate_name' THEN 1 END) = 0,
       'ADD COLUMN candidate_name VARCHAR(150) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'applied_position' THEN 1 END) = 0,
       'ADD COLUMN applied_position VARCHAR(100) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'interviewer_name' THEN 1 END) = 0,
       'ADD COLUMN interviewer_name VARCHAR(150) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'interview_date' THEN 1 END) = 0,
       'ADD COLUMN interview_date DATE NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'interview_time' THEN 1 END) = 0,
       'ADD COLUMN interview_time TIME NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'join_date' THEN 1 END) = 0,
       'ADD COLUMN join_date DATE NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'end_date' THEN 1 END) = 0,
       'ADD COLUMN end_date DATE NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'period' THEN 1 END) = 0,
       'ADD COLUMN period VARCHAR(100) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'ratings' THEN 1 END) = 0,
       'ADD COLUMN ratings JSON NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'total_points' THEN 1 END) = 0,
       'ADD COLUMN total_points INT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'passing_points' THEN 1 END) = 0,
       'ADD COLUMN passing_points INT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'max_points' THEN 1 END) = 0,
       'ADD COLUMN max_points INT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'passed' THEN 1 END) = 0,
       'ADD COLUMN passed BOOLEAN NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'overall_comment' THEN 1 END) = 0,
       'ADD COLUMN overall_comment TEXT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'conclusion' THEN 1 END) = 0,
       'ADD COLUMN conclusion TEXT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'propose_role' THEN 1 END) = 0,
       'ADD COLUMN propose_role VARCHAR(150) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'recommendation' THEN 1 END) = 0,
       'ADD COLUMN recommendation VARCHAR(100) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'current_salary' THEN 1 END) = 0,
       'ADD COLUMN current_salary DECIMAL(12,2) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'expected_salary' THEN 1 END) = 0,
       'ADD COLUMN expected_salary DECIMAL(12,2) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'suggested_salary' THEN 1 END) = 0,
       'ADD COLUMN suggested_salary DECIMAL(12,2) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'reason_for_leaving' THEN 1 END) = 0,
       'ADD COLUMN reason_for_leaving TEXT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'overtime_concerns' THEN 1 END) = 0,
       'ADD COLUMN overtime_concerns VARCHAR(10) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'business_trip_concerns' THEN 1 END) = 0,
       'ADD COLUMN business_trip_concerns VARCHAR(10) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'submission_key' THEN 1 END) = 0,
       'ADD COLUMN submission_key CHAR(32) NULL, ADD UNIQUE KEY uq_hiring_submission (requested_by, submission_key)', NULL),
    IF(COUNT(CASE WHEN column_name = 'night_shift' THEN 1 END) = 0,
       'ADD COLUMN night_shift VARCHAR(10) NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE()
AND table_name = 'hiring_approvals';

SET @oa_sql = IF(
    @oa_columns = '',
    'DO 0',
    CONCAT('ALTER TABLE hiring_approvals ', @oa_columns)
);

PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

-- Hiring Approval workflow configuration
INSERT INTO workflows (
    workflow_type,
    workflow_name,
    step_order,
    step_label,
    approver_role
)
SELECT * FROM (
    SELECT 'hiring_approval', 'Hiring Approval', 1 AS step_order,
           'HOD Approval', 'Head of Department'
    UNION ALL
    SELECT 'hiring_approval', 'Hiring Approval', 2,
           'VGM Approval', 'VGM'
    UNION ALL
    SELECT 'hiring_approval', 'Hiring Approval', 3,
           'CEO Approval', 'CEO'
    UNION ALL
    SELECT 'hiring_approval', 'Hiring Approval', 4,
           'Chairman Approval', 'Chairman'
    UNION ALL
    SELECT 'hiring_approval', 'Hiring Approval', 5,
           'HR Specialist Approval', 'HR Specialist'
) AS defaults
WHERE NOT EXISTS (
    SELECT 1 FROM workflows
    WHERE workflow_type = 'hiring_approval' AND step_order = defaults.step_order
);