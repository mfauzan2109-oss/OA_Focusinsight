-- Add only absent columns, including on partially migrated databases.
SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'break_minutes' THEN 1 END) = 0,
       'ADD COLUMN `break_minutes` INT NOT NULL DEFAULT 0', NULL),
    IF(COUNT(CASE WHEN column_name = 'afternoon_allowance' THEN 1 END) = 0,
       'ADD COLUMN `afternoon_allowance` TINYINT(1) NOT NULL DEFAULT 0', NULL),
    IF(COUNT(CASE WHEN column_name = 'claim_period' THEN 1 END) = 0,
       'ADD COLUMN `claim_period` CHAR(7) NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'overtime';

SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `overtime` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

-- Earlier claims keep their original header. Each new submission owns one
-- or more daily rows, with allowances recorded as amounts in RM per day.
CREATE TABLE IF NOT EXISTS `overtime_items` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `overtime_id` INT NOT NULL,
    `ot_date` DATE NOT NULL,
    `start_time` TIME NOT NULL,
    `end_time` TIME NOT NULL,
    `day_type` VARCHAR(50) NOT NULL,
    `break_minutes` INT NOT NULL DEFAULT 0,
    `payable_hours` DECIMAL(5,2) NOT NULL,
    `ot_pay` DECIMAL(10,2) NOT NULL,
    `meal_allowance` DECIMAL(10,2) NOT NULL DEFAULT 0,
    `night_allowance` DECIMAL(10,2) NOT NULL DEFAULT 0,
    `afternoon_allowance` DECIMAL(10,2) NOT NULL DEFAULT 0,
    `reason` TEXT NOT NULL,
    `item_total` DECIMAL(10,2) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_overtime_item_date` (`overtime_id`, `ot_date`),
    CONSTRAINT `fk_overtime_items_claim` FOREIGN KEY (`overtime_id`)
        REFERENCES `overtime` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
