BEGIN;
SET LOCAL lock_timeout = '4s';
-- DBA installs the NOLOGIN role first. Keep the existing policy expressions
-- and all their original grantees. Column ACLs limit each operation.

GRANT SELECT (id, org, involved_space_ids)
 ON torchling_governance.a_cross_org_workflows TO tl_w5_base;
ALTER POLICY cwf_workflow_read ON torchling_governance.a_cross_org_workflows
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, org, target_space_id, approval_state, delivery_state)
 ON torchling_governance.a_cross_org_run_deliveries TO tl_w5_base;
ALTER POLICY cwf_delivery_read ON torchling_governance.a_cross_org_run_deliveries
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, delivery_id, artifact_version, artifact_hash, delivered_payload_json)
 ON torchling_governance.a_cross_org_run_delivery_payloads TO tl_w5_base;
ALTER POLICY cwf_delivery_payload_read ON torchling_governance.a_cross_org_run_delivery_payloads
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, org, space_id, work_id, dispatch_id, actor_id, member_bot_id, state, active_attempt_no)
 ON torchling_governance.a_work_delegations TO tl_w5_base;
ALTER POLICY work_delegation_scope ON torchling_governance.a_work_delegations
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, org, space_id, work_id, delegation_id, attempt_no, state, child_task_id, child_run_id, member_bot_id)
 ON torchling_governance.a_work_delegation_attempts TO tl_w5_base;
ALTER POLICY work_delegation_scope ON torchling_governance.a_work_delegation_attempts
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, grantee_user_id, object_type, object_id, permission, revoked_at)
 ON torchling_governance.a_w5_object_grants TO tl_w5_base;
ALTER POLICY w5_grant_read ON torchling_governance.a_w5_object_grants
 TO rakazo_app, rakazo_w5_goal_complete, rakazo_w5_reminder_worker, rakazo_w5_schedule, tl_w5_base;

GRANT SELECT (org, space_id, work_id, assignment_version, assigned_user_id, task_no),
      UPDATE (updated_at)
 ON torchling_governance.a_w5_work_extensions TO tl_w5_base;
ALTER POLICY w5_work_ext_read ON torchling_governance.a_w5_work_extensions
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_work_ext_update ON torchling_governance.a_w5_work_extensions
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, work_id, creator_id),
      INSERT (work_id, org, space_id, creator_id, reviewer_id, task_no, display_title, assignment_version, assigned_user_id, work_status)
 ON torchling_governance.a_w5_work_schedules TO tl_w5_base;
ALTER POLICY w5_sched_insert ON torchling_governance.a_w5_work_schedules
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_sched_read ON torchling_governance.a_w5_work_schedules
 TO rakazo_app, rakazo_w5_schedule, tl_w5_base;

GRANT SELECT (routine_id, space_id, status, confirmed_rule_updated_at)
 ON torchling_governance.a_w5_routine_confirmations TO tl_w5_base;
ALTER POLICY w5_rc_read ON torchling_governance.a_w5_routine_confirmations
 TO rakazo_app, tl_w5_base;

GRANT SELECT (work_id, org, space_id, roles_json, required_slots, visibility_mode, max_steps, max_parallel, max_rounds, on_gap_action, max_duration_sec)
 ON torchling_governance.a_w5_collab_configs TO tl_w5_base;
ALTER POLICY w5_collab_cfg_read ON torchling_governance.a_w5_collab_configs
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, org, space_id, work_id, dispatch_id, round_no, global_round_seq, prev_round_id, opening_streak, previous_seq, eligible_streak, mechanism, metric_score, improved, no_improve_streak, state, best_output_ref, uncovered_gaps, created_at, closed_at),
      UPDATE (metric_score, improved, no_improve_streak, state, closed_at, uncovered_gaps)
 ON torchling_governance.a_w5_collab_rounds TO tl_w5_base;
ALTER POLICY w5_collab_round_read ON torchling_governance.a_w5_collab_rounds
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_collab_round_update ON torchling_governance.a_w5_collab_rounds
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, org, space_id, work_id, dispatch_id, round_no, slot_key, member_bot_id, run_role, lock_state, draft_version, body_digest, locked_at),
      UPDATE (lock_state, body_digest)
 ON torchling_governance.a_w5_collab_seal_status TO tl_w5_base;
ALTER POLICY w5_seal_stat_lock ON torchling_governance.a_w5_collab_seal_status
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_seal_stat_read ON torchling_governance.a_w5_collab_seal_status
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, work_id, dispatch_id, round_no, decision_kind),
      INSERT (org, space_id, work_id, dispatch_id, round_no, id, decision_kind, included_seal_status_ids, locked_digests, target_version, coordinator_actor_id, affected_bot_id, exposure_channel)
 ON torchling_governance.a_w5_collab_seal_decisions TO tl_w5_base;
ALTER POLICY w5_seal_dec_insert ON torchling_governance.a_w5_collab_seal_decisions
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_seal_dec_read ON torchling_governance.a_w5_collab_seal_decisions
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, work_id, dispatch_id, round_no, slot_key, claimed_by_bot_id)
 ON torchling_governance.a_w5_collab_board_items TO tl_w5_base;
