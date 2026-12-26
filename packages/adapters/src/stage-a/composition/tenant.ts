import { randomUUID } from "node:crypto";
import type { AgentRunModel } from "@rakazo/adapter-kit";
import {
  BotExternalIdentitySchema,
  LIVE_MEETING_SKILL_ID,
  LiveMeetingBotSeatSchema,
} from "@rakazo/contracts/live-meetings";
import type { Effect, ExecutionContext, Ref, Scope, Trace } from "@rakazo/contracts/stage-a";
import {
  DescriptionSchema,
  ExecutionContextSchema,
  IdSchema,
  PolicyLayersSchema,
  PositionPinSchema,
  RefSchema,
  RevisionSchema,
  ScopeSchema,
  StageAConfigSchema,
  sameRef,
  TraceSchema,
} from "@rakazo/contracts/stage-a";
import type { AccessFacts, Pool, PoolClient } from "@rakazo/db";
import { measurePosition, privatePosition, projectChatAccessSql, runAsTenant } from "@rakazo/db";
import {
  bindSchedule,
  bindScope,
  isEnterpriseStandardEvolutionEnabled,
  readable,
} from "@rakazo/db/stage-a";
import { z } from "zod";
import { readOnlyStorageNames } from "../../storage/storage.tool-definition.js";
import { COMFY_SKILL_TOOL_NAMES } from "../../tools/comfy-skill.tool-definition.js";
import { isProjectTool } from "../../tools/project-work/project-work.tool-definition.js";
import { checkAction } from "../access/check-action.js";
import { meetingReadArgs } from "../access/dispatch-guard.js";
import { meetingPosition, meetingStep, systemSlot } from "../access/position.prompt.js";
import { digest, reference } from "../intent/digest.js";
import { discussionPosition } from "./discussion.prompt.js";
import { isMeetingRead } from "./effective-policy.js";
import { loadOrgWorkflowContext } from "./org-workflow-context.js";
import { MANAGED_DESKTOP_ACTION_TOOLS } from "./paid-tools.js";
import { freezePersona, personaModeName } from "./persona-prompt.js";
import { requiredReplyMarker } from "./reply-marker.js";
import {
  compileDefaults,
  runtimeBot,
  runtimePosition,
  virtualMode,
  withoutPlaceholder,
} from "./runtime-defaults.js";
import {
  activeSources,
  currentPolicy,
  hasPublishedPolicy,
  policySlot,
  sourceBasis,
} from "./source-guard.js";

export const AI_ORG_COLLAB_TOOL_NAMES: ReadonlySet<string> = new Set([
  "message_bot",
  "handoff_to_bot",
]);

export type Caller = () => Promise<{
  actor: { userId: string; spaceId: string };
  sessionId: string;
} | null>;
export type Runtime = {
  pool: Pool;
  org: string;
  key: string;
  caller?: Caller;
  helperThread?: (scope: Scope, runId: string) => Promise<boolean>;
  signal: AbortSignal;
  policies?: unknown;
  reviewPolicies?: unknown;
  liveMeeting?: (
    db: PoolClient,
    scope: Scope,
    trace: Trace,
    sessionId: string,
  ) => Promise<MeetingGrant>;
};
export function transaction<T>(
  pool: Pool,
  scope: Scope,
  work: (db: PoolClient) => Promise<T>,
  billing = false,
) {
  return runAsTenant(scope, async () => {
    const db = await pool.connect();
    try {
      await db.query("begin");
      await bindScope(db, scope);
      const role = await db.query(
        "select current_user as role,current_setting('TimeZone') as zone",
      );
      if (
        role.rows[0]?.role !== (billing ? "rakazo_stage_a_billing" : "rakazo_app") ||
        role.rows[0].zone !== "UTC"
      )
        throw Error("数据库角色或时区未通过核验");
      const result = await work(db);
      await db.query("commit");
      return result;
    } catch (e) {
      await db.query("rollback");
      throw e;
    } finally {
      db.release();
    }
  });
}

