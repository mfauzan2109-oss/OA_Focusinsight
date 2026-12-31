-- NULL preserves department-based routing for claims filed before PM selection.
-- Keep the recorded employee ID even if that account leaves or changes role.
SET @oa_sql = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'overtime'
      AND column_name = 'assigned_pm_id'
), 'DO 0', 'ALTER TABLE overtime ADD COLUMN assigned_pm_id VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL');
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
