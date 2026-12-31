CREATE TABLE IF NOT EXISTS printing_production_steps (
    request_id INT NOT NULL,
    step_order INT NOT NULL,
    approver_role VARCHAR(100) NOT NULL,
    approver_department VARCHAR(255) NULL,
    status ENUM('Waiting','Pending','Approved','Rejected','Cancelled')
        NOT NULL DEFAULT 'Waiting',
    acted_by VARCHAR(50) NULL,
    acted_at DATETIME NULL,
    remarks TEXT NULL,
    PRIMARY KEY (request_id, step_order),
    KEY idx_visa_pending (status, approver_role),
    FOREIGN KEY (request_id)
        REFERENCES printing_production_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS printing_production_notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id INT NOT NULL,
    recipient_id VARCHAR(50) NOT NULL,
    step_order INT NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_visa_event
        (request_id, recipient_id, step_order, outcome),
    KEY idx_visa_recipient (recipient_id, created_at),
    FOREIGN KEY (request_id)
        REFERENCES printing_production_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS printing_production_documents (
    request_id INT NOT NULL,
    document_type ENUM('artwork','other_reference','quotation') NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (request_id, document_type),
    FOREIGN KEY (request_id)
        REFERENCES printing_production_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS printing_production_submissions (
    requester_id VARCHAR(50) NOT NULL,
    submission_key CHAR(32) NOT NULL,
    request_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (requester_id, submission_key),
    UNIQUE KEY uq_visa_request (request_id),
    FOREIGN KEY (request_id)
        REFERENCES printing_production_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS printing_production_cc_recipients (
    request_id INT NOT NULL,
    recipient_id VARCHAR(50) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (request_id, recipient_id),
    FOREIGN KEY (request_id)
        REFERENCES printing_production_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS printing_production_cc_config (
    user_id VARCHAR(50) PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;