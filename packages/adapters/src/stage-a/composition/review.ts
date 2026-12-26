import type { Ref, Scope, StageATx } from "@rakazo/contracts/stage-a";
import {
  ConstraintSchema,
  crossWorkflowCommand,
  RefSchema,
  SixFindingsSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import { append, bindScope, delegationChain } from "@rakazo/db/stage-a";
import { z } from "zod";
import { digest, reference } from "../intent/digest.js";
import type { ReviewInput } from "../intent/review.js";
import { dimensions } from "../intent/review.js";
import { handle } from "./billing.js";
import type { PhaseOneServices } from "./mount.js";
import {
  activeSources,
  defaultPolicy,
  guardConditions,
  guardSources,
  sourceBasis,
} from "./source-guard.js";
import type { Runtime } from "./tenant.js";
import { membership, transaction } from "./tenant.js";

const rule = z.object({
  dimension: z.enum(dimensions),
  constraint: ConstraintSchema,
  requiredFacts: z.array(z.string()),
  forbiddenFacts: z.array(z.string()),
  reason: z.string().min(1),
});
export const reviewPolicySchema = z.object({
  org: z.string(),
  privateGoal: z
    .object({
      revision: z.string().trim().min(1).max(64),
      content: z.string().trim().min(1).max(16000),
      approvedBy: z.string().trim().min(1),
      approved: z.literal(true),
    })
    .optional(),
  standards: z.array(z.object({ digest: z.string(), rules: z.array(rule).min(1) })),
});
// Empty placeholders carry no tenant identity or rules. Any other field
// requires the existing tenant-bound check, including a private goal approval.
const emptyReviewPolicy = z.strictObject({
  org: z.literal("").optional(),
  standards: z.tuple([]).optional(),
});
const task = z
  .object({
    id: z.string().optional(),
    title: z.string().optional(),
    objective: z.string().optional(),
    goal: z.string().optional(),
    message: z.string().optional(),
    name: z.string().optional(),
  })
  .passthrough();
type Entry = Parameters<PhaseOneServices["resolveEntry"]>[0];
type Review = { s: Scope; e: Entry; input: ReviewInput };
export function reviewServices(
  r: Runtime,
  reserve: (s: Scope, subject: Ref, runId: string, operationId: string) => Promise<Ref>,
): Pick<PhaseOneServices, "resolveEntry" | "review"> {
  async function within<T>(e: Entry, s: Scope, fn: (db: Pick<PoolClient, "query">) => Promise<T>) {
    if (!e.orderTx) return transaction(r.pool, s, fn);
    if (
      (e.kind !== "task" &&
        e.kind !== "delegation" &&
        e.kind !== "workflow" &&
        e.kind !== "goal") ||
      !r.caller
    )
      throw new ClientError("FORBIDDEN", "工作单身份未核实");
    if (e.kind === "goal") {
      const caller = await r.caller();
      if (
        !caller?.sessionId ||
        caller.actor.spaceId !== s.spaceId ||
        caller.actor.userId !== s.userId ||
        e.phase !== "confirm"
      )
        throw new ClientError("FORBIDDEN", "目标身份未核实");
      const role = await e.orderTx.query(
        "select current_user as role,current_setting('TimeZone') as zone",
      );
      if (role.rows[0]?.role !== "rakazo_app" || role.rows[0]?.zone !== "UTC")
        throw Error("数据库角色或时区未通过核验");
    }
    await bindScope(e.orderTx, s);
    return fn(e.orderTx);
  }
  // Distinguish validated cross-space commands from internal workflow drafts and evolution.
  function crossSpaceConfirmation(e: Entry) {
    if (e.kind !== "workflow" || e.phase !== "confirm" || e.orderTx || !e.actor || !e.space)
      return false;
    const { title: _title, objective: _objective, ...command } = task.parse(e.data);
    return crossWorkflowCommand.safeParse(command).success;
  }
  // A partial, invalid or foreign review configuration must never downgrade.
  function policy(e: Entry) {
    const raw = r.reviewPolicies === undefined ? r.policies : r.reviewPolicies;
    const absent =
      raw === undefined ||
      emptyReviewPolicy.safeParse(raw).success ||
      (z.object({ org: z.literal(r.org) }).safeParse(raw).success &&
        typeof raw === "object" &&
        raw !== null &&
        (!("standards" in raw) || (Array.isArray(raw.standards) && raw.standards.length === 0)) &&
        !("privateGoal" in raw));
    const workflow = crossSpaceConfirmation(e);
    const builtin = absent && (e.kind === "goal" || workflow);
    const checked = reviewPolicySchema.safeParse(builtin ? { org: r.org, standards: [] } : raw);
    if (!checked.success)
      throw new ClientError(
        "CONFLICT",
        workflow ? "工作流审查策略未配置或无效" : "目标审查策略未配置或无效",
        "REVIEW_UNAVAILABLE",
      );
    if (checked.data.org !== r.org) throw new ClientError("FORBIDDEN", "企业规范来源不符");
    return { ...checked.data, builtin, workflow };
  }
  async function sources(db: Pick<PoolClient, "query">, s: Scope, e: Entry) {
    const config = policy(e);
    const rows = await activeSources(db, s, e.kind === "goal" ? config.privateGoal : undefined);
    if (config.workflow && defaultPolicy(rows))
      throw new ClientError("CONFLICT", "企业规范未生效", "REVIEW_UNAVAILABLE");
    if (config.workflow && config.builtin && rows.length === 1 && rows[0]?.id === "enterprise") {
      const space = await db.query(
        `SELECT 1 FROM torchling_governance.visible_workspaces($1,$2) v
         WHERE v.id=$3 AND v.kind IN ('private','project')`,
        [s.orgId, s.userId, s.spaceId],
      );
      if (space.rowCount === 1)
        rows.push({
          id: "cross-space-workflow",
          revision: "1",
          content: "跨空间协作限于已授权节点和连线，参与空间的确认及执行审批不可替代。",
        });
    }
    if (
      config.builtin &&
      rows.length === 1 &&
      rows[0]?.id === "enterprise" &&
      e.orderTx &&
      e.phase === "confirm"
    ) {
      const home = await db.query(
        `SELECT 1 FROM torchling_governance.personal_workspaces h
         JOIN public.space_members sm ON sm."spaceId"=h.space AND sm."userId"=h.uid AND sm."organizationId"=h.org AND sm.role='owner'
         WHERE h.org=$1 AND h.space=$2 AND h.uid=$3
         AND NOT EXISTS(SELECT 1 FROM public.space_members other WHERE other."spaceId"=h.space AND other."userId"<>h.uid)`,
        [s.orgId, s.spaceId, s.userId],
      );
      if (home.rowCount === 1)
        rows.push({
          id: "private-goal",
          revision: "1",
          content: "私人目标须有标题与验收指标，由本人管理，不能借创建目标授权执行。",
        });
    }
    return rows;
  }
  const stored = new WeakMap<StageATx, Review>();
  const resolve = async (e: Entry) => {
    const session = await r.caller?.();
    const userId = e.actor ?? session?.actor.userId,
      spaceId = e.space ?? session?.actor.spaceId;
    if (
      e.org !== r.org ||
      !userId ||
      !spaceId ||
      (r.caller && (!session || session.actor.userId !== userId))
    )
      throw new ClientError("FORBIDDEN", "未核实的审查主体");
    const data = task.parse(
      e.delivery && e.phase === "deliver" && e.kind === "task" && e.orderTx
        ? { ...task.parse(e.data), ...(await e.delivery.original()) }
        : e.data,
    );
    const goal = data.goal ?? data.objective ?? data.title ?? data.message ?? data.name;
    if (!goal) throw new ClientError("CONFLICT", "缺少明确目标");
    const subject = reference(data.id ?? `${e.kind}-${digest(data)}`, e.version ?? "1", data);
    const s: Scope = {
      orgId: e.org,
      userId,
      spaceId,
      channel: "workflow",
      threadId: subject.id,
      botId: e.fromBot ?? "review",
    };
    const config = policy(e);
    if (config.workflow && (!session?.sessionId || session.actor.spaceId !== spaceId))
      throw new ClientError("FORBIDDEN", "工作流会话与空间不一致");
    return within(e, s, async (db) => {
      const member = await membership(r, db, s);
      if (
        !member.space_role ||
        (!member.policy &&
          !(
            e.kind === "workflow" &&
            e.orderTx &&
            session &&
            session.actor.spaceId === spaceId &&
            (
              await db.query(
                "SELECT 1 FROM torchling_governance.ai_organizations WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND current_user='rakazo_stage_a_evolution'",
                [e.org, spaceId, userId],
              )
            ).rowCount === 1
          ))
      )
        throw new ClientError("FORBIDDEN", "当前工作区不可用");
      const applied = await sources(db, s, e);
      const basis = sourceBasis(applied);
      if (!basis.some((x) => x.id === "enterprise") || basis.length < 2)
        throw new ClientError(
          "CONFLICT",
          e.kind === "goal"
            ? "企业规范、组织纲领或已批准的私人目标规则尚未生效"
            : "企业规范或组织纲领未生效",
        );
      const scenario =
        e.kind === "workflow"
          ? "工作流"
          : e.kind === "goal"
            ? "目标分解"
            : e.kind === "delegation"
              ? "子任务"
              : "任务生成";
      const standards: ReviewInput["standards"] = basis.flatMap((source) => {
        const personal = config.builtin && source.id === "private-goal";
        const workflow = config.builtin && config.workflow;
        const group =
          config.standards.find((g) => g.digest === source.digest) ??
          (personal ||
          workflow ||
          (source.id === "enterprise" &&
            (defaultPolicy(applied) ||
              (config.builtin && basis.some((x) => x.id === "private-goal"))))
            ? {
                rules: dimensions.map((dimension, i) => ({
                  dimension,
                  requiredFacts: personal ? ["goal", "title", "draft"] : [e.kind],
                  forbiddenFacts: ["bypassApproval", "externalWithoutApproval"],
                  reason: "任务必须符合已授权范围和审批要求",
                  constraint: {
                    id:
                      (personal
                        ? "personal-goal-v1-"
                        : workflow
                          ? `workflow-v1-${source.id}-`
                          : "baseline-v1-") + i,
                    requirement: (personal
                      ? [
                          "由目标所有人提出",
                          "指定可衡量的目标",
                          "交付范围限于授权空间",
                          "仅可访问已授权资料",
                          "单独审批执行操作",
                          "依据指标验收",
                        ]
                      : [
                          "明确请求来源",
                          "注明可验证的交付目标",
                          "限定成果的接收范围",
                          "保护私密数据与凭据",
                          "先预览高风险变更再请有权人员确认",
                          "据实报告结果与异常",
                        ])[i]!,
                    passWhen: "交付记录可核对且未越权",
                    evidenceKind: "交付核验记录",
                  },
                })),
              }
            : undefined);
        if (!group) throw new ClientError("CONFLICT", "规范修订未完成规则复核");
        return group.rules.map((x) => ({
          ...x,
          source,
          appliesTo: [scenario],
          affects: ["goal", "scope", "logic", "rules", "risk"],
        }));
      });
      if (
        e.kind === "goal" &&
        (!dimensions.every((d) => standards.some((rule) => rule.dimension === d)) ||
          new Set(standards.map((rule) => rule.constraint.id)).size !== standards.length)
      )
        throw new ClientError("CONFLICT", "目标规则维度不完整或约束编号重复", "REVIEW_UNAVAILABLE");
      guardConditions(standards.map((x) => x.constraint));
      guardSources(applied, standards);
      const values = [
        e.kind,
        e.trigger,
        ...Object.keys(data).filter((k) => data[k] != null && data[k] !== ""),
      ];
      const facts: ReviewInput["facts"] = {
        动机: values,
        目标: values,
        价值: values,
        边界: values,
        路径: values,
        一致性: values,
      };
      const findings = SixFindingsSchema.parse(
        dimensions.map(
          (d) =>
            d +
            " · " +
            standards
              .filter((x) => x.dimension === d)
              .map((x) => x.constraint.requirement)
              .join("、"),
        ),
      );
      const input: ReviewInput = {
        subject,
        basis,
        goal,
        scenario,
        triggers: [e.trigger],
        standards,
        facts,
        findings,
        changes: [],
      };
      const ancestors =
        e.kind === "delegation"
          ? await delegationChain(
              db,
              s,
              z.string().parse(data.workId),
              z.string().parse(data.dispatchId),
              z.string().parse(data.parentRunId),
            )
          : undefined;
      return { s, e, input, ancestors };
    });
  };
  return {
    async resolveEntry(e) {
      const rev = await resolve(e),
        { s, input } = rev,
        { subject, basis } = input;
      const tx = handle();
      stored.set(tx, rev);
      const current = async () => digest((await resolve(e)).input) === digest(input);
      const events = async (kind: string) =>
        transaction(
          r.pool,
          s,
          async (db) =>
            (
              await db.query(
                "select object_ref,digest,rev_after::text as rev,detail_ref from torchling_governance.a_event where org=$1 and space_id=$2 and recipient_ref=$3 and stream_id=$4 and kind=$5",
                [s.orgId, s.spaceId, s.userId, subject.id, kind],
              )
            ).rows,
        );
      const delivery =
        e.kind === "task" && e.phase === "deliver" && e.orderTx ? e.delivery : undefined;
      let captured: ReviewInput["standards"][number]["constraint"][] = [];
      return {
        tx,
        subject,
        basis,
        changes: [],
        signal: r.signal,
        authorize: current,
        ancestors: rev.ancestors,
        reserve: () => {
          const run = z.object({ runId: z.string(), operationId: z.string() }).parse(e.data);
          return reserve(s, subject, run.runId, run.operationId);
        },
        confirm: async (decision) => {
          if (decision.status !== "pass" || !(await current())) return false;
          if (delivery) {
            // Match the immutable confirmation, not the new batch's subject or trigger.
            const approved = await within(e, s, (db) =>
              db.query(
                `SELECT 1 FROM torchling_governance.work_orders w
              JOIN torchling_governance.a_intent_review i ON i.org=w.org AND i.space_id=w.space_id AND i.actor=w.creator_id AND i.subject_kind='task' AND i.subject_id=w.confirm_id::text AND i.subject_rev=w.preview_revision::text
              JOIN torchling_governance.a_event a ON a.org=i.org AND a.space_id=i.space_id AND a.actor=i.actor AND a.stream_id=i.subject_id AND a.kind='review-confirmed' AND a.detail_ref=i.id
              WHERE w.org=$1 AND w.space_id=$2 AND w.creator_id=$3 AND w.id::text=$4 AND w.confirm_id::text=$5 AND w.preview_revision::text=$6 AND w.criteria_version::text=$7 AND w.state IN ('open','returned')
              AND i.status='pass' AND i.basis_digest=$8 AND i.constraints_ref->>'digest'=$9`,
                [
                  s.orgId,
                  s.spaceId,
                  s.userId,
                  subject.id,
                  delivery.confirmId,
                  delivery.revision,
                  subject.rev,
                  digest(decision.basis),
                  digest(decision.constraints),
                ],
              ),
            );
            if (approved.rowCount !== 1) return false;
            captured = [...decision.constraints];
            return true;
          }
          return (
            e.phase === "confirm" ||
            (await events("review-confirmed")).some((x) => x.digest === decision.decisionRef.digest)
          );
        },
        project: async (decision, version) => {
          if (decision.status !== "pass" || version !== subject.rev || !(await current()))
            throw new ClientError("CONFLICT", "确认条件发生变化");
          await within(e, s, async (db) => {
            const kind = e.phase === "confirm" ? "review-confirmed" : "review-projected";
            const prior = await db.query(
              "select 1 from torchling_governance.a_event where stream_id=$1 and operation_id=$2 and kind=$3",
              [subject.id, decision.decisionRef.digest, kind],
            );
            if (!prior.rowCount)
              await append(
                db,
                s,
                subject.id,
                decision.decisionRef.digest,
                kind,
                decision.decisionRef,
                reference(`decision:${subject.id}`, subject.rev, decision).digest,
              );
          });
        },
        proofs: async () => {
          if (delivery) {
            // The manifest proves submission against each confirmed constraint only.
            // Execution success and acceptance still require their own checks.
            const evidence = delivery.evidence.trim();
            if (!evidence || !/^[a-f0-9]{64}$/.test(delivery.manifest)) return [];
            const source = reference(subject.id, subject.rev, [
              subject,
              delivery.manifest,
              digest(evidence),
            ]);
            return captured
              .filter((c) => c.evidenceKind.trim().length > 0)
              .map((c) => ({
                id: c.id,
                kind: c.evidenceKind,
                version: subject.rev,
                verified: true,
                source,
              }));
          }
          return (await events("verified-evidence")).map((x) => ({
            id: x.object_ref,
            kind: x.detail_ref,
            version: x.rev,
            verified: true,
            source: RefSchema.parse({ id: x.object_ref, rev: x.rev, digest: x.digest }),
          }));
        },
      };
    },
    review: [
      async (_draft, _changes, _basis, tx) => {
        const value = stored.get(tx);
        if (!value) throw new ClientError("CONFLICT", "审查事务已失效");
        return value.input;
      },
      async (input, d, tx) => {
        const value = stored.get(tx);
        if (!value || input !== value.input) throw new ClientError("CONFLICT", "审查事务已失效");
        const { s, e } = value;
        await within(e, s, async (db) => {
          const current = await sources(db, s, e);
          if (digest(sourceBasis(current)) !== digest(input.basis))
            throw new ClientError("CONFLICT", "审查依据已变更");
          guardConditions(d.constraints);
          guardSources(current, [input.findings, d.constraints]);
          const decision = reference(`decision:${d.subject.id}`, d.subject.rev, d);
          const findings = reference(`findings:${decision.digest}`, d.subject.rev, input.findings);
          const constraints = reference(
            `constraints:${decision.digest}`,
            d.subject.rev,
            d.constraints,
          );
          await startPrivateWorkflow.intent.persistReview(
            db,
            {
              org: s.orgId,
              space: s.spaceId,
              actor: s.userId,
              kind: e.kind,
              basisDigest: digest(d.basis),
              previewDigest: digest(input),
              findings,
              constraints,
              decision,
            },
            d,
          );
          for (const [ref, body] of [
            [findings, input.findings],
            [constraints, d.constraints],
          ] as const) {
            const prior = await db.query(
              "select 1 from torchling_governance.a_event where stream_id=$1 and kind='review-fragment'",
              [ref.id],
            );
            if (!prior.rowCount)
              await append(
                db,
                s,
                ref.id,
                decision.digest,
                "review-fragment",
                ref,
                JSON.stringify(body),
              );
          }
        });
      },
    ],
  };
}