export async function membership(r: Runtime, db: Pick<PoolClient, "query">, s: Scope) {
  r.signal.throwIfAborted();
  const actor = await r.caller?.();
  if (s.orgId !== r.org || (r.caller && (!actor || actor.actor.userId !== s.userId)))
    throw Error("登录身份与操作不一致");
  if (s.channel === "live_meeting" && (!actor?.sessionId || actor.actor.spaceId !== s.spaceId))
    throw Error("在线会议会话已失效");
  if (s.channel === "group" && (!actor?.sessionId || actor.actor.spaceId !== s.spaceId))
    throw Error("群讨论会话已失效");
  const values = [s.orgId, s.userId, s.spaceId, actor?.sessionId ?? null];
  const row = (
    await db.query(
      `select u.timezone,m.role,sm.role as space_role,
 exists(select 1 from torchling_governance.project_admin_grant g where g.org_id=$1 and g.user_id=$2 and g.project_id::text=$3 and g.revoked_at is null) project_admin,
 torchling_governance.org_action_policy($1,$2,$3) as policy
 from public.member m join public."user" u on u.id=m."userId" and u."deactivatedAt" is null
 join public.spaces s on s.id=$3 and s."organizationId"=m."organizationId" and s."pausedAt" is null and s."deletingAt" is null
 left join public.space_members sm on sm."userId"=u.id and sm."spaceId"=s.id and sm."organizationId"=m."organizationId"
 where m."organizationId"=$1 and u.id=$2 and m.role in ('owner','admin','member') and
 ($4::text is null or exists(select 1 from public.session se where se.id=$4 and se."userId"=u.id and se."expiresAt">now() and (se."activeOrganizationId" is null or se."activeOrganizationId"=$1)))`,
      values,
    )
  ).rows[0];
  if (!row) throw Error("企业或会话已失效");
  return row;
}

// Shared bots may select a published model, never a supervisor's personal connection.
export async function supervisionModel(
  db: Pick<PoolClient, "query">,
  org: string,
  space: string,
  bot: string,
) {
  const {
    rows: [choice],
  } = await db.query<{
    id: string;
    provider: string;
    modelId: string;
    thinkingLevel: string | null;
  }>(
    `select m.id,m.provider,m."modelId",m."thinkingLevel"
     from public.bots b join public.spaces s on s.id=b."spaceId" and s."organizationId"=$1
     join torchling_governance.platform_reply_models m on m."organizationId"=s."organizationId"
     where b.id=$3 and s.id=$2 and b."archivedAt" is null and s."pausedAt" is null and s."deletingAt" is null
       and (m.position=0 or (m.provider=b."modelProvider" and m."modelId"=b."modelId"))
     order by (m.provider=b."modelProvider" and m."modelId"=b."modelId") desc nulls last,m.position,m.id limit 1`,
    [org, space, bot],
  );
  if (!choice) throw Error("未配置督导答复模型");
  return choice;
}

