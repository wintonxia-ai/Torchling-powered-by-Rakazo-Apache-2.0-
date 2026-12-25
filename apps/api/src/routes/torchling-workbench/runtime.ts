import { createHash } from "node:crypto";
import templates from "@rakazo/contracts/role-templates.v1.json" with { type: "json" };
import { lookupPreset, supplementalInstructions } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  boundTorchSkills,
  companyChatModel,
  effectiveTaskRoles,
  enterAccessScope,
  privatePosition,
  taskRoleStandards,
} from "@rakazo/db";
import type { EffectivePosition } from "@rakazo/db/stage-a";
import { loadEffectivePositionSix, positionFields } from "@rakazo/db/stage-a";
import { transact } from "../../torchling/stage-a-composition/status.js";
import type { Lens, Subject } from "./insights.js";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function positionLabel(
  botName: string,
  effective: EffectivePosition,
  appointed?: Awaited<ReturnType<typeof privatePosition>>,
) {
  if (appointed?.job.name) return `${appointed.job.name} · 个人已任岗位`;
  const roleId = effective.role ?? (effective.main ? "ROLE-001" : undefined);
  if (roleId) {
    const preset = lookupPreset(roleId);
    const template = templates.roles.find((item) => item.id === roleId);
    const base = preset?.profile?.role.name ?? template?.name ?? botName;
    return effective.post?.profile ? `${base} · 组织岗位` : `${base} · 标准岗位`;
  }
  if (effective.post?.profile) return `${botName} · 组织岗位`;
  return `${botName} · 通用协助岗位`;
}

