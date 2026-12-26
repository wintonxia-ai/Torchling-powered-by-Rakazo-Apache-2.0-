import { randomUUID } from "node:crypto";
import type { nativeInputs } from "@rakazo/adapters/stage-a";
import type { GoalCommand, GoalDirectory, GoalDraft, GoalStatus } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import type { Handler, Context as HttpContext } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import type { Wave5GoalCommand } from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { wave5GoalCommand } from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import {
  goalGate,
  linkWorkGoal,
  lockGoalExtension,
  writeGoalDraft,
} from "../../torchling/wave5/goal-criteria.js";
import { completeGoal, readiness } from "../../torchling/wave5/goal-evidence-complete.js";
import { reminderTime } from "../../torchling/wave5/reminder-scheduler.js";
import { gate, lockSerial } from "../../torchling/wave5/serial-allocator.js";
import { goalAndMeetingSpaces } from "../../torchling/wave5/work-overview.js";
import {
  authorizeReadOnly,
  bindSpace,
  candidates,
  isWave5,
  ref,
} from "../torchling-work/access.js";
import { createOrder, prepare } from "../torchling-work/creation.js";
import type { Context, State } from "../torchling-work/model.js";
import { check, parse, uuid, WorkError } from "../torchling-work/model.js";
import { content, loadOrderReadOnly } from "../torchling-work/storage.js";
import { spaceBudget } from "./budget.js";

type Row = Omit<GoalDraft, "botId"> & {
  id: string;
  goal_no?: string;
  criteria_version?: number;
  owner_id: string;
  can_complete?: boolean;
  revision: number;
  status: GoalStatus;
  bot_id: string;
  updated_at: Date;
  achieved_at: Date | null;
};
type Round = {
  id: string;
  goal_id: string;
  round_no: number;
  title: string;
  state: State;
  lead_bot_name: string;
};
const goalDeleteBody = z.strictObject({
  spaceId: z.string().trim().min(1).max(160).optional(),
});
const scope = "org=$1 AND space_id=$2 AND owner_id=$3";
function keys(ctx: Context) {
  return [ctx.org, ctx.spaceId, ctx.userId];
}

async function directory(ctx: Context) {
  const {
    rows: [space],
  } = await ctx.tx.query<{ kind: GoalDirectory["kind"] }>(
    `SELECT kind FROM torchling_governance.visible_workspaces($1,$3)
  WHERE id=$2 AND kind IN ('private','ai-organization','project')`,
    keys(ctx),
  );
  check(space, 403);
  const found = await candidates(ctx, null);
  const allowed =
    found?.bots.filter((b) =>
      space.kind === "project"
        ? b.authority === "project" || b.authority === "catalog"
        : b.authority === space.kind,
    ) ?? [];
  // Only the bound main bot may follow private goals, even if another bot sorts first.
  if (space.kind === "private") {
    const {
      rows: [home],
    } = await ctx.tx.query<{ main_bot: string }>(
      "SELECT main_bot FROM torchling_governance.personal_workspaces WHERE org=$1 AND space=$2 AND uid=$3",
      keys(ctx),
    );
    return {
      kind: space.kind,
      bots: allowed.filter((b) => b.id === home?.main_bot).map(ref),
      defaultBotId: found?.defaultBot?.id ?? null,
    };
  }
  if (space.kind === "ai-organization") {
    // A stale coordinator assignment must not silently become a different Bot.
    const {
      rows: [coordinator],
    } = await ctx.tx.query<{ bot: string }>(
      "SELECT bot FROM torchling_governance.current_private_coordinators WHERE org=$1 AND space_id=$2 AND owner_id=$3",
      keys(ctx),
    );
    return {
      kind: space.kind,
      bots: allowed.filter((b) => b.id === coordinator?.bot).map(ref),
      defaultBotId: found?.defaultBot?.id ?? null,
    };
  }
  return { kind: space.kind, bots: allowed.map(ref), defaultBotId: found?.defaultBot?.id ?? null };
}