export async function resolveModel(
  db: PoolClient,
  s: Scope,
  model: Pick<AgentRunModel, "id" | "provider" | "connectionId" | "acceptsImages">,
) {
  const id = model.connectionId?.replace(/^organization:/, "");
  if (!id) throw Error("缺少模型连接");
  if (s.channel === "supervision") {
    const current = await supervisionModel(db, s.orgId, s.spaceId, s.botId);
    if (
      current.id !== id ||
      model.connectionId !== `organization:${id}` ||
      current.modelId !== model.id ||
      current.provider !== model.provider
    )
      throw Error("督导答复模型已变化");
  }
  if (s.channel === "group" || s.channel === "live_meeting") {
    const main = await db.query(
      'select 1 from torchling_governance.platform_reply_models where "organizationId"=$1 and position=0 and id=$2 and provider=$3 and "modelId"=$4',
      [s.orgId, id, model.provider, model.id],
    );
    if (model.connectionId !== "organization:" + id || main.rowCount !== 1)
      throw Error("群讨论模型已变化");
  }
  const selected = (
    await db.query(
      `select c.id,c.provider,c."modelId",
 (select e."supportsImages" from torchling_governance.enterprise_role_models e where e."organizationId"=$1 and e.role='main' and (e.alias=c.id or e.id=c.id) and e.provider=c.provider and e."modelId"=c."modelId" limit 1) as "supportsImages"
 from (select id,provider,"modelId","organizationId" from torchling_governance.available_router_models union select id,provider,"modelId","organizationId" from torchling_governance.platform_reply_models) c where c."organizationId"=$1 and c.id=$2 and c.provider=$3 and c."modelId"=$4
 and exists(select 1 from public.member m where m."organizationId"=$1 and m."userId"=$5)
 and (exists(select 1 from torchling_governance.platform_reply_models m where m.id=c.id and m."organizationId"=$1)
 or exists(select 1 from public.space_members m where m."spaceId"=$6 and m."userId"=$5 and m."organizationModelConnectionId"=c.id))`,
      [s.orgId, id, model.provider, model.id, s.userId, s.spaceId],
    )
  ).rows[0];
  if (!selected) throw Error("模型未在本企业和工作区获准");
  const { supportsImages, ...refData } = selected;
  const vision = supportsImages === false ? false : model.acceptsImages === true;
  return { model: reference(model.id, "1", refData), vision };
}
// Group authorization never joins the bot's home workspace. Resolve the running
// mention again for every outbound check, including the serialized wire guard.
async function discussionAuthority(
  db: PoolClient,
  s: Scope,
  t: Trace,
  member: Awaited<ReturnType<typeof membership>>,
) {
  if (s.threadId !== t.runId || t.turnId !== t.runId) throw Error("群讨论回合无效");
  const {
    rows: [row],
  } = await db.query(
    `SELECT b.name,r.group_id,r.bot_participant_id,r.pause_version,p.participant_id,
      coalesce(ev.seq,0)::text AS epoch,ev.kind AS latest
    FROM torchling_discussion.replies r
    JOIN torchling_governance.group_readable_messages m ON m.group_id=r.group_id AND m.message_id=r.source_message_id AND m.author_id=$2
    JOIN torchling_governance.group_mentions x ON x.message_id=m.message_id AND x.participant_id=r.bot_participant_id
    JOIN torchling_governance.group_participants p ON p.group_id=r.group_id AND p.participant_id=m.author_period AND p.kind='human'
    JOIN torchling_governance.group_people($1,$3,$2) a ON a.id=p.subject_id AND a.id=$2 AND a.member_key=p.member_key
    JOIN LATERAL torchling_governance.group_bots(r.org,r.space_id,r.group_id) b ON b.participant_id=r.bot_participant_id AND b.id=$4
    LEFT JOIN torchling_discussion.switches sw ON sw.org=r.org AND sw.space_id=r.space_id AND sw.group_id=r.group_id
    LEFT JOIN LATERAL (SELECT seq,kind FROM torchling_governance.a_event
      WHERE org=$1 AND space_id=$3 AND recipient_ref=$2 AND stream_id='access:execution:'||$2
      AND kind IN ('execution-granted','execution-revoked') ORDER BY seq DESC LIMIT 1) ev ON true
    WHERE r.org=$1 AND r.space_id=$3 AND r.source_message_id=$5 AND r.state='running'
      AND 'discussion:'||r.source_message_id||':'||r.bot_participant_id::text||':'||extract(epoch from r.created_at)::text=$6
      AND r.created_at>clock_timestamp()-interval '1 minute'
      AND p.left_at IS NULL AND p.revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at)
      AND torchling_governance.group_management_open(r.org,r.space_id,r.group_id)
      AND sw.paused_at IS NULL AND coalesce(sw.pause_version,0)=r.pause_version`,
    [s.orgId, s.userId, s.spaceId, s.botId, t.messageId, t.runId],
  );
  if (!row || row.latest === "execution-revoked") throw Error("群讨论授权已失效");
  const identity = reference(s.userId, row.epoch, [s, member, row]);
  const { text: _text, ...content } = discussionPosition(row.name);
  const position = PositionPinSchema.parse({
    ...content,
    primary: { id: s.botId, rev: "1", digest: content.contentDigest },
    appointment: reference(row.bot_participant_id, String(row.pause_version), [
      row.group_id,
      s.botId,
      row.participant_id,
    ]),
    reason: "single",
    additions: [],
    locked: false,
  });
  return {
    member,
    row,
    position,
    identity,
    mode: virtualMode(),
    skills: [],
    instructions: "",
    projected: [],
  };
}

// Populated from the live control plane, never from the speak body. Re-resolve
// the authoritative identity and skill for each read, model dispatch and egress.
const meetingGrant = z.object({
  orgId: IdSchema,
  spaceId: IdSchema,
  meetingId: IdSchema,
  turnId: IdSchema,
  sessionId: IdSchema,
  roomState: z.literal("active"),
  ownerOnline: z.literal(true),
  member: z.enum(["owner", "admin", "member"]),
  seat: LiveMeetingBotSeatSchema,
  identity: BotExternalIdentitySchema,
  identitySource: z.enum(["torchlink", "bot_email"]),
  identityFencingEpoch: z.number().int().nonnegative().nullable(),
  skill: z.object({
    id: z.literal(LIVE_MEETING_SKILL_ID),
    active: z.literal(true),
    revision: RevisionSchema,
    body: DescriptionSchema,
  }),
  disk: z
    .object({ id: IdSchema, native: IdSchema, kind: z.enum(["project", "ai-org"]) })
    .nullable(),
  model: RefSchema,
  policy: PolicyLayersSchema,
  epoch: RevisionSchema,
});
type MeetingGrant = z.infer<typeof meetingGrant>;
function liveMeetingAuthority(s: Scope, t: Trace, sessionId: string, raw: MeetingGrant) {
  const parsed = meetingGrant.safeParse(raw);
  if (!parsed.success) throw Error("在线会议授权无效");
  const g = parsed.data;
  const { seat, identity, skill } = g;
  if (
    s.channel !== "live_meeting" ||
    g.orgId !== s.orgId ||
    g.spaceId !== s.spaceId ||
    (g.disk && g.disk.native !== s.spaceId) ||
    g.meetingId !== s.threadId ||
    g.sessionId !== sessionId ||
    t.runId !== t.turnId ||
    t.turnId !== g.turnId ||
    t.messageId !== seat.seatId ||
    seat.botId !== s.botId ||
    seat.broughtByUserId !== s.userId ||
    !["listening", "queued", "inferring", "speaking"].includes(seat.state) ||
    !identity.eligible ||
    identity.source !== g.identitySource ||
    identity.fencingEpoch !== g.identityFencingEpoch
  )
    throw Error("在线会议席位或身份已失效");
  const ref = reference(skill.id, skill.revision, skill.body);
  const { text: _text, ...content } = meetingPosition();
  const appointment = reference(seat.seatId, g.epoch, [
    s,
    t.turnId,
    g.sessionId,
    g.identitySource,
    g.identityFencingEpoch,
    g.disk,
    ref,
    g.model,
  ]);
  const position = PositionPinSchema.parse({
    ...content,
    primary: { id: s.botId, rev: g.epoch, digest: content.contentDigest },
    appointment,
    reason: "single",
    additions: [],
    locked: false,
  });
  return {
    member: { role: g.member, space_role: "member", policy: {}, timezone: null },
    row: { owner: s.userId, owner_id: null, epoch: g.epoch },
    identity: reference(s.userId, g.epoch, [appointment, identity]),
    position,
    mode: virtualMode(),
    skills: [{ name: "在线会议", ref }],
    instructions: "",
    projected: [
      {
        name: "在线会议",
        skill: skill.id,
        revision: skill.revision,
        version: ref.digest,
        body: skill.body,
      },
    ],
    grant: g,
  };
}