export async function cognition(
  db: PrismaClient,
  scope: Subject,
  owned: boolean,
  service = false,
  native?: { pool: Pool; threadId: string | null },
) {
  const { org, botId, spaceId, userId } = scope;
  const bot = await db.bot.findFirstOrThrow({
    where: { id: botId, spaceId, archivedAt: null },
    select: {
      name: true,
      description: true,
      instructions: owned,
      modelId: true,
      disabledBuiltinTools: owned,
    },
  });
  const personal = owned ? supplementalInstructions(bot.instructions, sha256).trim() : "";
  const roles = await effectiveTaskRoles(db, org, scope);
  const { standard, charter } = await taskRoleStandards(db, org, scope);
  const docs =
    owned || service
      ? await db.memoryDocument.findMany({
          where: {
            spaceId,
            userId,
            OR: service
              ? [{ scope: "bot", botId }]
              : [
                  { scope: "bot", botId },
                  { scope: "user", botId: null },
                ],
          },
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: 50,
          select: { id: true, path: true, scope: true, content: true, revision: true },
        })
      : [];
  const active = docs
    .filter((d) => d.content.trim())
    .map((d) => ({
      ref: hash(d.id),
      source: d.path,
      scope: d.scope,
      text: d.content.trim().slice(0, 400),
      revision: d.revision,
    }));
  // Superseded revisions are evidence, never candidates for the prompt. Don't even read their bodies.
  const archived = docs.length
    ? await db.$queryRaw<{ path: string; revision: number; n: number }[]>`
 SELECT d.path,r.revision,count(*) OVER()::int AS n FROM memory_revisions r JOIN memory_documents d ON d.id=r."documentId"
 WHERE d."spaceId"=${spaceId} AND d."userId"=${userId} AND ((d.scope='bot' AND d."botId"=${botId}) OR (${!service} AND d.scope='user' AND d."botId" IS NULL))
 AND r.revision<d.revision ORDER BY r."createdAt" DESC LIMIT 4`
    : [];
  const rules = [
    standard && { source: "企业规范", version: standard.version },
    charter && { source: "组织纲领", version: `第 ${charter.revision} 版` },
  ].filter(Boolean);
  const skills = owned
    ? (await boundTorchSkills(db, scope)).filter((row) => row.active && row.mode === "required")
    : [];
  // The native composer uses equipped(), not the role's list of required skills.
  // Scope binding needs an ID even before a thread exists. No thread or skill data is returned.
  async function nextPosition() {
    if (!owned || service || !native || !bot.disabledBuiltinTools) return null;

    const current = {
      orgId: org,
      userId,
      spaceId,
      botId,
      threadId: native.threadId ?? botId,
      channel: "native" as const,
    };
    return transact(native.pool, current, async (tx) => {
      const effective = await loadEffectivePositionSix(tx, current, {
        fallback: { ...bot, skill_disabled: bot.disabledBuiltinTools?.includes("skill_read") },
        runtime: true,
      });
      const appointed = effective.post
        ? undefined
        : await privatePosition(tx, current, effective.before.six[4]);
      return { effective, appointed };
    });
  }
  const position = await nextPosition();
  const effective = position?.effective ?? null;
  const appointed = position?.appointed;
  const choice = owned ? await companyChatModel(db, org, scope) : null;
  const summary = roles.map((role) => {
    const template = templates.roles.find((item) => item.id === role.id);
    const [duties, boundaries] = role.duties.split("\n决策边界：");
    return {
      name: role.name,
      fields: [
        template?.objective || role.name,
        template?.responsibilities.join("\n") || duties?.replace(/^岗位职责：/, ""),
        template?.boundaries.join("\n") || boundaries,
        [role.output, role.criteria].filter(Boolean).join("\n"),
        skills
          .filter((row) => row.role === role.key)
          .map((row) => row.item.name)
          .join("、") || template?.skills,
        personal,
      ],
    };
  });
  // Native chat uses the Bot's own six fields when no business post is assigned.
  if (!summary.length && owned)
    summary.push({
      name: bot.name + " · 会话岗位",
      fields: [
        bot.name,
        bot.description?.trim() || "答复当前会话的请求",
        "仅在获准的数据范围内工作",
        "区分已核实信息和未决事项",
        skills.map((row) => row.item.name).join("、"),
        personal,
      ],
    });
  return {
    name: bot.name,
    model: choice?.manual ? choice.modelId : null,
    persona: bot.description?.trim() || personal || null,
    roles: effective
      ? [
          {
            name: positionLabel(bot.name, effective, appointed),
            roleId:
              appointed?.job.id ?? effective.role ?? (effective.main ? "ROLE-001" : undefined),
            fields: positionFields((appointed?.content ?? effective.before).six),
            revision: appointed?.revision ?? (effective.revision || 1),
            digest: (appointed?.content ?? effective.before).contentDigest,
          },
        ]
      : summary,
    positionRevision: appointed?.revision ?? (effective?.revision || undefined),
    dynamicSkills: effective?.skills.length ?? null,
    rules,
    active,
    excluded: archived[0]?.n ?? 0,
    archive: archived.map(({ path, revision }) => ({ path, revision })),
    owned,
  };
}

