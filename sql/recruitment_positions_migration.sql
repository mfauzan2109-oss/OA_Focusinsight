-- Add only absent columns, including on partially migrated databases.
SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'department' THEN 1 END) = 0,
       'ADD COLUMN `department` VARCHAR(255) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'position_type' THEN 1 END) = 0,
       'ADD COLUMN `position_type` VARCHAR(255) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'reporting_to' THEN 1 END) = 0,
       'ADD COLUMN `reporting_to` VARCHAR(255) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'salary_min' THEN 1 END) = 0,
       'ADD COLUMN `salary_min` VARCHAR(255) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'salary_max' THEN 1 END) = 0,
       'ADD COLUMN `salary_max` VARCHAR(255) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'budget' THEN 1 END) = 0,
       'ADD COLUMN `budget` VARCHAR(255) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'benefits' THEN 1 END) = 0,
       'ADD COLUMN `benefits` TEXT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'justification' THEN 1 END) = 0,
       'ADD COLUMN `justification` TEXT NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'recruitment_positions';

SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `recruitment_positions` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