// Dedicated entry through the public Stage-A membership export. The ordinary
// chat router does not own a meeting seat and cannot select this channel.
membership.liveMeeting = (scope: Scope, trace: Trace, sessionId: string, raw: MeetingGrant) => {
  const s = ScopeSchema.parse(scope),
    t = TraceSchema.parse(trace);
  const b = liveMeetingAuthority(s, t, sessionId, raw);
  const { model, disk, skill, policy } = b.grant;
  const diskId = disk?.id;
  const base = {
    v: 1 as const,
    scope: s,
    trace: t,
    identity: b.identity,
    position: b.position,
    purpose: "chat" as const,
    basis: [b.mode.source],
    requiredEvidence: [],
    skills: b.skills.map((x) => x.ref),
    eligibleModels: [model],
    selectedModel: model,
    selectedPath: "conversation" as const,
    rootId: t.runId,
    ancestors: [],
    authEpoch: b.row.epoch,
  };
  const check = (action: string, value: unknown) => {
    const effect = operation(t, b.identity, action, value);
    const decision = checkAction({ ...base, actorMode: "position" }, effect, {
      ...facts(s, b, effect, model, false, !!diskId),
      policyLayers: policy,
    });
    if (!decision.allowed) throw Error(decision.reason);
    return decision;
  };
  const permission = check("read", s);
  return {
    pin: b.identity.digest,
    prepare(body: string) {
      const ctx = ExecutionContextSchema.parse({ ...base, permission });
      const step = meetingStep(body, skill.body, !!diskId);
      const system = systemSlot(ctx, step);
      check("send", step);
      return { system, model, tools: step.tools, history: step.layers[6], latest: step.layers[7] };
    },
    read(name: string, args: unknown) {
      const read = meetingReadArgs(name, args, diskId);
      check(read.name, read.args);
      return read;
    },
    authorizeOutput(value: unknown) {
      check("send", value);
    },
  };
};

