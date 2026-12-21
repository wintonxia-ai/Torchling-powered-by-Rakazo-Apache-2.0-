-- Wave 1 incremental schema: decision closure intent columns, split-terminal single-policy RLS, and outbox dead-letter redrive.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

ALTER TABLE torchling_governance.a_w5_work_decisions
  ADD COLUMN IF NOT EXISTS resume_intended boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS workflow_resumed boolean NOT NULL DEFAULT false;

ALTER TABLE torchling_governance.a_w5_work_decisions
  DROP CONSTRAINT IF EXISTS a_w5_work_decisions_resume_intent_chk,
  ADD CONSTRAINT a_w5_work_decisions_resume_intent_chk CHECK (
    status = 'answered' OR (NOT resume_intended AND NOT workflow_resumed)
  );

ALTER TABLE torchling_governance.a_w5_work_decisions
  DROP CONSTRAINT IF EXISTS a_w5_work_decisions_wf_resume_chk,
  ADD CONSTRAINT a_w5_work_decisions_wf_resume_chk CHECK (
    NOT workflow_resumed OR (workflow_run_id IS NOT NULL AND resume_intended)
  );

GRANT UPDATE (resume_intended, workflow_resumed)
  ON torchling_governance.a_w5_work_decisions TO rakazo_app;

DROP POLICY IF EXISTS w5_decision_read ON torchling_governance.a_w5_work_decisions;
CREATE POLICY w5_decision_read ON torchling_governance.a_w5_work_decisions
  FOR SELECT TO rakazo_app
  USING (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_work_decisions.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
    AND (
      a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_work_decisions.org_id
          AND wo.space_id = a_w5_work_decisions.space_id
          AND wo.id = a_w5_work_decisions.work_item_id
          AND (
            wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')
          )
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_work_decisions.org_id
          AND og.space_id = a_w5_work_decisions.space_id
          AND og.object_type = 'task'
          AND og.object_id = a_w5_work_decisions.work_item_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('work_read', 'work_supplement')
          AND og.revoked_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.ai_organizations ao
        WHERE ao.org = a_w5_work_decisions.org_id
          AND ao.space_id = a_w5_work_decisions.space_id
          AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM public.space_members sm
        WHERE sm."organizationId" = a_w5_work_decisions.org_id
          AND sm."spaceId" = a_w5_work_decisions.space_id
          AND sm."userId" = nullif(current_setting('app.user_id', true), '')
          AND sm.role = 'owner'
      )
      OR (
        a_w5_work_decisions.workflow_run_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
          JOIN torchling_governance.a_cross_org_workflows wf
            ON wf.org = r.org AND wf.id = r.workflow_id
          WHERE r.org = a_w5_work_decisions.org_id
            AND r.id = a_w5_work_decisions.workflow_run_id
            AND (
              EXISTS (
                SELECT 1 FROM public.member m2
                WHERE m2."organizationId" = wf.org
                  AND m2."userId" = nullif(current_setting('app.user_id', true), '')
                  AND m2.role IN ('owner', 'admin')
              )
              OR EXISTS (
                SELECT 1 FROM torchling_governance.ai_organizations ao3
                WHERE ao3.org = wf.org
                  AND ao3.owner_id = nullif(current_setting('app.user_id', true), '')
                  AND ao3.space_id = ANY(wf.involved_space_ids)
              )
              OR EXISTS (
                SELECT 1 FROM public.space_members sm3
                WHERE sm3."organizationId" = wf.org
                  AND sm3."userId" = nullif(current_setting('app.user_id', true), '')
                  AND sm3.role = 'owner'
                  AND sm3."spaceId" = ANY(wf.involved_space_ids)
                  AND NOT EXISTS (
                    SELECT 1 FROM torchling_governance.ai_organizations ao4
                    WHERE ao4.space_id = sm3."spaceId"
                  )
              )
            )
        )
      )
    )
  );