async function decode(ctx: Context, row: Row) {
  const { open } = content(ctx, "goals", row.id);
  return {
    id: row.id,
    title: await open("title", row.title),
    goalNo: row.goal_no,
    criteriaVersion: row.criteria_version,
    isOwner: row.owner_id === ctx.userId,
    canComplete: row.can_complete === true,
    vision: await open("vision", row.vision),
    metric: await open("metric", row.metric),
    botId: row.bot_id,
    cadence: row.cadence,
    status: row.status,
    revision: row.revision,
    updatedAt: row.updated_at,
    achievedAt: row.achieved_at,
  };
}
async function encode(ctx: Context, id: string, draft: GoalDraft) {
  const { seal } = content(ctx, "goals", id);
  return [
    await seal("title", draft.title),
    await seal("vision", draft.vision),
    await seal("metric", draft.metric),
    draft.cadence,
    draft.botId,
  ];
}
const visibleRounds = ` FROM torchling_governance.goal_rounds r JOIN torchling_governance.work_orders w
  ON (w.org,w.space_id,w.id)=(r.org,r.space_id,r.work_id)
  WHERE r.org=$1 AND r.space_id=$2 AND r.owner_id=$3 AND (w.creator_id=$3 OR w.reviewer_id=$3)`;

async function goalRows(ctx: Context, id?: string) {
  const { rows } = await ctx.tx.query<
    Row & {
      total: number;
      completed: number;
      latest_id: string | null;
      latest_title: string | null;
      note_id: string | null;
      progress_note: string | null;
    }
  >(
    `SELECT g.*,ge.goal_no,ge.criteria_version,EXISTS(SELECT FROM torchling_governance.a_w5_object_grants og WHERE og.object_type='goal' AND og.object_id=g.id AND og.grantee_user_id=$3 AND og.permission='goal_complete' AND og.revoked_at IS NULL) can_complete,a.total,a.completed,a.latest_id,w.title AS latest_title,n.id note_id,n.body progress_note
 FROM torchling_governance.goals g LEFT JOIN torchling_governance.a_w5_goal_extensions ge ON ge.goal_id=g.id
 CROSS JOIN LATERAL (SELECT count(*)::int total,count(*) FILTER(WHERE w.state='approved')::int completed,
  (array_agg(w.id ORDER BY r.round_no DESC))[1] latest_id ${visibleRounds} AND r.goal_id=g.id) a
 LEFT JOIN torchling_governance.work_orders w ON (w.org,w.space_id,w.id)=(g.org,g.space_id,a.latest_id)
 LEFT JOIN LATERAL (SELECT id,body FROM torchling_governance.goal_notes
   WHERE org=g.org AND space_id=g.space_id AND owner_id=$3 AND goal_id=g.id AND g.owner_id=$3
   ORDER BY created_at DESC,id DESC LIMIT 1) n ON true
 WHERE g.org=$1 AND g.space_id=$2 AND coalesce(ge.goal_status,g.status)<>'archived' AND ($4::uuid IS NULL OR g.id=$4)
 ORDER BY g.updated_at DESC,g.id`,
    [...keys(ctx), id ?? null],
  );
  const goals = await Promise.all(
    rows.map(async (row) => ({
      ...(await decode(ctx, row)),
      total: row.total,
      completed: row.completed,
      progressNote:
        row.note_id && row.progress_note
          ? await content(ctx, "goal_notes", row.note_id).open("body", row.progress_note)
          : null,
      latest:
        row.latest_id && row.latest_title
          ? await content(ctx, "work_orders", row.latest_id).open("title", row.latest_title)
          : null,
    })),
  );
  return goals;
}

const selection = z
  .union([z.string(), z.array(z.string())])
  .transform((ids) => [
    ...new Set((typeof ids === "string" ? [ids] : ids).flatMap((s) => s.split(","))),
  ])
  .pipe(z.array(z.string().trim().min(1).max(160)).min(1).max(40))
  .optional();

