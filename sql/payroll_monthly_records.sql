CREATE TABLE IF NOT EXISTS payroll_monthly_records (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id VARCHAR(20) NOT NULL,
    payroll_month DATE NOT NULL,

    status ENUM('Open', 'Finalized') NOT NULL DEFAULT 'Open',

    calculation_version INT UNSIGNED NOT NULL DEFAULT 0,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_payroll_employee_month (
        employee_id,
        payroll_month
    ),

    CONSTRAINT fk_payroll_monthly_employee
        FOREIGN KEY (employee_id)
        REFERENCES users(user_id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE,

    CONSTRAINT chk_payroll_month_start
        CHECK (DAYOFMONTH(payroll_month) = 1)

) ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_general_ci;