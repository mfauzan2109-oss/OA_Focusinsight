-- Add only absent columns, including on partially migrated databases.
SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'employment_period' THEN 1 END) = 0,
       'ADD COLUMN `employment_period` VARCHAR(50) NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'hiring_approvals';

SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `hiring_approvals` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