export async function goalsOverview(ctx: Context, spaceId?: string | string[], personal = false) {
  const requested = parse(selection, spaceId);
  const spaces = await goalAndMeetingSpaces(ctx, requested, personal);
  const goals = [];
  try {
    for (const space of spaces) {
      if (requested && !requested.includes(space.id)) continue;
      const scoped = await authorizeReadOnly(
        ctx.tx,
        { org: ctx.org, userId: ctx.userId, spaceId: space.id },
        ctx.ring,
      );
      const rows = await goalRows(scoped);
      if (!rows.length) continue;
      const bots = (await candidates(scoped, null))?.bots ?? [];
      for (const goal of rows) {
        const botName = bots.find((bot) => bot.id === goal.botId)?.name;
        goals.push({ ...goal, botName, spaceId: space.id, spaceName: space.name });
      }
    }
  } finally {
    await bindSpace(ctx.tx, ctx);
  }
  goals.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
  const counts = { total: goals.length, active: 0, paused: 0, achieved: 0 };
  for (const goal of goals) counts[goal.status]++;
  return { ok: true, uid: ctx.userId, visibleSpaces: spaces, goals, counts };
}

async function readGoals(ctx: Context, id?: string, personal = false) {
  const options = await directory(ctx);
  if (personal) check(options.kind === "private", 403);
  const goals = await goalRows(ctx, id);
  if (!id) return { ...options, spaceId: ctx.spaceId, goals };
  const [goal] = goals;
  check(goal, 404);
  const { rows: work } = await ctx.tx.query<Round>(
    `SELECT w.id,w.title,w.state,w.lead_bot_name,r.round_no ${visibleRounds} AND r.goal_id=$4 ORDER BY r.round_no DESC`,
    [...keys(ctx), id],
  );
  const { rows: notes } = await ctx.tx.query<{ id: string; body: string; created_at: Date }>(
    `SELECT id,body,created_at FROM torchling_governance.goal_notes WHERE ${scope} AND goal_id=$4 ORDER BY created_at DESC,id`,
    [...keys(ctx), id],
  );
  return {
    ...goal,
    rounds: await Promise.all(
      work.map(async (w) => ({
        id: w.id,
        title: await content(ctx, "work_orders", w.id).open("title", w.title),
        bot: w.lead_bot_name,
        number: w.round_no,
        state: w.state,
      })),
    ),
    notes: await Promise.all(
      notes.map(async (n) => ({
        id: n.id,
        createdAt: n.created_at,
        body: await content(ctx, "goal_notes", n.id).open("body", n.body),
      })),
    ),
  };
}

export function canTransition(from: GoalStatus, to: GoalStatus) {
  return from === "active" ? to === "paused" : from === "paused" && to === "active";
}

