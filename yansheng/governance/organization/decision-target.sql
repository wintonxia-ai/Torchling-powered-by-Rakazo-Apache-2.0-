-- Apply after Stage A. Preserve existing tenant, cancellation and supersession policies.
BEGIN;
SET LOCAL lock_timeout='4s';
DROP POLICY IF EXISTS w5_answer_target_only ON torchling_governance.a_w5_work_decisions;
CREATE POLICY w5_answer_target_only ON torchling_governance.a_w5_work_decisions
 AS RESTRICTIVE FOR UPDATE TO rakazo_app
 USING (true)
 WITH CHECK (status <> 'answered' OR target_user_id IS NULL
   OR target_user_id = nullif(current_setting('app.user_id',true),''));
COMMIT;