type Doc = { id: string; scope: string; revision: number; content: string };
function hash(text: string) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
export async function traceRequest(
  db: PrismaClient,
  scope: Subject,
  instructions: string,
  prompt: string,
  history: { role: string; content: unknown }[],
  docs: Doc[],
  rules: string[],
  excluded = 0,
  versions: string[] = [],
) {
  const { userId, spaceId, botId } = scope;
  // Internal plans are never promoted into workbench documents or history.
  if (
    [
      instructions,
      prompt,
      ...history.map((h) => JSON.stringify(h.content)),
      ...docs.map((d) => d.content),
    ].some((x) => x && /RuntimeSnapshot|personalityRevision|six_levels/i.test(x))
  )
    throw Error("Internal schedule data");
  const selected = new Set(docs.map((d) => d.id));
  const current = await db.memoryDocument.findMany({
    where: {
      userId,
      spaceId,
      OR: [
        { scope: "bot", botId },
        { scope: "user", botId: null },
      ],
    },
    select: { id: true, revision: true, scope: true },
  });
  const [row] = await db.$queryRaw<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM memory_revisions r JOIN memory_documents d ON d.id=r."documentId"
   WHERE d."spaceId"=${spaceId} AND d."userId"=${userId} AND ((d.scope='bot' AND d."botId"=${botId}) OR (d.scope='user' AND d."botId" IS NULL)) AND r.revision<d.revision`;
  return {
    sentAt: new Date().toISOString(),
    digest: hash(JSON.stringify([instructions, prompt, history])),
    systemChars: instructions.length,
    promptChars: prompt.length,
    history: history.map((h) => ({
      role: h.role,
      chars:
        typeof h.content === "string" ? h.content.length : (JSON.stringify(h.content)?.length ?? 0),
    })),
    included: docs.map((d) => ({
      ref: hash(d.id),
      scope: d.scope,
      revision: d.revision,
      chars: d.content.length,
    })),
    filtered: current
      .filter((d) => !selected.has(d.id))
      .map((d) => ({
        ref: hash(d.id),
        scope: d.scope,
        revision: d.revision,
        reason: "不在本轮选用范围",
      })),
    archived: row?.n ?? 0,
    excluded,
    limits: rules.map((r, index) => ({
      version: versions[index] ?? "版本未取得",
      ref: hash(r),
      source: r.length,
      sent: Math.min(r.length, 400),
      clipped: Math.max(0, r.length - 400),
    })),
  };
}
export type Slice = {
  evidence?: Awaited<ReturnType<typeof traceRequest>>;
  model: string;
  system: number;
  memory: number;
  rules: number;
  history: number;
  tools: number;
};
export async function recordSlices(db: PrismaClient, scope: Subject, op: string, s: Slice) {
  await db.$executeRaw`INSERT INTO torchling_governance.own_workbench_slices
 (org,uid,space,bot,operation,model,system_count,memory_count,rule_count,history_count,tool_count,evidence)
 VALUES (${scope.org},${scope.userId},${scope.spaceId},${scope.botId},${op},${s.model},${s.system},${s.memory},${s.rules},${s.history},${s.tools},${JSON.stringify(s.evidence ?? null)}::jsonb)
 ON CONFLICT DO NOTHING`;
}

// Count reviewed constraints on visible live orders without exposing any review payload.
async function pendingConstraints(db: PrismaClient, scope: Subject, thread: string) {
  const { org, userId, spaceId, botId } = scope;
  return db.$transaction(async (tx) => {
    await enterAccessScope(tx, {
      orgId: org,
      userId,
      spaceId,
      botId,
      threadId: thread,
      channel: "native",
    });
    const [row] = await tx.$queryRaw<{ n: number }[]>`
      SELECT coalesce(sum(p.n),0)::int AS n FROM torchling_governance.work_orders w
      JOIN LATERAL (
        SELECT jsonb_array_length(f.detail_ref::jsonb) AS n
        FROM torchling_governance.a_intent_review i
        JOIN torchling_governance.a_event a ON a.org=i.org AND a.space_id=i.space_id
          AND a.actor=i.actor AND a.stream_id=i.subject_id AND a.kind='review-confirmed' AND a.detail_ref=i.id
        JOIN torchling_governance.a_event f ON f.org=i.org AND f.space_id=i.space_id AND f.actor=i.actor
          AND f.kind='review-fragment' AND f.stream_id=i.constraints_ref->>'id' AND f.digest=i.constraints_ref->>'digest'
        WHERE i.org=w.org AND i.space_id=w.space_id AND i.actor=w.creator_id AND i.subject_kind='task'
          AND i.subject_id=w.confirm_id::text AND i.subject_rev=w.preview_revision::text AND i.status='pass'
        ORDER BY a.occurred_at DESC LIMIT 1
      ) p ON true
      WHERE w.org=${org} AND w.space_id=${spaceId} AND w.creator_id=${userId} AND w.lead_bot_id=${botId}
        AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL
        AND EXISTS (SELECT FROM torchling_governance.work_people(w.org,w.space_id,${userId}))`;
    return row?.n ?? 0;
  });
}

export async function audit(
  db: PrismaClient,
  scope: Subject,
  lens: Lens,
  profile: Awaited<ReturnType<typeof cognition>>,
  operation?: string,
) {
  const { org, userId, spaceId, botId } = scope;
  const run = lens.thread_id
    ? await db.run.findFirst({
        where: { userId, spaceId, botId, threadId: lens.thread_id, startedAt: { not: null } },
        orderBy: { startedAt: "desc" },
        select: { id: true, modelId: true, startedAt: true },
      })
    : null;
  const op = operation ?? run?.id ?? (lens.last_turn ? `workbench:${lens.last_turn}` : null);
  const planned = {
    model: profile.model,
    system: 2 + Number(profile.roles.length > 0),
    dynamicSkills: profile.dynamicSkills,
    memory: profile.active.length,
    constraints:
      profile.owned && lens.thread_id ? await pendingConstraints(db, scope, lens.thread_id) : null,
    history: lens.thread_id
      ? await db.message.count({
          where: { threadId: lens.thread_id, role: { in: ["bot", "user"] } },
        })
      : lens.history_size,
    tools: null,
  };
  if (!op) return { source: "prepared", ...planned };
  const records = await db.usageRecord.findMany({
    where: { userId, spaceId, botId, OR: [{ operationId: op }, { runId: op }] },
    orderBy: { createdAt: "desc" },
    take: 1,
    select: {
      model: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
      reasoningTokens: true,
      totalTokens: true,
      createdAt: true,
    },
  });
  const usage = records[0];
  const [slices] = await db.$queryRaw<
    Slice[]
  >`SELECT model,system_count AS system,memory_count AS memory,rule_count AS rules,
 history_count AS history,tool_count AS tools,evidence FROM torchling_governance.own_workbench_slices
 WHERE org=${org} AND uid=${userId} AND space=${spaceId} AND bot=${botId} AND operation=${op}`;
  // Retain the debugger's access gate. Project counts only, never payload or field text.
  const [wire] =
    !slices && run
      ? await db.$queryRaw<Slice[]>`SELECT e.model,
 (SELECT count(*)::int FROM jsonb_array_elements(e.fields) f WHERE f->>'field' LIKE 'system%' OR f->>'field' LIKE 'instructions%') AS system,
 (SELECT count(*)::int FROM jsonb_array_elements(e.provenance) f WHERE f->>'kind' LIKE '%记忆%' AND f->'fields'<>'[]') AS memory,
 (SELECT count(*)::int FROM jsonb_array_elements(e.provenance) f WHERE f->>'kind' IN ('企业规范','组织纲领') AND f->'fields'<>'[]') AS rules,
 (SELECT count(*)::int FROM jsonb_array_elements(e.provenance) f WHERE f->>'kind'='对话历史' AND f->'fields'<>'[]') AS history,
 (SELECT count(*)::int FROM jsonb_array_elements(e.fields) f WHERE f->>'field' LIKE 'tools%') AS tools
 FROM torchling_governance.personal_debug_events e JOIN torchling_governance.active_bot_debuggers g USING(org,uid)
 JOIN torchling_governance.bot_debug_grants d USING(org,uid)
 WHERE e.org=${org} AND e.uid=${userId} AND e.space=${spaceId} AND e.bot=${botId} AND e.run=${op}
 AND e.conversation=${lens.thread_id} AND e.phase='dispatch' AND e.payload_state='captured' AND e.payload_expires>now()
 AND d.can_view_payload AND jsonb_array_length(e.fields)>0 ORDER BY e.at DESC LIMIT 1`
      : [];
  return {
    source: slices || wire ? "actual" : "partial",
    ...(slices ?? wire),
    operation: op,
    usage,
    receipt:
      usage &&
      (usage.totalTokens != null || usage.inputTokens != null || usage.outputTokens != null)
        ? "received"
        : "missing",
    model: usage?.model ?? slices?.model ?? wire?.model ?? run?.modelId ?? null,
    at: slices?.evidence?.sentAt ?? run?.startedAt ?? usage?.createdAt,
    planned,
  };
}
