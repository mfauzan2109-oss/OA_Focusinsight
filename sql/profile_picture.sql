-- Add only absent columns, including on partially migrated databases.
SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'profile_picture' THEN 1 END) = 0,
       'ADD COLUMN `profile_picture` VARCHAR(500) NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'users';

SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `users` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