// Review the validated title while retaining the complete draft in the subject digest.
export function goalReviewData(input: Extract<GoalCommand, { action: "create" | "edit" }>) {
  return { ...input, title: input.draft.title };
}
async function reviewGoal(ctx: Context, input: Parameters<typeof goalReviewData>[0]) {
  try {
    await startPrivateWorkflow.intent.checkEntry({
      kind: "goal",
      trigger: input.action === "create" ? "03" : "07",
      phase: "confirm",
      org: ctx.org,
      actor: ctx.userId,
      space: ctx.spaceId,
      orderTx: ctx.tx,
      data: goalReviewData(input),
      version: input.action === "create" ? "1" : String(input.revision + 1),
    });
  } catch (error) {
    if (error instanceof Error) {
      if (["企业或会话已失效", "登录身份与操作不一致"].includes(error.message))
        throw new WorkError(403);
      if (
        [
          "数据库角色或时区未通过核验",
          "缺少经服务端核验的授权和计费上下文",
          "审查服务尚未接通，当前操作已暂停",
        ].includes(error.message)
      )
        throw new ClientError(
          "CONFLICT",
          "目标审查服务未就绪，请联系企业管理员",
          "REVIEW_UNAVAILABLE",
        );
    }
    if (error instanceof ClientError && error.kind === "FORBIDDEN") throw new WorkError(403);
    throw error;
  }
}
async function apply(ctx: Context, input: Wave5GoalCommand, native = false) {
  const { tx } = ctx;
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  if (input.action === "create") await lockSerial(ctx, "goal");
  if (input.action === "split") {
    await lockSerial(ctx, "task");
    const {
      rows: [row],
    } = await tx.query<Row>(
      `SELECT * FROM torchling_governance.goals WHERE ${scope} AND id=$4 AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.goal_id=goals.id AND ge.goal_status='archived')`,
      [...keys(ctx), input.id],
    );
    check(
      row &&
        row.revision === input.revision &&
        row.status === "active" &&
        row.bot_id === input.botId,
    );
    const goal = await decode(ctx, row);
    prepared = await prepare(ctx, {
      confirmId: input.confirmId,
      previewRevision: null,
      source: null,
      spaceId: ctx.spaceId,
      title: input.title,
      objective: goal.vision,
      scope: goal.title,
      deliverable: input.deliverable,
      criteria: input.criteria,
      leadBotId: row.bot_id,
      reviewerId: input.reviewerId,
    });
  }
  await goalGate(ctx, input.id);
  const { bots } = await directory(ctx);
  const { id } = input;
  const identity = [...keys(ctx), id];
  const result = { id };
  if (input.action === "create" || input.action === "edit")
    check(
      bots.some((b) => b.id === input.draft.botId),
      403,
    );
  if (input.action === "create") {
    if (native) {
      const prior = await tx.query<{ revision: number; goal_no: string }>(
        `SELECT g.revision,e.goal_no FROM torchling_governance.goals g
        JOIN torchling_governance.a_w5_goal_extensions e ON e.goal_id=g.id AND e.owner_id=g.owner_id
        WHERE g.org=$1 AND g.space_id=$2 AND g.owner_id=$3 AND g.id=$4 AND e.goal_status<>'archived'`,
        identity,
      );
      if (prior.rows[0])
        return {
          id,
          revision: prior.rows[0].revision,
          goalNo: prior.rows[0].goal_no,
          replayed: true,
        };
    }
    await reviewGoal(ctx, input);
    const inserted = await tx.query(
      `INSERT INTO torchling_governance.goals(org,space_id,owner_id,id,title,vision,metric,cadence,bot_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
      [...identity, ...(await encode(ctx, id, input.draft))],
    );
    check(inserted.rowCount === 1);
    return writeGoalDraft(ctx, input);
  }
  const {
    rows: [row],
  } = await tx.query<Row>(
    `SELECT * FROM torchling_governance.goals WHERE ${scope} AND id=$4 AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.goal_id=goals.id AND ge.goal_status='archived') FOR UPDATE`,
    identity,
  );
  check(row, 404);
  check(row.revision === input.revision && row.status !== "achieved");
  const update = `UPDATE torchling_governance.goals SET revision=revision+1,updated_at=clock_timestamp()`;
  const where = `WHERE ${scope} AND id=$4`;
  if (input.action === "transition") {
    check(canTransition(row.status, input.status));
    await lockGoalExtension(ctx, id);
    check(
      (
        await tx.query(`${update},status=$5 ${where} AND revision=$6`, [
          ...identity,
          input.status,
          input.revision,
        ])
      ).rowCount === 1,
    );
    check(
      (
        await tx.query(
          "UPDATE torchling_governance.a_w5_goal_extensions SET goal_status=$2,updated_at=now() WHERE goal_id=$1",
          [id, input.status],
        )
      ).rowCount === 1,
    );
    await syncOwnerReminder(ctx, id, input.status === "active");
    return result;
  }
  if (input.action === "edit") {
    await reviewGoal(ctx, input);
    const edited = await tx.query(
      `${update},title=$5,vision=$6,metric=$7,cadence=$8,bot_id=$9 ${where} AND revision=$10`,
      [...identity, ...(await encode(ctx, id, input.draft)), input.revision],
    );
    check(edited.rowCount === 1);
    return writeGoalDraft(ctx, input);
  }
  check(row.status === "active");
  if (input.action === "note") {
    const note = input.noteId ?? randomUUID();
    const values = [
      ...identity,
      note,
      await content(ctx, "goal_notes", note).seal("body", input.body),
    ];
    if (input.noteId) {
      const edited = await tx.query(
        `UPDATE torchling_governance.goal_notes SET body=$6 WHERE ${scope} AND goal_id=$4 AND id=$5`,
        values,
      );
      check(edited.rowCount === 1, 404);
    } else {
      await tx.query(
        `INSERT INTO torchling_governance.goal_notes(org,space_id,owner_id,goal_id,id,body)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        values,
      );
    }
  } else {
    await lockGoalExtension(ctx, id);
    let workId: string;
    if (input.action === "attach") {
      workId = (await loadOrderReadOnly(ctx, input.workId)).id;
    } else {
      check(input.botId === row.bot_id && bots.some((b) => b.id === row.bot_id), 403);
      check(prepared);
      const preview = prepared;
      check(!preview.requiresReassignment || input.confirmReassignment);
      const { confirmId, previewDigest, previewRevision, draft } = preview;
      workId = (
        await createOrder(ctx, {
          confirmId,
          previewRevision,
          previewDigest,
          draft,
          reassignmentDigest: preview.requiresReassignment ? previewDigest : null,
        })
      ).workId;
    }
    await linkWorkGoal(ctx, id, workId);
    const attached = await tx.query(
      `INSERT INTO torchling_governance.goal_rounds(org,space_id,owner_id,goal_id,work_id,round_no)
   SELECT $1,$2,$3,$4,$5,coalesce(max(round_no),0)+1 FROM torchling_governance.goal_rounds WHERE ${scope} AND goal_id=$4
   ON CONFLICT DO NOTHING`,
      [...identity, workId],
    );
    check(attached.rowCount === 1);
  }
  await tx.query(`${update} ${where}`, identity);
  return result;
}