export async function authority(
  r: Runtime,
  db: PoolClient,
  s: Scope,
  t: Trace,
  selection?: string | readonly Ref[],
) {
  const member = await membership(r, db, s);
  if (s.channel === "live_meeting") {
    const actor = await r.caller?.();
    if (
      !actor?.sessionId ||
      actor.actor.userId !== s.userId ||
      actor.actor.spaceId !== s.spaceId ||
      !member.space_role ||
      !r.liveMeeting
    )
      throw Error("在线会议授权已失效");
    const b = liveMeetingAuthority(
      s,
      t,
      actor.sessionId,
      await r.liveMeeting(db, s, t, actor.sessionId),
    );
    return { ...b, member };
  }
  if (s.channel === "group") return discussionAuthority(db, s, t, member);
  const row = await runtimeBot(db, s);
  const service = s.channel === "service";
  if (s.channel === "supervision") {
    const actor = await r.caller?.();
    if (
      !actor?.sessionId ||
      actor.actor.userId !== s.userId ||
      s.threadId !== t.runId ||
      t.turnId !== t.runId ||
      !t.runId.startsWith("workbench:")
    )
      throw Error("督导会话无效");
    // The assignment is session-bound in the home space. The encrypted conversation
    // must still own this running turn. Resource membership alone is insufficient.
    await bindScope(db, { ...s, spaceId: actor.actor.spaceId });
    const live = await db.query(
      "select 1 from torchling_governance.workbench_conversation($1,$2,$3,'history') as h(data) where data->>'botId'=$4 and data->>'spaceId'=$5 and exists (select 1 from jsonb_array_elements(data->'turns') t where t->>'state'='running' and t->>'id'=$6)",
      [
        s.orgId,
        actor.sessionId,
        t.messageId,
        s.botId,
        s.spaceId,
        t.runId.slice("workbench:".length),
      ],
    );
    await bindScope(db, s);
    if (live.rowCount !== 1) throw Error("督导任职或轮次已失效");
  } else if (service) {
    if (!(await readable(db, s, t.messageId))) throw Error("会话不可读");
    const active = await db.query(
      "select 1 from torchling_governance.a_turn_control where org=$1 and space_id=$2 and sender_id=$3 and conversation_id=$4 and turn_id=$5 and message_id=$6 and stop_state='active' and disposition_id is null and run_ref is not null",
      [s.orgId, s.spaceId, s.userId, s.threadId, t.turnId, t.messageId],
    );
    if (active.rowCount !== 1) throw Error("会话已停止");
  } else {
    if (
      !member.space_role ||
      !member.policy ||
      row.owner !== s.userId ||
      (row.owner_id && row.owner_id !== s.userId)
    )
      throw Error("工作区无权访问");
    const thread = await db.query(
      'select 1 from public.threads where id=$1 and "botId"=$2 and "userId"=$3 and "spaceId"=$4 and "groupId" is null and "externalConversationId" is null',
      [s.threadId, s.botId, s.userId, s.spaceId],
    );
    if (r.helperThread ? !(await r.helperThread(s, t.runId)) : thread.rowCount !== 1)
      throw Error("会话归属无效");
  }
  const isProjectBot =
    (service || s.channel === "supervision") &&
    (await db.query(`${projectChatAccessSql} AND s.id=$4`, [s.orgId, s.botId, s.userId, s.spaceId]))
      .rowCount === 1;
  const identity = reference(s.userId, row.epoch, [
    member,
    s.orgId,
    s.botId,
    row.owner,
    row.revision,
    row.member_revision,
    row.link_revision,
    ...(s.channel === "native" ? [row.instructions] : []),
  ]);
  const role = `bot:${s.botId}`;
  const enterpriseAdmin = member.role === "owner" || member.role === "admin";
  const enterpriseEvolutionEnabled =
    s.channel === "native" && !row.owner_id && enterpriseAdmin
      ? await isEnterpriseStandardEvolutionEnabled(db, s, r.policies)
      : false;
  const {
    effective,
    personal,
    content,
    skills: projected,
    role: roleId,
  } = await runtimePosition(db, s, row, undefined, selection, {
    enterpriseAdmin,
    enterpriseEvolutionEnabled,
  });
  const skills = projected.map((x) => ({
    name: x.name,
    ref: { id: x.skill, rev: x.revision, digest: x.version },
  }));
  const subject = [s.orgId, s.spaceId, s.botId, s.userId];
  const keys = [...subject, role];
  const appointment = reference(
    role,
    String(personal?.revision ?? row.link_revision ?? row.revision ?? 1),
    [
      row.owner,
      row.owner_id,
      row.link_duties,
      ...(effective.post ? [effective.post.membership_instance_id] : []),
      ...(personal ? [personal.key] : []),
    ],
  );
  await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
    JSON.stringify([...subject, "positions"]),
  ]);
  const prior = (
    await db.query(
      "select revision::text,digest,appointment_ref from torchling_governance.a_position_version as v where org=$1 and space_id=$2 and bot_id=$3 and subject_id=$4 and role_key=$5 order by v.revision desc limit 1",
      keys,
    )
  ).rows[0];
  const fresh =
    !prior ||
    BigInt(effective.profileRevision) > BigInt(prior.revision) ||
    prior.digest !== content.contentDigest ||
    !sameRef(RefSchema.parse(JSON.parse(prior.appointment_ref)), appointment);
  const nextRevision = BigInt(prior?.revision ?? 0) + BigInt(fresh ? 1 : 0);
  const revision = String(
    nextRevision > BigInt(effective.profileRevision)
      ? nextRevision
      : BigInt(effective.profileRevision),
  );
  const primary = { id: role, rev: revision, digest: content.contentDigest };
  if (fresh)
    await db.query(
      "insert into torchling_governance.a_position_version(org,space_id,bot_id,subject_id,role_key,revision,appointment_ref,source_rev,six_ref,digest,is_default,source_map_ref) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11)",
      [
        ...keys,
        revision,
        JSON.stringify(appointment),
        appointment.rev,
        JSON.stringify(primary),
        primary.digest,
        JSON.stringify(reference(s.botId, revision, content.six)),
      ],
    );
  const position = PositionPinSchema.parse({
    primary,
    appointment,
    reason: "single",
    six: content.six,
    additions: [],
    locked: false,
    contentDigest: content.contentDigest,
    length: content.length,
    limit: content.limit,
  });
  const mode = (await (await bindSchedule(db, s)).currentMode()) ?? virtualMode(roleId);
  return {
    member,
    row,
    position,
    identity,
    mode,
    skills,
    isProjectBot,
    personalMain:
      effective.main === true && !effective.post && !row.owner_id && row.owner === s.userId,
    instructions: effective.instructions,
    projected,
  };
}
export function operation(t: Trace, identity: Ref, action: string, value: unknown): Effect {
  return {
    operationId: t.requestId,
    action,
    target: identity,
    contentDigest: digest(value),
    count: 1,
    bytes: Buffer.byteLength(JSON.stringify(value)),
    reversible: action === "read",
  };
}
export function asksForEffect(rules: readonly string[] | undefined, s: Scope, effect: Effect) {
  // org_action_policy is already bound to org/user/space. A model dispatch
  // named "send" is not an external mail, publication or connector operation.
  const action = effect.action.toLowerCase();
  return !!rules?.some((rule) => {
    const key = rule.trim().toLowerCase();
    return (
      key === action ||
      key === s.channel + ":" + action ||
      key === s.spaceId.toLowerCase() + ":" + action ||
      (key === "跨组织外发" && ["external", "share", "publish", "mail"].includes(action)) ||
      (key === "删除空间文件" && ["delete_file", "remove_file"].includes(action)) ||
      (key === "修改线上配置" &&
        ["deploy", "configure", "update_settings", "write_config"].includes(action))
    );
  });
}
export function facts(
  s: Scope,
  b: Awaited<ReturnType<typeof authority>>,
  effect: Effect,
  model: Ref,
  funded = false,
  storageRead = false,
  comfySkill = false,
  aiOrgCollab = false,
): AccessFacts {
  const { member, row, identity, position } = b;
  const validUntil = new Date(Date.now() + 60000).toISOString();
  const project =
    (s.channel === "service" || s.channel === "supervision") &&
    "isProjectBot" in b &&
    b.isProjectBot === true;
  const projectAction = project && funded && isProjectTool(effect.action);
  const readOnlyStorage =
    storageRead &&
    (s.channel === "live_meeting"
      ? isMeetingRead(effect.action)
      : (s.channel === "native" || (s.channel === "supervision" && !project)) &&
        readOnlyStorageNames.has(effect.action));
  const authorizedComfySkill =
    comfySkill && s.channel === "native" && COMFY_SKILL_TOOL_NAMES.has(effect.action);
  const authorizedAiOrgCollab =
    aiOrgCollab &&
    s.channel === "native" &&
    Boolean(row.owner_id) &&
    row.owner_id === s.userId &&
    AI_ORG_COLLAB_TOOL_NAMES.has(effect.action);
  const serviceWebSearch =
    funded && s.channel === "service" && !project && effect.action === "web_search";
  const permitted =
    (["read", "send"].includes(effect.action) ||
      (funded && s.channel === "native" && !row.owner_id) ||
      projectAction ||
      authorizedComfySkill ||
      authorizedAiOrgCollab ||
      readOnlyStorage ||
      serviceWebSearch) &&
    sameRef(identity, effect.target);
  const target = {
    orgId: s.orgId,
    spaceId: s.spaceId,
    validUntil,
    action: effect.action,
    target: identity,
  };
  return {
    scope: s,
    identity,
    actorMode: "position",
    membership: member.role,
    governance: "ordinary",
    space: project
      ? "project"
      : s.channel === "live_meeting" ||
          s.channel === "service" ||
          s.channel === "supervision" ||
          s.channel === "group"
        ? "public"
        : row.owner_id
          ? "ai"
          : "private",
    owner: row.owner_id ?? row.owner,
    member: !!member.space_role,
    audience: permitted,
    participant: row.owner_id === s.userId,
    access: permitted
      ? s.channel === "live_meeting"
        ? ["read", "send", ...(readOnlyStorage ? [effect.action] : [])]
        : s.channel === "supervision"
          ? [
              "read",
              "send",
              "supervise",
              ...(projectAction || readOnlyStorage ? [effect.action] : []),
            ]
          : [
              "read",
              "send",
              "service",
              ...(funded || readOnlyStorage || authorizedComfySkill || authorizedAiOrgCollab
                ? [effect.action]
                : []),
            ]
      : [],
    supervisionStore: s.channel === "supervision" ? "separate-encrypted" : undefined,
    domain: "execution",
    epoch: row.epoch,
    revoked: [],
    enabled: permitted,
    prohibited: !permitted,
    appointments: [position.appointment],
    policyRev: row.epoch,
    object: { orgId: s.orgId, spaceId: s.spaceId, ref: identity, allowed: permitted },
    grants: [
      ...b.skills.map(({ ref }) => ({
        ...target,
        source: "skill" as const,
        subject: ref.id,
        target: ref,
        action: "use" as const,
      })),
      { ...target, source: "bot", subject: s.botId },
      { ...target, source: "position", subject: position.appointment.id },
      { ...target, source: "model", subject: model.id, target: model, action: "egress" },
    ],
    dependencies: [],
    delegateDisk: false,
    terminal: false,
    validUntil,
    classification: effect,
    confirmation: {
      enterprise: member.policy?.mode,
      ask: asksForEffect(member.policy?.ask, s, effect),
      exempt: false,
      required: [],
      review: permitted ? "safe" : "deny",
      reviewer: s.userId,
    },
  };
}
export async function context(
  r: Runtime,
  s: Scope,
  runId: string,
  messageId: string,
  model: AgentRunModel,
  includeOffice: boolean,
  prompt = "",
) {
  const trace = {
    turnId: runId,
    runId,
    messageId,
    inferenceId: randomUUID(),
    requestId: randomUUID(),
    stepId: runId,
  };
  return transaction(r.pool, s, async (db) => {
    const b = await authority(r, db, s, trace, prompt);
    if (!includeOffice && s.channel !== "live_meeting")
      b.skills = b.skills.filter(({ ref }) => !ref.id.startsWith("builtin:"));
    const sources = await activeSources(db, s);
    const persona = s.channel === "native" ? await privatePosition.persona(db, s) : null;
    const config =
      b.mode && !persona
        ? z
            .object({ org: z.literal(s.orgId), configuration: StageAConfigSchema })
            .safeParse(r.policies).data
        : undefined;
    const style = {
      mode: b.mode.dims,
      modeName: personaModeName(b.mode.dims, persona, config?.configuration.presets),
      persona,
      separatePlatform: true,
      compact: b.mode.revision === "0",
    };
    const identity = freezePersona(style, b.mode.revision);
    const enterprise = currentPolicy(sources);
    const { compiled, projection } = compileDefaults({
      d1: policySlot(sources),
      published: hasPublishedPolicy(sources),
      stage: true,
      terminal: false,
      style: identity.text,
      compactStyle: freezePersona({ ...style, persona: null, compact: true }, b.mode.revision).text,
      instructions: withoutPlaceholder(b.instructions, !!persona),
      six: b.position.six,
      skills: b.projected.filter((x) => b.skills.some((k) => k.ref.id === x.skill)),
      requestedSkill: prompt.trimStart().match(/^\/([^\s]+)/u)?.[1],
      basis: [...sourceBasis(sources), b.mode.source, b.position.primary, b.position.appointment],
      policy: enterprise ? { enterprise } : {},
      policyEpoch: b.row.epoch,
    });
    // Preserve the authorized primary and appointment. Wire proof pins the
    // exact projected text, including any deterministic detail compression.
    const { text: _text, ...rendered } = measurePosition(compiled.six!, b.position.limit);
    const position = PositionPinSchema.parse({ ...b.position, ...rendered });
    const workflow = b.row.owner_id ? await loadOrgWorkflowContext(db, s) : null;
    const choice = await resolveModel(db, s, model);
    const read = operation(trace, b.identity, "read", s);
    const base = {
      v: 1 as const,
      trace,
      scope: s,
      identity: b.identity,
      position,
      purpose: "chat" as const,
      basis: [b.mode.source],
      requiredEvidence: [],
      skills: b.skills.map((x) => x.ref),
      eligibleModels: [choice.model],
      selectedPath: "conversation" as const,
      rootId: runId,
      ancestors: [],
      authEpoch: b.row.epoch,
    };
    const permission = checkAction({ ...base, actorMode: "position" }, read, {
      ...facts(s, b, read, choice.model),
      policyLayers: enterprise ? { enterprise } : {},
    });
    if (!permission.allowed) throw Error(permission.reason);
    return {
      ctx: ExecutionContextSchema.parse({ ...base, permission, selectedModel: choice.model }),
      choice: {
        ...choice,
        platform: compiled.platform,
        skillIndex: projection.d4,
        canReadPolicy: sources.length > 0,
        replyMarker: requiredReplyMarker(sources),
        sourceDigest: digest(sourceBasis(sources)),
        personaIdentity: projection.d3,
        persona: identity.snapshot,
        workflow,
        isProjectBot: "isProjectBot" in b && b.isProjectBot === true,
        personalMain: "personalMain" in b && b.personalMain === true,
        isAiOrg: Boolean(b.row.owner_id && b.row.owner_id === s.userId),
      },
      skills: b.skills,
      zone: b.member.timezone as string | null,
      mode: b.mode,
    };
  });
}
export async function checkedFacts(
  db: PoolClient,
  ctx: ExecutionContext,
  fresh: Awaited<ReturnType<typeof authority>>,
  action: Effect,
  model: Ref,
  funded = false,
  storageRead = false,
  comfySkill = false,
  aiOrgCollab = false,
) {
  const child = ctx.ancestors.length === 2;
  const assignment =
    ctx.purpose === "work"
      ? await db.query(
          `select 1 from torchling_governance.work_orders w
join torchling_governance.work_assignments a on a.org=w.org and a.work_id=w.id and a.bot_id=w.lead_bot_id and a.granted_by=w.creator_id and a.space_id=w.space_id and a.authority='ai-organization'
join torchling_governance.ai_organizations o on a.ai_org_id=o.id and o.org=a.org and o.owner_id=a.granted_by and o.leader=a.bot_id and o.revision=a.leader_revision and o.space_id=a.space_id
join torchling_governance.a_event e on e.org=w.org and e.space_id=w.space_id and e.actor=w.creator_id and e.stream_id=w.confirm_id::text and e.kind='review-confirmed'
where w.org=$1 and w.space_id=$2 and w.creator_id=$3 and ${
            child
              ? `exists (
select 1 from torchling_governance.a_work_delegations d
join torchling_governance.a_work_delegation_attempts t on t.delegation_id=d.id and t.attempt_no=d.active_attempt_no
join torchling_governance.ai_org_members m on m.ai_org=o.id and m.bot=d.member_bot_id
where d.org=w.org and d.space_id=w.space_id and d.actor_id=w.creator_id and d.work_id=w.id and d.ai_org_id=o.id
and d.member_bot_id=$4 and d.lead_bot_id=w.lead_bot_id and d.dispatch_id=$9 and d.ancestor_ids=$10::text[]
and t.child_run_id=$11 and t.child_task_id=$12 and t.accepted_receipt_id is not null and d.state='running' and t.state='running'
and d.dispatch_id=(select operation_id from torchling_governance.a_event where org=w.org and space_id=w.space_id and stream_id=w.id::text and actor=w.creator_id and kind='dispatch-started' order by seq desc limit 1)
and not exists(select from torchling_governance.a_event where org=w.org and space_id=w.space_id and stream_id=w.id::text and operation_id=d.dispatch_id and kind in ('dispatch-completed','dispatch-failed')))`
              : "w.lead_bot_id=$4"
          } and w.state='open' and w.id::text=$5 and w.revision::text=$6 and w.confirm_id::text=$7 and e.digest=$8
and w.thread_id is null and w.message_id is null`,
          [
            ctx.scope.orgId,
            ctx.scope.spaceId,
            ctx.scope.userId,
            ctx.scope.botId,
            ctx.trace.workId,
            ctx.goal?.rev,
            ctx.trace.messageId,
            ctx.review?.digest,
            ...(child
              ? [ctx.trace.dispatchId, ctx.ancestors, ctx.trace.runId, ctx.trace.stepId]
              : []),
          ],
        )
      : null;
  const checked = facts(
    ctx.scope,
    fresh,
    action,
    model,
    funded,
    storageRead,
    comfySkill,
    aiOrgCollab,
  );
  if (assignment?.rowCount === 1 && ctx.trace.workId)
    checked.grants = [
      ...checked.grants,
      {
        orgId: ctx.scope.orgId,
        spaceId: ctx.scope.spaceId,
        validUntil: checked.validUntil,
        action: action.action,
        target: fresh.identity,
        source: "task",
        subject: ctx.trace.workId,
      },
    ];

  const enterprise = currentPolicy(await activeSources(db, ctx.scope));
  return {
    ...checked,
    managedDesktop: funded && MANAGED_DESKTOP_ACTION_TOOLS.has(action.action),
    policyLayers: enterprise ? { enterprise } : {},
  };
}
export async function verify(
  r: Runtime,
  ctx: ExecutionContext,
  action: Effect,
  model: AgentRunModel,
) {
  return transaction(r.pool, ctx.scope, async (db) => {
    const fresh = await authority(r, db, ctx.scope, ctx.trace, ctx.skills);
    const choice = await resolveModel(db, ctx.scope, model);
    if (
      !ctx.selectedModel ||
      !sameRef(ctx.selectedModel, choice.model) ||
      !ctx.position ||
      (ctx.position.locked
        ? !sameRef(ctx.position.appointment, fresh.position.appointment)
        : !sameRef(ctx.position.primary, fresh.position.primary)) ||
      digest(ctx.basis) !== digest([fresh.mode.source])
    )
      throw Error("模型、模式或岗位已变化");
    const checked = await checkedFacts(db, ctx, fresh, action, choice.model);
    const decision = checkAction({ ...ctx, actorMode: ctx.permission.actorMode }, action, checked);
    if (
      !decision.allowed &&
      ctx.scope.channel === "native" &&
      ctx.purpose === "chat" &&
      !sameRef(ctx.identity, fresh.identity)
    )
      throw Error("授权已失效，账户资料、任职或权限有变化。本轮已停止，请核对记录与权限后再发送。");
    return decision;
  });
}
