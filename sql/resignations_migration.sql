-- Add only absent columns, including on partially migrated databases.
SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'requested_by_name' THEN 1 END) = 0,
       'ADD COLUMN `requested_by_name` VARCHAR(255) COLLATE utf8mb4_general_ci NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'requester_position' THEN 1 END) = 0,
       'ADD COLUMN `requester_position` VARCHAR(100) COLLATE utf8mb4_general_ci NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'last_reminder_sent' THEN 1 END) = 0,
       'ADD COLUMN `last_reminder_sent` DATETIME NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'resignations';

SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `resignations` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
