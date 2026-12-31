CREATE TABLE IF NOT EXISTS payroll_overtime_sources (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    overtime_id INT NOT NULL,

    payroll_payment_id INT NOT NULL,

    source_amount DECIMAL(12,2) NOT NULL,

    linked_by VARCHAR(20) NOT NULL,

    linked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_payroll_overtime_source (
        overtime_id
    ),

    KEY idx_payroll_overtime_payment (
        payroll_payment_id
    ),

    CONSTRAINT fk_payroll_ot_source
        FOREIGN KEY (overtime_id)
        REFERENCES overtime(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    CONSTRAINT fk_payroll_ot_payment
        FOREIGN KEY (payroll_payment_id)
        REFERENCES payroll_payment_requests(id)
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    CONSTRAINT chk_payroll_ot_amount
        CHECK (source_amount > 0)

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;