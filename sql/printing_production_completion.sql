CREATE TABLE IF NOT EXISTS printing_production_completion (
    request_id INT NOT NULL,
    completed_by VARCHAR(50) NOT NULL,
    completed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    remarks TEXT,
    PRIMARY KEY (request_id),
    FOREIGN KEY (request_id)
        REFERENCES printing_production_requests(id)
        ON DELETE CASCADE
);