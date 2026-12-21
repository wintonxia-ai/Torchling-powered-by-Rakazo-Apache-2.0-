# 内存 PostgreSQL 权限快照

按实际有效权限统计。* 表示整表权限，空列表示无授权。仅对应本次测试夹具。

| 表或视图 | 角色 | SELECT | INSERT | UPDATE | DELETE | RLS / FORCE | 策略 | 触发器 |
|---|---|---|---|---|---|---|---|---|
| public.agent_imports | rakazo_app | * |  |  |  | false / false |  |  |
| public.agent_imports | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| public.api_keys | rakazo_app |  |  |  |  | false / false |  |  |
| public.api_keys | torchling_workspace_reader | id,referenceId,enabled,expiresAt |  | id |  | false / false |  |  |
| public.bots | rakazo_app | * |  | updatedAt,instructions |  | true / false | bots_tenant, torchling_private_role_bot, torchling_private_role_lock | keep_main_bot_active, public_bot_space_boundary, torchling_company_computer |
| public.bots | torchling_workspace_reader | id,spaceId,userId,name,archivedAt |  | id |  | true / false | bots_tenant, torchling_private_role_bot, torchling_private_role_lock | keep_main_bot_active, public_bot_space_boundary, torchling_company_computer |
| public.computers | rakazo_app |  |  |  |  | false / false |  |  |
| public.computers | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| public.member | rakazo_app | * |  | role |  | false / false |  |  |
| public.member | torchling_workspace_reader | organizationId,userId,role |  | userId |  | false / false |  |  |
| public.messages | rakazo_app |  |  |  |  | false / false |  | torchling_company_dm_only |
| public.messages | torchling_workspace_reader |  |  |  |  | false / false |  | torchling_company_dm_only |
| public.organization | rakazo_app |  |  |  |  | false / false |  |  |
| public.organization | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| public.organization_model_connections | rakazo_app |  |  |  |  | false / false |  |  |
| public.organization_model_connections | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| public.runs | rakazo_app |  |  |  |  | false / false |  |  |
| public.runs | torchling_workspace_reader | id,botId,userId,spaceId,threadId,taskId,leaseOwner,leaseFence,leaseExpiresAt |  | id |  | false / false |  |  |
| public.session | rakazo_app | * |  | expiresAt |  | false / false |  |  |
| public.session | torchling_workspace_reader | id,userId,expiresAt,activeOrganizationId |  | id |  | false / false |  |  |
| public.space_members | rakazo_app | * |  |  |  | false / false |  | public_bot_space_membership |
| public.space_members | torchling_workspace_reader | spaceId,userId,role,organizationId |  | userId |  | false / false |  | public_bot_space_membership |
| public.space_setting_overrides | rakazo_app |  |  |  |  | false / false |  |  |
| public.space_setting_overrides | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| public.spaces | rakazo_app | * |  | name |  | false / false |  |  |
| public.spaces | torchling_workspace_reader | id,organizationId,pausedAt,deletingAt |  | id |  | false / false |  |  |
| public.tasks | rakazo_app |  |  |  |  | false / false |  |  |
| public.tasks | torchling_workspace_reader | id,botId,userId,spaceId,threadId |  | id |  | false / false |  |  |
| public.taught_skills | rakazo_app | * |  |  |  | false / false |  |  |
| public.taught_skills | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| public.threads | rakazo_app |  |  |  |  | false / false |  |  |
| public.threads | torchling_workspace_reader | id,spaceId,userId,botId |  | id |  | false / false |  |  |
| public.usage_records | rakazo_app |  |  |  |  | false / false |  | torchling_usage_org |
| public.usage_records | torchling_workspace_reader |  |  |  |  | false / false |  | torchling_usage_org |
| public.user | rakazo_app | * |  | name |  | false / false |  |  |
| public.user | torchling_workspace_reader | id,deactivatedAt |  | id |  | false / false |  |  |
| torchling_governance.ai_org_changes | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.ai_org_changes | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.ai_org_members | rakazo_app | ai_org,bot | ai_org,bot,template_id,template_revision |  |  | false / false |  | a01_home_guard |
| torchling_governance.ai_org_members | torchling_workspace_reader |  |  |  |  | false / false |  | a01_home_guard |
| torchling_governance.ai_organizations | rakazo_app | id,org,owner_id,space_id,leader,is_default,request_id | id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id |  |  | false / false |  | a01_home_guard |
| torchling_governance.ai_organizations | torchling_workspace_reader | id,org,owner_id,space_id |  |  |  | false / false |  | a01_home_guard |
| torchling_governance.appointment_audit | rakazo_app |  |  |  |  | false / false |  | immutable_appointment_audit |
| torchling_governance.appointment_audit | torchling_workspace_reader | trace_id,request_id,action,reason,mandate,recorded_at | trace_id,request_id,actor,action,reason,digest,person_id,mandate,platform_user_id |  |  | false / false |  | immutable_appointment_audit |
| torchling_governance.appointment_people | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.appointment_people | torchling_workspace_reader | principal_id,person_id |  | principal_id |  | false / false |  |  |
| torchling_governance.appointments | rakazo_app |  |  |  |  | false / false |  | preserve_appointment |
| torchling_governance.appointments | torchling_workspace_reader | * | * | state |  | false / false |  | preserve_appointment |
| torchling_governance.bot_dm | rakazo_app | * | org,bot,member_id | member_id |  | false / false |  |  |
| torchling_governance.bot_dm | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.bot_dm_model_consents | rakazo_app | * | conversation,membership,space,recipient,version | version,granted_at |  | false / false |  |  |
| torchling_governance.bot_dm_model_consents | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.bot_dm_review_log | rakazo_app |  | reviewer,conversation,reason |  |  | false / false |  |  |
| torchling_governance.bot_dm_review_log | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.bot_dm_turn | rakazo_app | * | conversation,nonce,prompt,answer,state,model_connection | answer,state |  | false / false |  |  |
| torchling_governance.bot_dm_turn | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.bot_draft_audit | rakazo_app |  |  |  |  | false / false |  | immutable_draft_audit |
| torchling_governance.bot_draft_audit | torchling_workspace_reader | trace_id,phase,grant_id,reason,revision,epoch,recorded_at |  |  |  | false / false |  | immutable_draft_audit |
| torchling_governance.bot_draft_jobs | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.bot_draft_jobs | torchling_workspace_reader | trace_id,grant_id,space_id,project_id |  |  |  | false / false |  |  |
| torchling_governance.bot_file_grant_event | rakazo_app | * |  |  |  | true / false | bot_file_grant_event_read, bot_file_grant_event_read_system | immutable_bot_file_grant_event |
| torchling_governance.bot_file_grant_event | torchling_workspace_reader |  |  |  |  | true / false | bot_file_grant_event_read, bot_file_grant_event_read_system | immutable_bot_file_grant_event |
| torchling_governance.bot_file_grants | rakazo_app | * | * | revision,revoked_by,revoked_at,revoke_request_id,revoke_command_hash |  | true / false | bot_file_grant_grant, bot_file_grant_grant_system, bot_file_grant_read, bot_file_grant_read_system, bot_file_grant_revoke, bot_file_grant_revoke_system | bot_file_grant_recorded, bot_file_grant_revocation_recorded |
| torchling_governance.bot_file_grants | torchling_workspace_reader |  |  |  |  | true / false | bot_file_grant_grant, bot_file_grant_grant_system, bot_file_grant_read, bot_file_grant_read_system, bot_file_grant_revoke, bot_file_grant_revoke_system | bot_file_grant_recorded, bot_file_grant_revocation_recorded |
| torchling_governance.bot_file_references | rakazo_app | * | * |  |  | true / false | bot_file_reference_insert, bot_file_reference_insert_system, bot_file_reference_read, bot_file_reference_read_system |  |
| torchling_governance.bot_file_references | torchling_workspace_reader |  |  |  |  | true / false | bot_file_reference_insert, bot_file_reference_insert_system, bot_file_reference_read, bot_file_reference_read_system |  |
| torchling_governance.bot_role_proposals | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.bot_role_proposals | torchling_workspace_reader | id,org,applicant,name,duties,status,created_at,definition | id,org,source_bot,applicant,name,duties,definition | status,decided_by,decided_at |  | false / false |  |  |
| torchling_governance.bot_spec_grants | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.bot_spec_grants | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.bot_specs | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.bot_specs | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.chat_dispatch | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.chat_dispatch | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.chat_model_choice | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.chat_model_choice | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.chat_task_grants | rakazo_app |  |  |  |  | false / false |  | immutable_task_binding |
| torchling_governance.chat_task_grants | torchling_workspace_reader | native_task_id,grant_id,revision,epoch |  | native_task_id |  | false / false |  | immutable_task_binding |
| torchling_governance.chat_tool_events | rakazo_app |  |  |  |  | false / false |  | immutable_chat_tool_audit |
| torchling_governance.chat_tool_events | torchling_workspace_reader |  |  |  |  | false / false |  | immutable_chat_tool_audit |
| torchling_governance.company_approval_rule | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.company_approval_rule | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.company_review_mode | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.company_review_mode | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.company_voice | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.company_voice | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.company_workspaces | rakazo_app | * |  |  |  | false / false |  |  |
| torchling_governance.company_workspaces | torchling_workspace_reader | org,shared |  | org |  | false / false |  |  |
| torchling_governance.current_private_coordinators | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.current_private_coordinators | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.directory_credentials | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.directory_credentials | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.dm_review_scope | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.dm_review_scope | torchling_workspace_reader | org,reviewer,conversations |  |  |  | false / false |  |  |
| torchling_governance.download_audit | rakazo_app |  |  |  |  | false / false |  | immutable_download_audit |
| torchling_governance.download_audit | torchling_workspace_reader |  |  |  |  | false / false |  | immutable_download_audit |
| torchling_governance.draft_attempt_events | rakazo_app |  |  |  |  | false / false |  | immutable_draft_attempt |
| torchling_governance.draft_attempt_events | torchling_workspace_reader |  |  |  |  | false / false |  | immutable_draft_attempt |
| torchling_governance.draft_downloads | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.draft_downloads | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.enterprise_standard_versions | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.enterprise_standard_versions | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.global_thaw_approvals | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.global_thaw_approvals | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.grant_revocations | rakazo_app |  |  |  |  | false / false |  | immutable_revocation |
| torchling_governance.grant_revocations | torchling_workspace_reader | grant_id,trace_id,revocation_epoch |  |  |  | false / false |  | immutable_revocation |
| torchling_governance.hold_authorities | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.hold_authorities | torchling_workspace_reader | human_id,role,project_id |  | human_id |  | false / false |  |  |
| torchling_governance.hold_events | rakazo_app |  |  |  |  | false / false |  | current_hold_authority, immutable_hold_events |
| torchling_governance.hold_events | torchling_workspace_reader | * | scope,target,version,frozen,reason,actor_id,approval_id |  |  | false / false |  | current_hold_authority, immutable_hold_events |
| torchling_governance.hold_requests | rakazo_app |  |  |  |  | false / false |  | immutable_hold_requests |
| torchling_governance.hold_requests | torchling_workspace_reader |  | * |  |  | false / false |  | immutable_hold_requests |
| torchling_governance.main_bot_deliveries | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.main_bot_deliveries | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.model_cny_rate | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.model_cny_rate | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.organizations | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.organizations | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.personal_workspaces | rakazo_app | org,uid,space,main_bot | org,uid,space | main_bot |  | false / false |  | a01_home_guard, bind_main_bot, record_private_main_role |
| torchling_governance.personal_workspaces | torchling_workspace_reader | org,uid,space,main_bot |  |  |  | false / false |  | a01_home_guard, bind_main_bot, record_private_main_role |
| torchling_governance.position_versions | rakazo_app |  |  |  |  | false / false |  | immutable_position |
| torchling_governance.position_versions | torchling_workspace_reader | * |  |  |  | false / false |  | immutable_position |
| torchling_governance.principals | rakazo_app |  |  |  |  | false / false |  | protect_principal, require_public_roster |
| torchling_governance.principals | torchling_workspace_reader | principal_id,organization_id,kind,platform,platform_account_id,bot_id,owner_id,status,verification_reference |  | principal_id,status |  | false / false |  | protect_principal, require_public_roster |
| torchling_governance.private_bot_positions | rakazo_app | bot,owner_id,space_id,roles | bot,owner_id,space_id,roles,revision |  |  | false / false |  | a01_home_guard, record_private_position |
| torchling_governance.private_bot_positions | torchling_workspace_reader | bot,owner_id,space_id,roles,revision | bot,owner_id,space_id,roles,revision | roles,revision |  | false / false |  | a01_home_guard, record_private_position |
| torchling_governance.private_position_records | rakazo_app | bot,role_id,active | bot,role_id,active,created_at | active,updated_at |  | false / false |  | a01_home_guard |
| torchling_governance.private_position_records | torchling_workspace_reader | bot,role_id,active | bot,role_id,active,created_at | active,updated_at |  | false / false |  | a01_home_guard |
| torchling_governance.private_skill_workspaces | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.private_skill_workspaces | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.project_drafts | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.project_drafts | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.project_events | rakazo_app |  |  |  |  | false / false |  | immutable_project_events |
| torchling_governance.project_events | torchling_workspace_reader |  |  |  |  | false / false |  | immutable_project_events |
| torchling_governance.project_grants | rakazo_app |  |  |  |  | false / false |  | bind_grant_authority, public_grant_position |
| torchling_governance.project_grants | torchling_workspace_reader | grant_id,principal_id,project_id,task_id,policy_version,approved_by,valid_from,expires_at,operations,prohibitions,revision,revocation_epoch,status,source_epoch,roster_version |  | grant_id |  | false / false |  | bind_grant_authority, public_grant_position |
| torchling_governance.project_sources | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.project_sources | torchling_workspace_reader | project_id,enabled,version,highest_seen,authority_epoch,owner_id,state,valid_until |  | project_id |  | false / false |  |  |
| torchling_governance.provider_dispatch_events | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.provider_dispatch_events | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.public_bot_catalog | rakazo_app | * |  |  |  | false / false |  |  |
| torchling_governance.public_bot_catalog | torchling_workspace_reader | * |  |  |  | false / false |  |  |
| torchling_governance.public_bot_files | rakazo_app | * | bot,name,contents,publisher |  | * | false / false |  |  |
| torchling_governance.public_bot_files | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.public_bot_guides | rakazo_app | * | bot,responsibilities,collaboration,example,revision | responsibilities,collaboration,example,revision |  | false / false |  |  |
| torchling_governance.public_bot_guides | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.public_bot_resource_spaces | rakazo_app | * | bot,org,space |  |  | false / false |  |  |
| torchling_governance.public_bot_resource_spaces | torchling_workspace_reader | bot,org,space |  | bot |  | false / false |  |  |
| torchling_governance.public_roster | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.public_roster | torchling_workspace_reader | * | * | version,position_id,request_id |  | false / false |  |  |
| torchling_governance.rakazo_organization_binding | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.rakazo_organization_binding | torchling_workspace_reader | organization_id,platform_organization_id |  | organization_id |  | false / false |  |  |
| torchling_governance.representative_posts | rakazo_app | * | bot,request,brief,skills | brief,skills,recipients,revision,selected_by,selected_at |  | false / false |  |  |
| torchling_governance.representative_posts | torchling_workspace_reader | bot,request,recipients |  | bot |  | false / false |  |  |
| torchling_governance.source_owners | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.source_owners | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.task_access_events | rakazo_app |  |  |  |  | false / false |  | immutable_task_access |
| torchling_governance.task_access_events | torchling_workspace_reader |  |  |  |  | false / false |  | immutable_task_access |
| torchling_governance.task_role_bindings | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.task_role_bindings | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.team_workflow_confirmations | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.team_workflow_confirmations | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.usage_record_org | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.usage_record_org | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.work_assignments | rakazo_app | * | * |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_assignments | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_deliveries | rakazo_app | * | * |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_deliveries | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_events | rakazo_app | * | * |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_events | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_orders | rakazo_app | * | * | reviewer_id,reviewer_name,state,revision,current_delivery_id,updated_at |  | true / false | work_space, work_system |  |
| torchling_governance.work_orders | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system |  |
| torchling_governance.work_previews | rakazo_app | * | * | * |  | true / false | work_space, work_system |  |
| torchling_governance.work_previews | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system |  |
| torchling_governance.work_review_events | rakazo_app |  |  |  |  | true / false |  | immutable_work_review_event |
| torchling_governance.work_review_events | torchling_workspace_reader |  |  |  |  | true / false |  | immutable_work_review_event |
| torchling_governance.work_reviews | rakazo_app | * | * |  |  | true / false | work_space, work_system | guard_work_review, immutable_work_record |
| torchling_governance.work_reviews | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system | guard_work_review, immutable_work_record |
| torchling_governance.work_run_grants | rakazo_app | * | * |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.work_run_grants | torchling_workspace_reader |  |  |  |  | true / false | work_space, work_system | immutable_work_record |
| torchling_governance.workflow_artifacts | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_artifacts | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_coordinators | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_coordinators | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_design_events | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_design_events | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_draft_revisions | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_draft_revisions | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_events | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_events | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_instances | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_instances | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_node_runs | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_node_runs | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_releases | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_releases | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_returns | rakazo_app |  |  |  |  | false / false |  |  |
| torchling_governance.workflow_returns | torchling_workspace_reader |  |  |  |  | false / false |  |  |
| torchling_governance.workspace_requests | rakazo_app | id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch,state,result_id,decided_by,created_at,decided_at |  |  |  | false / false |  |  |
| torchling_governance.workspace_requests | torchling_workspace_reader | id,org,applicant,kind,source,snapshot,audience,authority_epoch,state,result_id |  |  |  | false / false |  |  |

