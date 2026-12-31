-- Preserve department routing for historical applications. No PM is backfilled.
SET @oa_sql = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'travel'
      AND column_name = 'assigned_pm_id'
), 'DO 0', 'ALTER TABLE travel ADD COLUMN assigned_pm_id VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL');
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

SET @oa_sql = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'loans'
      AND column_name = 'assigned_pm_id'
), 'DO 0', 'ALTER TABLE loans ADD COLUMN assigned_pm_id VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL');
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;

SET @oa_sql = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'disbursements'
      AND column_name = 'assigned_pm_id'
), 'DO 0', 'ALTER TABLE disbursements ADD COLUMN assigned_pm_id VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL');
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
