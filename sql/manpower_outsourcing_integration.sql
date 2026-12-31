CREATE TABLE IF NOT EXISTS manpower_outsourcing_steps (
    request_id INT NOT NULL,
    step_order INT NOT NULL,
    approver_role VARCHAR(100) NOT NULL,
    approver_department VARCHAR(255),
    status ENUM(
        'Waiting',
        'Pending',
        'Approved',
        'Rejected',
        'Cancelled'
    ) NOT NULL,
    acted_by VARCHAR(50),
    acted_at DATETIME,
    remarks TEXT,
    PRIMARY KEY (request_id, step_order),
    KEY idx_manpower_pending (status, approver_role),
    FOREIGN KEY (request_id)
        REFERENCES manpower_outsourcing_requests(id)
        ON DELETE CASCADE
) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS manpower_outsourcing_notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id INT NOT NULL,
    recipient_id VARCHAR(50) NOT NULL,
    step_order INT NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_manpower_event (
        request_id,
        recipient_id,
        step_order,
        outcome
    ),
    KEY idx_manpower_recipient (recipient_id, created_at),
    FOREIGN KEY (request_id)
        REFERENCES manpower_outsourcing_requests(id)
        ON DELETE CASCADE
) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS manpower_outsourcing_documents (
    position_id INT NOT NULL PRIMARY KEY,
    mime_type VARCHAR(50) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    FOREIGN KEY (position_id)
        REFERENCES manpower_outsourcing_positions(id)
        ON DELETE CASCADE
) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS manpower_outsourcing_submissions (
    requester_id VARCHAR(50) NOT NULL,
    submission_key CHAR(32) NOT NULL,
    request_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (requester_id, submission_key),
    UNIQUE KEY uq_manpower_request (request_id),
    FOREIGN KEY (request_id)
        REFERENCES manpower_outsourcing_requests(id)
        ON DELETE CASCADE
) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS manpower_outsourcing_cc_recipients (
    request_id INT NOT NULL,
    recipient_id VARCHAR(50) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (request_id, recipient_id),
    FOREIGN KEY (request_id)
        REFERENCES manpower_outsourcing_requests(id)
        ON DELETE CASCADE
) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS manpower_outsourcing_cc_config (
    user_id VARCHAR(50) NOT NULL PRIMARY KEY
) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;