DROP POLICY IF EXISTS w5_decision_update ON torchling_governance.a_w5_work_decisions;
CREATE POLICY w5_decision_update ON torchling_governance.a_w5_work_decisions
  FOR UPDATE TO rakazo_app
  USING (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_decisions.status = 'open'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_work_decisions.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
    AND (
      a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.ai_organizations ao
        WHERE ao.org = a_w5_work_decisions.org_id
          AND ao.space_id = a_w5_work_decisions.space_id
          AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM public.space_members sm
        WHERE sm."organizationId" = a_w5_work_decisions.org_id
          AND sm."spaceId" = a_w5_work_decisions.space_id
          AND sm."userId" = nullif(current_setting('app.user_id', true), '')
          AND sm.role = 'owner'
          AND NOT EXISTS (
            SELECT 1 FROM torchling_governance.ai_organizations ao2
            WHERE ao2.space_id = sm."spaceId"
          )
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_work_decisions.org_id
          AND wo.space_id = a_w5_work_decisions.space_id
          AND wo.id = a_w5_work_decisions.work_item_id
          AND (
            wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')
          )
      )
      OR (
        a_w5_work_decisions.workflow_run_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
          JOIN torchling_governance.a_cross_org_workflows wf
            ON wf.org = r.org AND wf.id = r.workflow_id
          WHERE r.org = a_w5_work_decisions.org_id
            AND r.id = a_w5_work_decisions.workflow_run_id
            AND (
              EXISTS (
                SELECT 1 FROM public.member m2
                WHERE m2."organizationId" = wf.org
                  AND m2."userId" = nullif(current_setting('app.user_id', true), '')
                  AND m2.role IN ('owner', 'admin')
              )
              OR EXISTS (
                SELECT 1 FROM torchling_governance.ai_organizations ao3
                WHERE ao3.org = wf.org
                  AND ao3.owner_id = nullif(current_setting('app.user_id', true), '')
                  AND ao3.space_id = ANY(wf.involved_space_ids)
              )
              OR EXISTS (
                SELECT 1 FROM public.space_members sm3
                WHERE sm3."organizationId" = wf.org
                  AND sm3."userId" = nullif(current_setting('app.user_id', true), '')
                  AND sm3.role = 'owner'
                  AND sm3."spaceId" = ANY(wf.involved_space_ids)
                  AND NOT EXISTS (
                    SELECT 1 FROM torchling_governance.ai_organizations ao4
                    WHERE ao4.space_id = sm3."spaceId"
                  )
              )
            )
        )
      )
    )
  )
  WITH CHECK (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_decisions.version >= 2
    AND (
      (
        a_w5_work_decisions.status = 'answered'
        AND a_w5_work_decisions.answered_by = nullif(current_setting('app.user_id', true), '')
        AND (
          a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
          OR EXISTS (
            SELECT 1 FROM torchling_governance.ai_organizations ao
            WHERE ao.org = a_w5_work_decisions.org_id
              AND ao.space_id = a_w5_work_decisions.space_id
              AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
          )
          OR EXISTS (
            SELECT 1 FROM public.space_members sm
            WHERE sm."organizationId" = a_w5_work_decisions.org_id
              AND sm."spaceId" = a_w5_work_decisions.space_id
              AND sm."userId" = nullif(current_setting('app.user_id', true), '')
              AND sm.role = 'owner'
              AND NOT EXISTS (
                SELECT 1 FROM torchling_governance.ai_organizations ao2
                WHERE ao2.space_id = sm."spaceId"
              )
          )
        )
      )
      OR (
        a_w5_work_decisions.status = 'superseded'
        AND (
          a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
          OR EXISTS (
            SELECT 1 FROM torchling_governance.ai_organizations ao
            WHERE ao.org = a_w5_work_decisions.org_id
              AND ao.space_id = a_w5_work_decisions.space_id
              AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
          )
          OR EXISTS (
            SELECT 1 FROM public.space_members sm
            WHERE sm."organizationId" = a_w5_work_decisions.org_id
              AND sm."spaceId" = a_w5_work_decisions.space_id
              AND sm."userId" = nullif(current_setting('app.user_id', true), '')
              AND sm.role = 'owner'
              AND NOT EXISTS (
                SELECT 1 FROM torchling_governance.ai_organizations ao2
                WHERE ao2.space_id = sm."spaceId"
              )
          )
          OR EXISTS (
            SELECT 1 FROM torchling_governance.work_orders wo
            WHERE wo.org = a_w5_work_decisions.org_id
              AND wo.space_id = a_w5_work_decisions.space_id
              AND wo.id = a_w5_work_decisions.work_item_id
              AND (
                wo.creator_id = nullif(current_setting('app.user_id', true), '')
                OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')
              )
          )
        )
      )
      OR (
        a_w5_work_decisions.status = 'canceled'
        AND (
          a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
          OR EXISTS (
            SELECT 1 FROM torchling_governance.ai_organizations ao
            WHERE ao.org = a_w5_work_decisions.org_id
              AND ao.space_id = a_w5_work_decisions.space_id
              AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
          )
          OR EXISTS (
            SELECT 1 FROM public.space_members sm
            WHERE sm."organizationId" = a_w5_work_decisions.org_id
              AND sm."spaceId" = a_w5_work_decisions.space_id
              AND sm."userId" = nullif(current_setting('app.user_id', true), '')
              AND sm.role = 'owner'
              AND NOT EXISTS (
                SELECT 1 FROM torchling_governance.ai_organizations ao2
                WHERE ao2.space_id = sm."spaceId"
              )
          )
          OR (
            a_w5_work_decisions.workflow_run_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
              JOIN torchling_governance.a_cross_org_workflows wf
                ON wf.org = r.org AND wf.id = r.workflow_id
              WHERE r.org = a_w5_work_decisions.org_id
                AND r.id = a_w5_work_decisions.workflow_run_id
                AND (
                  EXISTS (
                    SELECT 1 FROM public.member m2
                    WHERE m2."organizationId" = wf.org
                      AND m2."userId" = nullif(current_setting('app.user_id', true), '')
                      AND m2.role IN ('owner', 'admin')
                  )
                  OR EXISTS (
                    SELECT 1 FROM torchling_governance.ai_organizations ao3
                    WHERE ao3.org = wf.org
                      AND ao3.owner_id = nullif(current_setting('app.user_id', true), '')
                      AND ao3.space_id = ANY(wf.involved_space_ids)
                  )
                  OR EXISTS (
                    SELECT 1 FROM public.space_members sm3
                    WHERE sm3."organizationId" = wf.org
                      AND sm3."userId" = nullif(current_setting('app.user_id', true), '')
                      AND sm3.role = 'owner'
                      AND sm3."spaceId" = ANY(wf.involved_space_ids)
                      AND NOT EXISTS (
                        SELECT 1 FROM torchling_governance.ai_organizations ao4
                        WHERE ao4.space_id = sm3."spaceId"
                      )
                  )
                )
            )
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS tl_outbox_update ON torchling_governance.a_bot_external_outbox;
CREATE POLICY tl_outbox_update ON torchling_governance.a_bot_external_outbox
  FOR UPDATE TO rakazo_app
  USING (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_external_outbox.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_bot_external_outbox.status = 'pending'
      OR (
        a_bot_external_outbox.status = 'dead_letter'
        AND EXISTS (
          SELECT 1 FROM public.member m
          JOIN public."user" u ON u.id = m."userId"
          WHERE m."organizationId" = a_bot_external_outbox.org_id
            AND m."userId" = nullif(current_setting('app.user_id', true), '')
            AND u."deactivatedAt" IS NULL
            AND m.role IN ('owner', 'admin')
        )
      )
    )
  )
  WITH CHECK (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_external_outbox.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_external_outbox.status = 'superseded'
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