## 双跑、对象摘要、序列与函数

```json
{
 "who": [
  {
   "current_user": "rakazo_app",
   "session_user": "rakazo_app",
   "rolsuper": false,
   "rolbypassrls": false
  }
 ],
 "matrix": [
  {
   "pass": 1,
   "rows": 592,
   "hash": "19fef3d2873b0ef8dbe7863494e105c0227031c3fbdeaf98700f97019d2f883c"
  },
  {
   "pass": 2,
   "rows": 592,
   "hash": "19fef3d2873b0ef8dbe7863494e105c0227031c3fbdeaf98700f97019d2f883c"
  }
 ],
 "denies": {
  "project_sources": "42501",
  "principals": "42501",
  "rakazo_organization_binding": "42501"
 },
 "statements": [
  {
   "file": "migrations/001-identities.sql",
   "sha256": "d543974fb604a2ea4699795aaa6fad6307f6f590adae809f171c589c57e3dbdc",
   "completed": true
  },
  {
   "file": "migrations/002-project-grants.sql",
   "sha256": "8480e776d52128830ac066a249ff093a19f4b33878596172d0f7376983988ca2",
   "completed": true
  },
  {
   "file": "migrations/003-bot-drafts.sql",
   "sha256": "6418fcf3d648a42d3858fdda9b1c4b626ff5f03736cf84983468dd4503df3912",
   "completed": true
  },
  {
   "file": "migrations/004-chat-drafts.sql",
   "sha256": "7ef36190213438323848e4a1591a731846dca0f6ed70d121b0d361c3bf06e048",
   "completed": true
  },
  {
   "file": "migrations/005-chat-dispatch.sql",
   "sha256": "231740bbe8ca5a118c9fdf8819fae3c475abcad5774eb8a2b87b08ab483dfb1a",
   "completed": true
  },
  {
   "file": "migrations/006-task-access.sql",
   "sha256": "e6aec3bd7c3221f9e7d62eacca64fea84d5a21be9b86de8accc1fe12af9bba8b",
   "completed": true
  },
  {
   "file": "migrations/007-execution-holds.sql",
   "sha256": "b2681620bcc7408336bfe800834a2e1ca1e95a2e7769d871a485d0cdf78ebd09",
   "completed": true
  },
  {
   "file": "migrations/008-draft-downloads.sql",
   "sha256": "0b169804d2406a5b583113ab76404cc0cb196075ca54e9f2dae6fd1d3dcf3991",
   "completed": true
  },
  {
   "file": "migrations/009-project-authority.sql",
   "sha256": "946c50c31f7c8e9a8beb38e676d14e0e01fbb10fda37274c68cbe8fc9f407245",
   "completed": true
  },
  {
   "file": "migrations/010-hold-requests.sql",
   "sha256": "07f6bbbf54a1baf13cc580cc3d7423bebfd4337eac51717832cab6cf6efb287f",
   "completed": true
  },
  {
   "file": "migrations/011-draft-retry.sql",
   "sha256": "52a468258e89f9bf810aad7350d9dd2b5385afc689da9d39104d790524546d7c",
   "completed": true
  },
  {
   "file": "migrations/012-public-appointments.sql",
   "sha256": "bef28e67ef836efe816693e150a92924061e998463133c81b02b4bc8bbfccec5",
   "completed": true
  },
  {
   "file": "migrations/013-appointment-admin-session.sql",
   "sha256": "f98450c7c6649cc5344bb0f4451eccb0ce82557a2145b4ea9b0ab8a1adffb0fc",
   "completed": true
  },
  {
   "file": "company-workspaces.sql",
   "sha256": "07899abcffb41a3ece33c5f5000576e2fa3effb86b7eead291b54893c9c09af3",
   "completed": true
  },
  {
   "file": "private-positions.sql",
   "sha256": "04deacffe5843810086815f2052019f93882386817b5505990fd62414be5fc36",
   "completed": true
  },
  {
   "file": "company-workspaces.sql",
   "sha256": "07899abcffb41a3ece33c5f5000576e2fa3effb86b7eead291b54893c9c09af3",
   "completed": true
  },
  {
   "file": "torchling-governance-access.sql",
   "sha256": "7eca5edf69f5b806eb0752478bc65a7756da6a28c01a60b916ac5f3cd5b5be89",
   "completed": true
  },
  {
   "file": "torchling-governance-access.sql",
   "sha256": "7eca5edf69f5b806eb0752478bc65a7756da6a28c01a60b916ac5f3cd5b5be89",
   "completed": true
  },
  {
   "file": "appointments/torchling-position-writes.sql",
   "sha256": "1e395c19a3a2bb56f93b1934816c1cd98c0a1d5ba22276ea0e5ebf4632e1f6e6",
   "completed": true
  },
  {
   "file": "torchling-governance-access.sql",
   "sha256": "7eca5edf69f5b806eb0752478bc65a7756da6a28c01a60b916ac5f3cd5b5be89",
   "completed": true
  },
  {
   "file": "appointments/torchling-position-writes.sql",
   "sha256": "1e395c19a3a2bb56f93b1934816c1cd98c0a1d5ba22276ea0e5ebf4632e1f6e6",
   "completed": true
  },
  {
   "file": "company-private-chat.sql",
   "sha256": "a2c9e2c97c1d3b0b0eaee7d5d035905b5e8298a0e4f7b897afb744e35c348b59",
   "completed": true
  },
  {
   "file": "torchling-bot-access.sql",
   "sha256": "84c19d30e88dfde5b52333579afecb8e3dfd6acd9e0e3a187b655dcf635908b9",
   "completed": true
  },
  {
   "file": "workflow-drafts.sql",
   "sha256": "79cf3070579a1f1fce3ee775f90e9f80ce9625e1077e1dd968a48c7ce3736916",
   "completed": true
  },
  {
   "file": "torchling-work.sql",
   "sha256": "8b14e1e1880731750e7c0b32691b577ab6aee5c44ec5b649d6ed69a85ecc4c1a",
   "completed": true
  },
  {
   "file": "torchling-work-review-guard.sql",
   "sha256": "2cdd68446e2f71cf72d460f403f12ed9ae50dbc55488e3df976bbb65fdccb0b1",
   "completed": true
  }
 ],
 "sequences": [
  {
   "relname": "bot_dm_review_log_id_seq",
   "app_usage": false,
   "reader_usage": false
  },
  {
   "relname": "bot_dm_turn_seq_seq",
   "app_usage": false,
   "reader_usage": false
  },
  {
   "relname": "work_review_events_ordinal_seq",
   "app_usage": false,
   "reader_usage": false
  },
  {
   "relname": "workflow_events_sequence_seq",
   "app_usage": false,
   "reader_usage": false
  }
 ],
 "funcs": [
  {
   "proname": "gov_actor",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": false
  },
  {
   "proname": "gov_bots",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": false
  },
  {
   "proname": "gov_decide_role",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_decisions",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_draft",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_employee",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_hold",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_hold_log",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_identity",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_pending_role_names",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_positions",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_private_roles",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_proposals",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_requests",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_review_scope",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_save_roles",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_subjects",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_submit_role",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_task_grant",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "gov_transition",
   "owner": "torchling_workspace_reader",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  },
  {
   "proname": "work_review_ledger",
   "owner": "fixture_owner",
   "prosecdef": true,
   "proconfig": [
    "search_path=pg_catalog, pg_temp"
   ],
   "executable": true
  }
 ]
}
```