ALTER POLICY w5_board_read ON torchling_governance.a_w5_collab_board_items
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, work_id, dispatch_id, round_no, slot_key, legacy_attempt_id, child_run_id, actor_bot_id, lineage_verified, is_current_attempt)
 ON torchling_governance.a_w5_collab_lineage TO tl_w5_base;
ALTER POLICY w5_lineage_read ON torchling_governance.a_w5_collab_lineage
 TO rakazo_app, tl_w5_base;

GRANT SELECT (goal_id, org, space_id, owner_id, goal_no, criteria_version, date_version, goal_status, assignment_version),
      UPDATE (criteria_version, updated_at)
 ON torchling_governance.a_w5_goal_extensions TO tl_w5_base;
ALTER POLICY w5_goal_ext_read ON torchling_governance.a_w5_goal_extensions
 TO rakazo_app, rakazo_w5_goal_complete, tl_w5_base;
ALTER POLICY w5_goal_ext_update ON torchling_governance.a_w5_goal_extensions
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, goal_id, id, title, planned_local_date, space_tz, date_version, linked_work_ids),
      INSERT (id, org, space_id, goal_id, title, planned_local_date, space_tz, checklist_json, owner_user_id, linked_work_ids),
      UPDATE (title, checklist_json, owner_user_id, linked_work_ids, updated_at, planned_local_date, space_tz, date_version)
 ON torchling_governance.a_w5_goal_milestones TO tl_w5_base;
ALTER POLICY w5_ms_insert ON torchling_governance.a_w5_goal_milestones
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_ms_read ON torchling_governance.a_w5_goal_milestones
 TO rakazo_app, rakazo_w5_schedule, tl_w5_base;
ALTER POLICY w5_ms_update ON torchling_governance.a_w5_goal_milestones
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, goal_id, criteria_version, criterion_key, title, evidence_requirement, required_work_ids),
      INSERT (id, org, space_id, goal_id, criteria_version, criterion_key, title, evidence_requirement, required_work_ids)
 ON torchling_governance.a_w5_goal_criteria TO tl_w5_base;
ALTER POLICY w5_crit_insert ON torchling_governance.a_w5_goal_criteria
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_crit_read ON torchling_governance.a_w5_goal_criteria
 TO rakazo_app, tl_w5_base;

GRANT SELECT (object_type, object_id, supplement_version),
      INSERT (id, org, space_id, object_type, object_id, supplement_version, object_revision, origin_channel, origin_thread_id, diff_summary, authoritative_body_digest, actor_id, request_id)
 ON torchling_governance.a_w5_work_supplements TO tl_w5_base;
ALTER POLICY w5_supp_insert ON torchling_governance.a_w5_work_supplements
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_supp_read ON torchling_governance.a_w5_work_supplements
 TO rakazo_app, tl_w5_base;

GRANT SELECT (org, space_id, goal_id, criteria_version, criterion_id, id, evidence_version, source_work_id, source_dispatch_id, source_attempt_id, source_delivery_id, source_cwf_delivery_id, artifact_ref, artifact_version, content_digest, submitter_kind, submitter_id, delegated_by_user_id),
      INSERT (org, space_id, goal_id, criteria_version, criterion_id, id, evidence_version, source_work_id, source_dispatch_id, source_attempt_id, source_delivery_id, source_cwf_delivery_id, artifact_ref, artifact_version, content_digest, submitter_kind, submitter_id, delegated_by_user_id)
 ON torchling_governance.a_w5_goal_evidence TO tl_w5_base;
ALTER POLICY w5_ev_insert ON torchling_governance.a_w5_goal_evidence
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_ev_read ON torchling_governance.a_w5_goal_evidence
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, org, space_id, goal_id, evidence_id, evidence_version, withdrawn_by, reason),
      INSERT (id, org, space_id, goal_id, criteria_version, criterion_id, evidence_id, evidence_version, withdrawn_by, reason)
 ON torchling_governance.a_w5_goal_evidence_withdrawals TO tl_w5_base;
ALTER POLICY w5_ev_wd_insert ON torchling_governance.a_w5_goal_evidence_withdrawals
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_ev_wd_read ON torchling_governance.a_w5_goal_evidence_withdrawals
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, evidence_id, decision, decision_version),
      INSERT (id, org, space_id, goal_id, criteria_version, criterion_id, evidence_id, evidence_version, decision_version, decision, reason, verified_by, request_id)
 ON torchling_governance.a_w5_goal_verifications TO tl_w5_base;
ALTER POLICY w5_ver_insert ON torchling_governance.a_w5_goal_verifications
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_ver_read ON torchling_governance.a_w5_goal_verifications
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, object_type, object_id)
 ON torchling_governance.a_w5_reminder_schedules TO tl_w5_base;
ALTER POLICY w5_rem_read ON torchling_governance.a_w5_reminder_schedules
 TO rakazo_app, rakazo_w5_goal_complete, rakazo_w5_schedule, tl_w5_base;

