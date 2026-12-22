-- Add only absent columns, including on partially migrated databases.
SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'assessment_job_knowledge' THEN 1 END) = 0,
       'ADD COLUMN `assessment_job_knowledge` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_quality_of_work' THEN 1 END) = 0,
       'ADD COLUMN `assessment_quality_of_work` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_work_productivity' THEN 1 END) = 0,
       'ADD COLUMN `assessment_work_productivity` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_communication_skills' THEN 1 END) = 0,
       'ADD COLUMN `assessment_communication_skills` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_teamwork_collaboration' THEN 1 END) = 0,
       'ADD COLUMN `assessment_teamwork_collaboration` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_problem_solving_initiative' THEN 1 END) = 0,
       'ADD COLUMN `assessment_problem_solving_initiative` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_attendance_punctuality' THEN 1 END) = 0,
       'ADD COLUMN `assessment_attendance_punctuality` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_adaptability_learning' THEN 1 END) = 0,
       'ADD COLUMN `assessment_adaptability_learning` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_responsibility_attitude' THEN 1 END) = 0,
       'ADD COLUMN `assessment_responsibility_attitude` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessment_compliance_policies' THEN 1 END) = 0,
       'ADD COLUMN `assessment_compliance_policies` TINYINT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'total_points' THEN 1 END) = 0,
       'ADD COLUMN `total_points` INT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'passing_points' THEN 1 END) = 0,
       'ADD COLUMN `passing_points` INT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'overall_recommendation' THEN 1 END) = 0,
       'ADD COLUMN `overall_recommendation` VARCHAR(30) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'proposed_confirmation_date' THEN 1 END) = 0,
       'ADD COLUMN `proposed_confirmation_date` DATE NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'extended_probation_period' THEN 1 END) = 0,
       'ADD COLUMN `extended_probation_period` VARCHAR(100) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'performance_summary' THEN 1 END) = 0,
       'ADD COLUMN `performance_summary` TEXT NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessed_by' THEN 1 END) = 0,
       'ADD COLUMN `assessed_by` VARCHAR(20) NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'assessed_at' THEN 1 END) = 0,
       'ADD COLUMN `assessed_at` DATETIME NULL', NULL)
) INTO @oa_columns
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name = 'probation_confirmations';

SET @oa_sql = IF(@oa_columns = '', 'DO 0', CONCAT('ALTER TABLE `probation_confirmations` ', @oa_columns));
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
