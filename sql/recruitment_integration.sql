CREATE TABLE IF NOT EXISTS recruitment_steps (
 request_id INT NOT NULL, step_order INT NOT NULL,
 approver_role VARCHAR(100) NOT NULL, approver_department VARCHAR(255),
 status ENUM('Waiting','Pending','Approved','Rejected','Cancelled') NOT NULL,
 acted_by VARCHAR(50), acted_at DATETIME, remarks TEXT,
 PRIMARY KEY(request_id,step_order),
 FOREIGN KEY(request_id) REFERENCES recruitment_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
CREATE TABLE IF NOT EXISTS recruitment_notifications (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, request_id INT NOT NULL,
 recipient_id VARCHAR(50) NOT NULL, step_order INT NOT NULL,
 outcome VARCHAR(20) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_recruit_event(request_id,recipient_id,step_order,outcome),
 FOREIGN KEY(request_id) REFERENCES recruitment_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Keep document data private and out of listings and position details.
CREATE TABLE IF NOT EXISTS recruitment_documents (
    position_id INT NOT NULL PRIMARY KEY,
    mime_type VARCHAR(50) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    FOREIGN KEY (position_id) REFERENCES recruitment_positions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