GRANT INSERT (id, org, space_id, batch_request_id, item_seq, replan_plan_id, replan_plan_version, replan_step_no, preview_token_digest, preview_expires_at, object_type, object_id, field_kind, choice, before_json, after_json, impact_digest, actor_id)
 ON torchling_governance.a_w5_reschedule_commits TO tl_w5_base;
ALTER POLICY w5_resched_insert ON torchling_governance.a_w5_reschedule_commits
 TO rakazo_app, rakazo_w5_schedule, tl_w5_base;

GRANT SELECT (id, org, plan_digest, plan_version, required_confirm_spaces, required_targets_json, state, created_by, dependencies_json),
      INSERT (id, org, plan_version, plan_digest, involved_space_ids, required_confirm_spaces, required_targets_json, dependencies_json, state, created_by)
 ON torchling_governance.a_w5_replan_plans TO tl_w5_base;
ALTER POLICY w5_replan_insert ON torchling_governance.a_w5_replan_plans
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_replan_read ON torchling_governance.a_w5_replan_plans
 TO rakazo_app, tl_w5_base;

GRANT SELECT (plan_id, plan_version, grantee_user_id, revoked_at, expires_at),
      INSERT (id, org, plan_id, plan_version, plan_digest, grantee_user_id, granted_by, expires_at)
 ON torchling_governance.a_w5_replan_coord_grants TO tl_w5_base;
ALTER POLICY w5_rcg_insert ON torchling_governance.a_w5_replan_coord_grants
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_rcg_read ON torchling_governance.a_w5_replan_coord_grants
 TO rakazo_app, tl_w5_base;

GRANT SELECT (plan_id, plan_version, space_id, confirmed_object_type, confirmed_object_id, authority_version, request_id, confirmed_at, confirmer_user_id),
      INSERT (id, org, plan_id, plan_version, plan_digest, space_id, confirmed_object_type, confirmed_object_id, milestone_goal_id, confirmer_user_id, authority_version, request_id)
 ON torchling_governance.a_w5_replan_confirmations TO tl_w5_base;
ALTER POLICY w5_rconf_insert ON torchling_governance.a_w5_replan_confirmations
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_rconf_read ON torchling_governance.a_w5_replan_confirmations
 TO rakazo_app, tl_w5_base;

GRANT SELECT (id, plan_id, plan_version, step_no, target_space_id, object_type, object_id, state, receipt_id, before_json, after_json, expected_date_version, failure_code),
      INSERT (id, org, plan_id, plan_version, plan_digest, step_no, target_space_id, object_type, object_id, expected_date_version, proposed_json, state)
 ON torchling_governance.a_w5_replan_steps TO tl_w5_base;
ALTER POLICY w5_rstep_insert ON torchling_governance.a_w5_replan_steps
 TO rakazo_app, tl_w5_base;
ALTER POLICY w5_rstep_read ON torchling_governance.a_w5_replan_steps
 TO rakazo_app, tl_w5_base;

DROP POLICY IF EXISTS narrow_w5_write ON torchling_governance.a_w5_work_extensions;
CREATE POLICY narrow_w5_write ON torchling_governance.a_w5_work_extensions AS RESTRICTIVE FOR UPDATE TO tl_w5_base
 USING (true) WITH CHECK (false);

DROP POLICY IF EXISTS narrow_w5_write ON torchling_governance.a_w5_collab_rounds;
CREATE POLICY narrow_w5_write ON torchling_governance.a_w5_collab_rounds AS RESTRICTIVE FOR UPDATE TO tl_w5_base
 USING (true) WITH CHECK (state = 'halted_no_solution' AND improved IS NULL AND metric_score IS NULL AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions d WHERE d.org=a_w5_collab_rounds.org AND d.space_id=a_w5_collab_rounds.space_id AND d.work_id=a_w5_collab_rounds.work_id AND d.dispatch_id=a_w5_collab_rounds.dispatch_id AND d.round_no=a_w5_collab_rounds.round_no AND d.decision_kind='switch_public_review'));

DROP POLICY IF EXISTS narrow_w5_write ON torchling_governance.a_w5_collab_seal_status;
CREATE POLICY narrow_w5_write ON torchling_governance.a_w5_collab_seal_status AS RESTRICTIVE FOR UPDATE TO tl_w5_base
 USING (true) WITH CHECK (lock_state='disqualified_exposed' AND locked_at IS NULL AND body_digest IS NOT NULL);

DROP POLICY IF EXISTS narrow_w5_write ON torchling_governance.a_w5_work_supplements;
CREATE POLICY narrow_w5_write ON torchling_governance.a_w5_work_supplements AS RESTRICTIVE FOR INSERT TO tl_w5_base
 WITH CHECK (object_type='goal' AND origin_channel='manual');

DROP POLICY IF EXISTS narrow_w5_write ON torchling_governance.a_w5_reschedule_commits;
CREATE POLICY narrow_w5_write ON torchling_governance.a_w5_reschedule_commits AS RESTRICTIVE FOR INSERT TO tl_w5_base
 WITH CHECK (object_type='milestone' AND field_kind='milestone_date');

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
