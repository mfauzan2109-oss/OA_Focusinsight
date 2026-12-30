-- MySQL 8.0.13+. Run after contract_renewal_integration.sql.
-- One active renewal per employee, even across HR accounts and simultaneous inserts.
-- Rejection or implementation releases the employee ID. Historical rows stay intact.
-- Existing conflicting rows cause an error. Do not remove history to resolve it.
SET @oa_sql = IF(
    EXISTS (
        SELECT 1 FROM information_schema.statistics
        WHERE table_schema = DATABASE()
          AND table_name = 'contract_renewals'
          AND index_name = 'uq_contract_active_employee'
          AND non_unique = 0
          AND expression IS NOT NULL
    ),
    'DO 0',
    'CREATE UNIQUE INDEX uq_contract_active_employee
     ON contract_renewals ((
         CASE
             WHEN status = ''Pending''
               OR (status = ''Approved'' AND applied_at IS NULL)
             THEN LOWER(TRIM(employee_id))
             ELSE NULL
         END
     ))'
);
PREPARE oa_migration FROM @oa_sql;
EXECUTE oa_migration;
DEALLOCATE PREPARE oa_migration;