type NativeCreate = z.infer<typeof nativeInputs.torchling_goal_create>;
type NativeUpdate = z.infer<typeof nativeInputs.torchling_goal_update>;

export async function createNativeGoal(ctx: Context, id: string, input: NativeCreate) {
  const { bots, defaultBotId } = await directory(ctx);
  const bot = bots.find((b) => b.id === defaultBotId) ?? bots[0];
  check(bot, 403);
  const draft = {
    title: input.title,
    vision: input.outcomeSummary,
    metric: input.keyMetric ?? input.outcomeSummary.slice(0, 1000),
    cadence: input.cadence,
    botId: bot.id,
  };
  // Criteria are a plain-text index. Keep the private content in the sealed draft only.
  const criteria = [
    {
      criterionKey: "metric",
      title: "阶段结果",
      evidenceRequirement: "提交与本目标衡量标准一致的验收证据",
      requiredWorkIds: [],
    },
  ];
  const saved = await apply(
    ctx,
    parse(wave5GoalCommand, { action: "create", id, draft, criteria }),
    true,
  );
  return { ok: true, goalId: id, revision: 1, ...saved };
}

export async function updateNativeGoal(ctx: Context, requestId: string, input: NativeUpdate) {
  const { goalId: id, revision, status, progressNote } = input;
  const identity = [...keys(ctx), id];
  await goalGate(ctx, id);
  if (status === "achieved") {
    check(
      !input.title && !input.keyMetric && !input.outcomeSummary && !input.cadence && !progressNote,
      400,
    );
    // The dedicated seal role has a narrower column grant. The completion
    // routine locks and revalidates the exact evidence manifest before writing.
    const current = await readiness(ctx, id, undefined, true);
    check(current.canComplete && current.isOwner, 403);
    check(current.ready && current.goalRevision === revision);
    await completeGoal(ctx, id, { requestId, ...current.manifest });
    return { ok: true, goalId: id, revision: revision + 1 };
  }
  const {
    rows: [row],
  } = await ctx.tx.query<Row>(
    `SELECT * FROM torchling_governance.goals WHERE ${scope} AND id=$4 AND NOT EXISTS
     (SELECT FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.goal_id=goals.id AND ge.goal_status='archived') FOR UPDATE`,
    identity,
  );
  check(row && row.owner_id === ctx.userId, 403);
  check(row.revision === revision && row.status !== "achieved");
  const edit =
    input.title !== undefined ||
    input.outcomeSummary !== undefined ||
    input.keyMetric !== undefined ||
    input.cadence !== undefined;
  if (status) {
    check(!edit && !progressNote, 400);
    await apply(ctx, { action: "transition", id, revision, status });
  } else {
    if (edit) {
      const previous = await decode(ctx, row);
      const draft = {
        title: input.title ?? previous.title,
        vision: input.outcomeSummary ?? previous.vision,
        metric: input.keyMetric ?? previous.metric,
        cadence: input.cadence ?? previous.cadence,
        botId: previous.botId,
      };
      await apply(ctx, parse(wave5GoalCommand, { action: "edit", id, revision, draft }));
    }
    if (progressNote) {
      check(row.status === "active");
      if (!edit) {
        const changed = await ctx.tx.query(
          `UPDATE torchling_governance.goals SET revision=revision+1,updated_at=clock_timestamp()
            WHERE ${scope} AND id=$4 AND revision=$5`,
          [...identity, revision],
        );
        check(changed.rowCount === 1);
      }
      await ctx.tx.query(
        `INSERT INTO torchling_governance.goal_notes(org,space_id,owner_id,goal_id,id,body)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          ...identity,
          requestId,
          await content(ctx, "goal_notes", requestId).seal("body", progressNote),
        ],
      );
    }
  }
  return { ok: true, goalId: id, revision: revision + 1 };
}

async function deleteGoal(ctx: Context, id: string, personal = false) {
  await goalGate(ctx, id);
  const options = await directory(ctx);
  if (personal) check(options.kind === "private", 403);
  const {
    rows: [row],
  } = await ctx.tx.query<Row>(
    `SELECT * FROM torchling_governance.goals WHERE org=$1 AND space_id=$2 AND id=$3 FOR UPDATE`,
    [ctx.org, ctx.spaceId, id],
  );
  check(row, 404);
  check(row.owner_id === ctx.userId, 403);
  const {
    rows: [ext],
  } = await ctx.tx.query<{ goal_status: string; owner_id: string }>(
    `SELECT goal_status,owner_id FROM torchling_governance.a_w5_goal_extensions WHERE goal_id=$1 AND org=$2 AND space_id=$3 FOR UPDATE`,
    [id, ctx.org, ctx.spaceId],
  );
  check(ext && ext.goal_status !== "archived", 404);
  check(ext.owner_id === ctx.userId, 403);
  if (row.status !== "achieved") {
    const paused = await ctx.tx.query(
      `UPDATE torchling_governance.goals SET status='paused',revision=revision+1,updated_at=clock_timestamp() WHERE ${scope} AND id=$4`,
      [...keys(ctx), id],
    );
    check(paused.rowCount === 1, 403);
  }
  const archived = await ctx.tx.query(
    `UPDATE torchling_governance.a_w5_goal_extensions SET goal_status='archived',updated_at=now() WHERE goal_id=$1 AND org=$2 AND space_id=$3 AND owner_id=$4 AND goal_status<>'archived'`,
    [id, ctx.org, ctx.spaceId, ctx.userId],
  );
  check(archived.rowCount === 1, 403);
  await syncOwnerReminder(ctx, id, false);
  return { ok: true, id, goalId: id, deleted: true, archived: true };
}

// The application login cannot assume the reminder worker role. Use the
// owner's w5_rem_update/insert privileges under the same per-goal lock.
async function syncOwnerReminder(ctx: Context, id: string, resume: boolean) {
  if (!isWave5(ctx)) return;
  await gate(ctx, `w5:remind:${ctx.org}:goal:${id}`);
  await ctx.tx.query(
    `UPDATE torchling_governance.a_w5_reminder_schedules SET state='invalidated',invalidation_reason='goal_status',updated_at=now() WHERE org=$1 AND space_id=$2 AND object_type='goal' AND object_id=$3 AND owner_user_id=$4 AND state IN ('scheduled','blocked_no_recipient') AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_reminder_dispatch_intents i WHERE i.org=a_w5_reminder_schedules.org AND i.space_id=a_w5_reminder_schedules.space_id AND i.current_schedule_id=a_w5_reminder_schedules.id AND i.delivery_commit_state='dispatched_unknown')`,
    [ctx.org, ctx.spaceId, id, ctx.userId],
  );
  if (!resume) return;
  const {
    rows: [goal],
  } = await ctx.tx.query<{ due: string; zone: string }>(
    `SELECT due_local_date::text due,due_space_tz zone FROM torchling_governance.a_w5_goal_extensions
    WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND goal_id=$4 AND goal_status='active' AND due_local_date IS NOT NULL`,
    [...keys(ctx), id],
  );
  if (!goal?.zone) return;
  await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_reminder_schedules
     (id,org,space_id,object_type,object_id,owner_user_id,date_kind,date_version,assignment_version,recipient_user_id,fire_at_utc,space_tz,state)
     SELECT gen_random_uuid(),org,space_id,'goal',goal_id,owner_id,'goal_due',date_version,assignment_version,assigned_user_id,$5,due_space_tz,
       CASE WHEN assigned_user_id IS NULL THEN 'blocked_no_recipient' ELSE 'scheduled' END
     FROM torchling_governance.a_w5_goal_extensions e
     WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND goal_id=$4 AND goal_status='active'
     AND NOT EXISTS (SELECT FROM torchling_governance.a_w5_reminder_schedules r
       WHERE r.org=e.org AND r.space_id=e.space_id AND r.object_type='goal' AND r.object_id=e.goal_id
         AND r.date_version=e.date_version AND r.recipient_user_id IS NOT DISTINCT FROM e.assigned_user_id
         AND r.fire_at_utc=$5 AND r.state IN ('sent','sending','reconciling'))
     ON CONFLICT DO NOTHING`,
    [...keys(ctx), id, reminderTime("goal", goal.due, goal.zone)],
  );
}

type Authorized = (
  handler: (c: HttpContext, body: unknown) => (ctx: Context) => Promise<unknown>,
  connectionPool?: Pool,
) => Handler;
export const goalHosts = new WeakMap<Hono, Authorized>();
export function mountTorchlingGoals(
  app: Hono,
  handle: Authorized,
  mode: "all" | "personal" = "all",
) {
  const personal = mode === "personal";
  if (!personal) goalHosts.set(app, handle);
  const api = new Hono();
  api.use("*", requestBodyLimit(64 * 1024));
  const listGoals = handle(() => (ctx) => readGoals(ctx, undefined, personal));
  api.get("/", listGoals);
  api.get(
    "/overview",
    handle((c) => {
      check(
        Object.keys(c.req.query()).every((k) => k === "spaceId"),
        400,
      );
      const selected = c.req.queries("spaceId");
      return (ctx) => goalsOverview(ctx, selected, personal);
    }),
  );
  api.get(
    "/:id",
    handle((c) => {
      const id = parse(uuid, c.req.param("id"));
      return (ctx) => readGoals(ctx, id, personal);
    }),
  );
  api.post(
    "/",
    handle((c, body) => {
      check(
        c.req.header("x-rakazo-space-id") && !c.req.header("x-rakazo-space-id")?.includes(","),
        403,
      );
      const command = parse(wave5GoalCommand, body);
      if (personal) check(command.action === "create" || command.action === "edit", 403);
      return async (ctx) => {
        if (personal) check((await directory(ctx)).kind === "private", 403);
        return apply(ctx, command);
      };
    }),
  );
  api.delete(
    "/:id",
    handle((c, body) => {
      check(
        c.req.header("x-rakazo-space-id") && !c.req.header("x-rakazo-space-id")?.includes(","),
        403,
      );
      const payload = parse(goalDeleteBody, body);
      const id = parse(uuid, c.req.param("id"));
      return async (ctx) => {
        if (payload.spaceId !== undefined) check(payload.spaceId === ctx.spaceId, 403);
        return deleteGoal(ctx, id, personal);
      };
    }),
  );
  app.route("/api/torchling/goals", api);
  app.get("/api/torchling/goals/", listGoals);
  app.route("/api/v1/torchling/goals", api);
  app.get("/api/v1/torchling/goals/", listGoals);
  if (personal) return;
  const budget = new Hono();
  budget.use("*", requestBodyLimit(1024));
  budget.get(
    "/",
    handle(() => (ctx) => spaceBudget(ctx)),
  );
  budget.post(
    "/",
    handle((_, body) => (ctx) => spaceBudget(ctx, body)),
  );
  app.route("/api/torchling/space-budget", budget);
}
