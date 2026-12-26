import { isDeepStrictEqual } from "node:util";
import type { AgentRunModel } from "@rakazo/adapter-kit";
import type {
  A1Ports,
  ExecutionContext,
  StepRequest,
  ToolDefinition,
  VisionBridgeAudit,
} from "@rakazo/contracts/stage-a";
import {
  ExecutionContextSchema,
  enterpriseNormDesigner,
  HistoryItemSchema,
  ScopeSchema,
  sameRef,
  stageHarnessLayers,
  ToolDefinitionSchema,
} from "@rakazo/contracts/stage-a";
import { BACKGROUND_HELPER_TRIGGER, skillReferenceNames } from "@rakazo/core";
import type { BoundTorchSkill } from "@rakazo/db";
import { createPool, torchRoleSkillIssue } from "@rakazo/db";
import {
  append,
  previousReads,
  recordSkillRead,
  recordSkillReadFailure,
  recordSkillReadRequired,
} from "@rakazo/db/stage-a";
import { isComfyGatewayConfigured } from "../../media/comfy-gateway-client.js";
import { COMFY_SKILL_IDS } from "../../media/comfy-schemas.js";
import {
  managedDesktopTurnInstruction,
  STRUCTURED_DECISION_DISCIPLINE,
} from "../../runs/assembly/run-instructions.prompt.js";
import {
  greetingAuthorization,
  isGreetingToolDenial,
  strictReadTools,
} from "../../runs/tools/run-tool-selection.js";
import { boundOrders, requestWorkDecision } from "../../runs/tools/run-tools-work-decision.js";
import {
  operatorMaxTokens,
  resolveCompletionMaxTokens,
} from "../../runtime/pi/pi-runtime-limits.js";
import { resolveRuntimeModel } from "../../runtime/pi/pi-runtime-models.js";
import {
  isReadOnlySpaceTool,
  readOnlyStorageNames,
} from "../../storage/storage.tool-definition.js";
import { builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import { WORK_REQUEST_DECISION_TOOL } from "../../tools/builtin-work.tool-definition.js";
import {
  COMFY_SKILL_TOOL_NAMES,
  isComfySkillTool,
} from "../../tools/comfy-skill.tool-definition.js";
import {
  isProjectDefinition,
  isProjectTool,
} from "../../tools/project-work/project-work.tool-definition.js";
import { nativeApprovalId } from "../access/check-action.js";
import { platformFloor, renderPosition, systemSlot } from "../access/position.prompt.js";
import { evolutionGate } from "../evolution/evolution-tools.js";
import { digest, reference } from "../intent/digest.js";
import { fundedTool, personalTool } from "../intent/effects.js";
import { windowParts, windowPort } from "../intent/window.js";
import { buildStepRequest } from "../schedule/step-request.js";
import type { State } from "./billing.js";
import { account, handle } from "./billing.js";
import { observer, recordVisionBridgeFailure } from "./evidence.js";
import type { PhaseOneServices } from "./mount.js";
import { withStageAServices } from "./mount.js";
import type { PaidTools } from "./paid-tools.js";
import { defaultExpression, injectedPersona } from "./persona-prompt.js";
import type { PersonalTools } from "./personal-tools.js";
import {
  isPersonalTool,
  mountedPersonalTool,
  needsTaintConfirmation,
  personalReads,
  personalScope,
} from "./personal-tools.js";
import { personalToolInstruction } from "./personal-tools.prompt.js";
import { policyRead, policyReadTool, registerPolicyRead } from "./policy-read.js";
import { regression } from "./regression.js";
import { replyHistory } from "./reply-marker.js";
import { reviewServices } from "./review.js";
import { currentSkillId, explicitSkill } from "./runtime-defaults.js";
import { skillProcedure, skillTimeTail } from "./skill-version.prompt.js";
import {
  activeSources,
  currentPolicy,
  guardConditions,
  guardPlatform,
  guardSources,
  sourceBasis,
} from "./source-guard.js";
import {
  isPersonalMainAssistant,
  specialistDraftHandoffInstruction,
} from "./specialist-draft-handoff.prompt.js";
import type { Runtime } from "./tenant.js";
import {
  AI_ORG_COLLAB_TOOL_NAMES,
  authority,
  checkedFacts,
  context,
  operation,
  resolveModel,
  transaction,
  verify,
} from "./tenant.js";

const AI_ORG_COLLAB_TOOL_SCHEMAS = new Map<string, Record<string, unknown>>(
  builtinAgentTools
    .filter((tool) => AI_ORG_COLLAB_TOOL_NAMES.has(tool.name))
    .map((tool) => [tool.name, tool.inputSchema]),
);

type RecordState = {
  runtime: Runtime;
  personal?: PersonalTools;
  paid?: PaidTools;
  isProjectBot?: boolean;
  isAiOrg?: boolean;
  replyMarker?: string;
  sourceDigest: string;
  persona: Awaited<ReturnType<typeof context>>["choice"]["persona"];
  model: AgentRunModel;
  vision: boolean;
  visionBridge?: VisionBridgeAudit;
  greeting?: boolean;
  usage?: (cost: string) => void;
  denyDepth?: () => never;
  ctx: ExecutionContext;
  state?: State;
  pin?: () => Promise<void>;
};

import { checkBody, conversation, encodeConversation } from "./outbound.js";

const canonicalWebSearch = builtinAgentTools.find((tool) => tool.name === "web_search");
function isCanonicalServiceWebSearch(
  channel: string,
  isProjectBot: boolean | undefined,
  def: {
    name: string;
    description?: string;
    inputSchema: Record<string, unknown>;
    route?: unknown;
  },
) {
  return (
    channel === "service" &&
    !isProjectBot &&
    def.name === "web_search" &&
    !def.route &&
    canonicalWebSearch !== undefined &&
    def.description === canonicalWebSearch.description &&
    isDeepStrictEqual(def.inputSchema, canonicalWebSearch.inputSchema)
  );
}

const currentVersions = new Set([
  "",
  "latest",
  "current",
  "最新",
  "最新版",
  "最新版本",
  "当前",
  "当前版本",
  "当前最新版",
]);

const INDEX_LINE_SKILL_ID_RE =
  /(?:^|\s·\s)(uuid:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|(?:builtin|platform):[^\s·]+)(?:\s·\s|$)/i;

function stripLeadingSkillTags(name: string) {
  return name.trim().replace(/^(?:(?:\[[^\]]*\]|【[^】]*】)\s*)+/u, "");
}

function readOptionalSkillArg(record: Record<string, unknown>, key: string) {
  if (!(key in record)) return { present: false as const, value: undefined };
  const raw = record[key];
  if (raw === undefined || raw === null) return { present: false as const, value: undefined };
  if (typeof raw !== "string")
    return { present: true as const, invalid: true as const, value: raw };
  const trimmed = raw.trim();
  if (!trimmed) return { present: false as const, value: undefined };
  return { present: true as const, invalid: false as const, value: trimmed };
}

function resolveCompositeIndexQuery<
  T extends { name: string; ref: ExecutionContext["skills"][number] },
>(query: string, skills: readonly T[]) {
  const embedded = INDEX_LINE_SKILL_ID_RE.exec(query);
  if (!embedded?.[1]) return [];
  const targetId = currentSkillId(embedded[1]);
  const hit = skills.filter((x) => x.ref.id === targetId);
  if (hit.length !== 1) return [];
  const prefix = query.slice(0, embedded.index).trim();
  if (!prefix) return hit;
  const targetName = hit[0]!.name.trim().toLowerCase();
  const prefixLower = prefix.toLowerCase();
  return targetName === prefixLower ||
    stripLeadingSkillTags(hit[0]!.name).toLowerCase() === prefixLower
    ? hit
    : [];
}

export function resolveSkill(
  args: unknown,
  skills: readonly { name: string; ref: ExecutionContext["skills"][number] }[],
) {
  if (!args || typeof args !== "object") throw Error("请提供已挂载技能的编号或名称");
  const record = args as Record<string, unknown>;
  if ("file" in record && record.file !== undefined && record.file !== null && record.file !== "")
    throw Error("请提供已挂载技能的编号或名称");
  const idArgs = [
    readOptionalSkillArg(record, "skillId"),
    readOptionalSkillArg(record, "id"),
    readOptionalSkillArg(record, "skill"),
  ];
  const nameArg = readOptionalSkillArg(record, "name");
  const version = "version" in record ? record.version : undefined;
  const invalidArg =
    idArgs.some((a) => a.present && a.invalid) || (nameArg.present && nameArg.invalid);
  const suppliedIds = idArgs
    .filter((a): a is { present: true; invalid: false; value: string } => a.present && !a.invalid)
    .map((a) => currentSkillId(a.value));
  const distinctIds = new Set(suppliedIds);
  if (invalidArg || distinctIds.size > 1) {
    const candidates = skills.map(({ name, ref }) => ({ skillId: ref.id, name }));
    throw Error(
      `技能未挂载或编号与名称不符，请使用 skillId 或完整名称。当前已挂载候选 ${JSON.stringify(candidates)}`,
    );
  }
  const id = suppliedIds[0];
  const query = nameArg.present && !nameArg.invalid ? nameArg.value : "";
  // A version pin must never disambiguate a name, and an explicit ID is never fuzzy.
  let matches = query
    ? skills.filter((x) => x.ref.id === currentSkillId(query))
    : id !== undefined
      ? skills.filter((x) => x.ref.id === id)
      : [];
  if (query && !matches.length) matches = resolveCompositeIndexQuery(query, skills);
  if (query && !matches.length) matches = skills.filter((x) => x.name.trim() === query);
  if (query && !matches.length) {
    const queryLower = query.toLowerCase();
    matches = skills.filter((x) => x.name.trim().toLowerCase() === queryLower);
  }
  if (query && !matches.length) {
    matches = skills.filter(
      ({ name, ref }) =>
        ref.id.startsWith("builtin:") &&
        skillReferenceNames({ name, id: ref.id }).some(
          (alias) => alias.toLowerCase() === query.toLowerCase(),
        ),
    );
  }
  if (query && !matches.length) {
    const queryLower = query.toLowerCase();
    matches = skills.filter(
      (x) =>
        !x.ref.id.startsWith("builtin:") &&
        stripLeadingSkillTags(x.name).toLowerCase().includes(queryLower),
    );
  }
  const item = matches[0];
  if (matches.length !== 1 || !item || (id !== undefined && item.ref.id !== id)) {
    const candidates = skills.map(({ name, ref }) => ({ skillId: ref.id, name }));
    const reason = matches.length > 1 ? "技能名称有歧义" : "技能未挂载或编号与名称不符";
    throw Error(
      `${reason}，请使用 skillId 或完整名称。当前已挂载候选 ${JSON.stringify(candidates)}`,
    );
  }
  const current =
    version === undefined ||
    (typeof version === "string" && currentVersions.has(version.trim().toLowerCase()));
  if (!/^[a-f0-9]{64}$/.test(item.ref.digest) || (!current && version !== item.ref.digest))
    throw Error("版本已变更，请省略 version 或使用当前已挂载新摘要重读（完整 64 位 SHA-256）。");
  return item;
}

export function failedSkillRef(
  args: Record<string, unknown>,
  skills: Parameters<typeof resolveSkill>[1],
) {
  const { version: _version, ...identity } = args;
  try {
    return resolveSkill(identity, skills).ref;
  } catch {
    return null;
  }
}

import { timezoneGate } from "./timezone.js";
export function phaseOneRuntime(base: Runtime, billingUrl?: string) {
  const timezone = timezoneGate();
  const payer = billingUrl
    ? createPool(billingUrl, { applicationName: "stage-a-billing", poolMax: 3 })
    : undefined;
  base.signal.addEventListener(
    "abort",
    () => {
      void payer?.end();
    },
    { once: true },
  );
  function services(r: Runtime): PhaseOneServices {
    const active = new Map<string, RecordState>();
    function get(ctx: ExecutionContext) {
      const item = active.get(ctx.trace.inferenceId);
      if (!item || digest(item.ctx.scope) !== digest(ctx.scope)) throw Error("推理上下文已失效");
      return item;
    }
    const budget = account(r, payer);
    const authorize = async (ctx: ExecutionContext) =>
      (
        await verify(
          get(ctx).runtime,
          ctx,
          operation(ctx.trace, ctx.identity, "read", ctx.scope),
          get(ctx).model,
        )
      ).allowed;
    async function currentSources(ctx: ExecutionContext) {
      const sources = await transaction(r.pool, ctx.scope, (db) => activeSources(db, ctx.scope));
      if (
        ctx.purpose === "work" &&
        (!sources.some((x) => x.id === "enterprise") || sources.length < 2)
      )
        throw Error("审查依据已失效");
      if (get(ctx).sourceDigest !== digest(sourceBasis(sources))) throw Error("审查依据已变更");
      return sources;
    }
    async function guard(ctx: ExecutionContext, step: StepRequest, body?: string) {
      const sources = await currentSources(ctx);
      guardConditions(step.layers[3].constraints);
      guardPlatform(sources, step.layers[0], [step.layers.slice(1), step.tools], body);
      return sources.find((source) => source.id === "enterprise")?.revision;
    }
    const verifyOutbound: A1Ports["verifyOutbound"] = async (ctx, step, signal) => {
      signal.throwIfAborted();
      return verify(
        get(ctx).runtime,
        ctx,
        operation(ctx.trace, ctx.identity, "send", step),
        get(ctx).model,
      );
    };
    const ports: A1Ports = {
      verifyOutbound,
      async resolveExecutionContext(scope, trace, signal) {
        signal.throwIfAborted();
        const item = active.get(trace.inferenceId);
        if (
          !item ||
          digest(scope) !== digest(item.ctx.scope) ||
          digest(trace) !== digest(item.ctx.trace) ||
          !(await authorize(item.ctx))
        )
          throw Error("当前会话不可用");
        return item.ctx;
      },
      async checkAction(ctx, e, _tx, signal) {
        signal.throwIfAborted();
        return verify(get(ctx).runtime, ctx, e, get(ctx).model);
      },
      async renderPosition(pin, signal) {
        signal.throwIfAborted();
        const { six, digest } = renderPosition(pin);
        return { six, digest };
      },
    };
    async function findHold(
      s: ExecutionContext["scope"],
      root: string,
      runId: string,
      operationId: string,
    ) {
      if (!payer) throw Error("未连接计费角色");
      const cfg = budget.config();
      return transaction(
        payer,
        s,
        async (db) => {
          const row = (
            await db.query(
              "select reservation_digest from torchling_governance.a_cost_hold where org=$1 and space_id=$2 and actor=$3 and root_id=$4 and state='held' and bounds->>'currency'=$5 and run_id=$6 and operation_id=$7 and action='inference'",
              [r.org, s.spaceId, s.userId, root, cfg.bounds.currency, runId, operationId],
            )
          ).rows;
          if (row.length !== 1) throw Error("尚无对应派发预留");
          return {
            id: `hold-${row[0].reservation_digest}`,
            rev: "1",
            digest: row[0].reservation_digest,
          };
        },
        true,
      );
    }
    return {
      ...reviewServices(r, (s, subject, runId, operationId) =>
        findHold(s, subject.id, runId, operationId),
      ),
      async resolveTurn(scope, runId, threadId, signal, request) {
        signal.throwIfAborted();
        const s = ScopeSchema.parse({
          orgId: r.org,
          userId: scope.userId,
          spaceId: scope.spaceId,
          botId: scope.botId,
          threadId,
          channel: scope.discussion
            ? "group"
            : scope.supervision
              ? "supervision"
              : scope.publicConversation
                ? "service"
                : scope.peerMessage
                  ? "consult"
                  : "native",
        });
        const helper = scope.trigger === BACKGROUND_HELPER_TRIGGER;
        const candidate = personalScope(scope, s)
          ? scope.personalTurn?.(s, runId, scope.trigger)
          : undefined;
        if (helper && !candidate?.helperThread) throw Error("后台助手缺少授权");
        const runtime = candidate?.helperThread
          ? { ...r, helperThread: candidate.helperThread }
          : r;
        const model = request.model;
        const greeting = scope.trigger === "created";
        const {
          ctx: original,
          choice,
          mode,
          skills,
          zone,
        } = await context(
          runtime,
          s,
          runId,
          scope.messageRef,
          model,
          !scope.order && !scope.skillCase && !("ownPromptOnly" in scope && scope.ownPromptOnly),
          request.prompt,
        );
        // Only the resumed creator's execution may clear a wait left by a
        // different answerer. The persisted queue nonce binds it to this run.
        if (s.channel === "native" && scope.trigger === "follow_up") {
          await transaction(r.pool, s, async (db) => {
            await db.query("SET LOCAL ROLE rakazo_app");
            await db.query(
              `UPDATE torchling_governance.a_w5_work_attempts a
            SET exec_state='running',waiting_for_user_id=NULL,waiting_question_id=NULL,updated_at=clock_timestamp()
            FROM public.runs r JOIN torchling_governance.a_w5_work_decisions wd
              ON r."clientNonce"='decision-resume:'||wd.decision_id::text AND r."spaceId"=wd.space_id AND wd.status='answered'
            JOIN torchling_governance.work_orders w ON w.id=wd.work_item_id AND w.space_id=wd.space_id AND w.org=wd.org_id
            WHERE r.id=$1 AND r.trigger='follow_up' AND r."threadId"=$2 AND r."botId"=$3 AND r."userId"=$4
              AND w.creator_id=$4 AND w.org=$5 AND w.space_id=$6 AND w.lead_bot_id=$3
              AND a.org=w.org AND a.space_id=w.space_id AND a.work_id=w.id AND a.is_current AND a.exec_state='waiting_input'
              AND EXISTS (SELECT FROM torchling_governance.a_w5_work_decisions q WHERE q.org_id=w.org AND q.space_id=w.space_id AND q.work_item_id=w.id AND q.decision_id::text=a.waiting_question_id)
              AND NOT EXISTS (SELECT FROM torchling_governance.a_w5_work_decisions q WHERE q.org_id=w.org AND q.space_id=w.space_id AND q.work_item_id=w.id AND q.status='open')`,
              [runId, threadId, s.botId, s.userId, s.orgId, s.spaceId],
            );
          });
        }
        const order = scope.order;
        const decisionActor = {
          org: r.org,
          userId: s.userId,
          spaceId: s.spaceId,
          botId: s.botId,
          threadId,
          runId,
          messageId: scope.messageRef,
          orderId: order ? scope.taskId : undefined,
        };
        const ctx = order
          ? ExecutionContextSchema.parse({
              ...original,
              purpose: "work",
              goal: order.goal,
              criteria: order.criteria,
              review: order.review,
              position: { ...original.position, locked: true },
              ancestors: order.delegation?.ancestors ?? [s.botId],
              trace: {
                ...original.trace,
                workId: scope.taskId,
                dispatchId: order.delegation?.dispatchId ?? runId,
                stepId: order.delegation?.stepId ?? runId,
              },
              rootId: scope.taskId,
              dispatchReceipt: reference(runId, "1", [
                scope.taskId,
                order.review,
                order.goal,
                order.criteria,
              ]),
            })
          : original;
        const pin = order
          ? () =>
              order.pin(
                ctx,
                mode ? reference(s.botId, mode.revision, mode) : reference(s.botId, "0", null),
              )
          : undefined;
        const personal = await candidate?.bind(choice.personalMain && !choice.isAiOrg);
        const paid =
          !helper &&
          !order &&
          !scope.skillCase &&
          !greeting &&
          s.channel === "native" &&
          !("ownPromptOnly" in scope && scope.ownPromptOnly)
            ? await scope.paidTurn?.(s, r.pool)
            : undefined;
        active.set(ctx.trace.inferenceId, {
          runtime,
          personal,
          paid,
          isProjectBot: choice.isProjectBot,
          isAiOrg: choice.isAiOrg === true,
          model,
          ctx,
          vision: choice.vision,
          replyMarker:
            !order &&
            !scope.skillCase &&
            ((s.channel === "native" && scope.trigger === "user") ||
              (s.channel === "service" && !!scope.publicConversation && !scope.trigger))
              ? choice.replyMarker
              : undefined,
          greeting,
          persona: choice.persona,
          sourceDigest: choice.sourceDigest ?? digest([]),
          pin,
          usage: order?.delegation?.usage,
          denyDepth: order?.delegation?.denyDepth,
        });
        const version = {
          revision: ctx.position?.primary.rev ?? "0",
          authEpoch: ctx.authEpoch,
          cursor: scope.messageRef,
          model: choice.model,
        };
        const selected = resolveRuntimeModel(model).model;
        const total = model.contextWindow ?? selected?.contextWindow;
        if (!total || !Number.isSafeInteger(total) || total <= 0)
          throw Error("模型上下文窗口不可用");
        const reserveOut = resolveCompletionMaxTokens(
          selected?.maxTokens,
          model.maxTokens,
          undefined,
          selected?.reasoning ?? false,
          total,
          selected ? operatorMaxTokens(selected) : undefined,
        );
        const tools = new Map<string, ToolDefinition>();
        // The worker supplies only the tools enabled by this public bot's current policy.
        const isServicePostTool = (name: string) =>
          s.channel === "service" &&
          (name === "post_space_write_draft" ||
            name === "post_space_append_ledger" ||
            name === "post_space_archive_receipt");
        const isServiceWebSearch = (def: {
          name: string;
          description?: string;
          inputSchema: Record<string, unknown>;
          route?: unknown;
        }) => isCanonicalServiceWebSearch(s.channel, choice.isProjectBot, def);
        const allowReadOnlyStorage =
          (s.channel === "native" || s.channel === "supervision") &&
          !greeting &&
          !order &&
          !scope.skillCase &&
          !("ownPromptOnly" in scope && scope.ownPromptOnly);
        const isAllowedReadOnlyStorage = (def: {
          name: string;
          inputSchema: Record<string, unknown>;
          route?: unknown;
        }) => allowReadOnlyStorage && isReadOnlySpaceTool(def);
        const allowAiOrgCollab =
          s.channel === "native" &&
          !greeting &&
          !order &&
          !scope.skillCase &&
          !("ownPromptOnly" in scope && scope.ownPromptOnly) &&
          choice.isAiOrg === true;
        const isAiOrgCollabTool = (def: {
          name: string;
          inputSchema: Record<string, unknown>;
          route?: unknown;
        }) => {
          if (!allowAiOrgCollab || def.route || !AI_ORG_COLLAB_TOOL_NAMES.has(def.name))
            return false;
          const canonical = AI_ORG_COLLAB_TOOL_SCHEMAS.get(def.name);
          return canonical !== undefined && isDeepStrictEqual(def.inputSchema, canonical);
        };
        const allowComfySkillBase =
          s.channel === "native" &&
          !greeting &&
          !order &&
          !scope.skillCase &&
          !("ownPromptOnly" in scope && scope.ownPromptOnly) &&
          isComfyGatewayConfigured();
        const isAuthorizedComfyTool = async (toolName: string): Promise<boolean> => {
          if (!allowComfySkillBase || !COMFY_SKILL_TOOL_NAMES.has(toolName)) return false;
          const skillId = COMFY_SKILL_IDS[toolName as keyof typeof COMFY_SKILL_IDS];
          if (!skillId) return false;
          try {
            return await transaction(r.pool, s, async (db) => {
              const rows = (
                await db.query<BoundTorchSkill>(
                  `SELECT role_key AS role,role_name AS "roleName",skill,version,mode,active,item,revision,source_kind AS "sourceKind",params
                   FROM torchling_governance.bot_skill_rows($1,$2,$3,$4)
                   WHERE state='enabled' AND active AND skill=$5`,
                  [s.orgId, s.userId, s.spaceId, s.botId, skillId],
                )
              ).rows;
              return rows.some(
                (row) =>
                  row.skill === skillId &&
                  row.active &&
                  !torchRoleSkillIssue(row) &&
                  Array.isArray(row.item?.manifest?.tool_requirements?.suggested) &&
                  row.item.manifest.tool_requirements.suggested.includes(toolName),
              );
            });
          } catch {
            return false;
          }
        };
        const evolution = evolutionGate(r, s, runId);
        const mounted = skills.filter(
          ({ ref }) => !ref.id.startsWith("builtin:") || ref.id === enterpriseNormDesigner.id,
        );
        const named = explicitSkill(request.prompt, mounted)?.ref;
        return {
          ctx,
          isProjectBot: choice.isProjectBot,
          paid,
          evolution,
          tx: handle(),
          mainAcceptsVision: choice.vision,
          async recordVisionBridge(audit) {
            const current = active.get(ctx.trace.inferenceId);
            if (current) current.visionBridge = audit;
            if (audit.status !== "bridged" && !signal.aborted) {
              try {
                await recordVisionBridgeFailure(r, ctx, current?.persona ?? null, audit);
              } catch {
                // Keep graceful vision-bridge fallback resilient even if trace persistence fails.
              }
            }
          },
          required: [],
          named,
          async failedRead(call, args, denied) {
            if (s.channel !== "native" || signal.aborted || !(await authorize(ctx))) return;
            const target = failedSkillRef(args, skills);
            const stale =
              target &&
              typeof args.version === "string" &&
              /^[0-9a-f]{64}$/.test(args.version) &&
              args.version !== target.digest;
            await transaction(r.pool, s, (db) =>
              recordSkillReadFailure(
                db,
                s,
                runId,
                call,
                denied ? "skill-read-denied" : "skill-read-failed",
                target ?? null,
                stale ? "VERSION_CHANGED" : denied ? "READ_DENIED" : "READ_FAILED",
              ),
            );
          },
          async release() {
            const state = active.get(ctx.trace.inferenceId)?.state;
            active.delete(ctx.trace.inferenceId);
            if (state) await budget.close(state, signal.aborted);
          },
          model: async (ref) => {
            if (!sameRef(choice.model, ref) || !(await authorize(ctx)))
              throw Error("所选模型不可用");
            return model;
          },
          async readReceipt(call, ref) {
            signal.throwIfAborted();
            if (!(await authorize(ctx))) throw Error("技能授权已失效");
            await transaction(r.pool, s, (db) => recordSkillRead(db, s, runId, call, ref));
          },
          async toolSkill(args) {
            signal.throwIfAborted();
            if (!(await authorize(ctx))) throw Error("技能授权已失效");
            return resolveSkill(args, skills);
          },
          async assemble(step, _ctx, _signal, requiredRefs = []) {
            const prior = s.channel === "service" ? replyHistory(step.history) : step.history;
            const { history, latest } = conversation({ ...step, history: prior });
            if (!greeting && s.channel === "native" && mounted.length)
              latest.push({
                body: skillTimeTail(zone),
                source: "conversation",
                trust: "untrusted",
              });

            if (requiredRefs.length && s.channel === "native" && (await authorize(ctx)))
              await transaction(r.pool, s, (db) =>
                recordSkillReadRequired(db, s, runId, requiredRefs),
              );
            tools.clear();
            // Work dispatch supplies only delegation tools. Bind this platform primitive here,
            // before fitting, validating and encoding the complete step.
            const decisionName = WORK_REQUEST_DECISION_TOOL.name;
            const canRequest =
              !helper &&
              s.channel === "native" &&
              !scope.skillCase &&
              scope.trigger !== "created" &&
              !("ownPromptOnly" in scope && scope.ownPromptOnly) &&
              (order !== undefined || step.tools.some((t) => t.name === decisionName)) &&
              (await transaction(
                r.pool,
                s,
                async (db) =>
                  (
                    await boundOrders(
                      async (sql, args) => (await db.query(sql, args)).rows,
                      decisionActor,
                    )
                  ).length === 1,
              ));
            if (canRequest && order && !step.tools.some((t) => t.name === decisionName))
              step.tools = [...step.tools, WORK_REQUEST_DECISION_TOOL];
            for (const def of greeting ? [] : step.tools)
              if (
                choice.isProjectBot
                  ? isProjectDefinition(def)
                  : personal?.accepts(def) ||
                    (!helper &&
                      (paid?.accepts(def) ||
                        isAllowedReadOnlyStorage(def) ||
                        isAiOrgCollabTool(def) ||
                        (isComfySkillTool(def) && (await isAuthorizedComfyTool(def.name))) ||
                        (def.name === "work_request_decision" && canRequest) ||
                        (def.name === "skill_read" && ctx.skills.length) ||
                        isServicePostTool(def.name) ||
                        isServiceWebSearch(def) ||
                        (await evolution.fresh(def)) ||
                        (def.name === "delegate_member" &&
                          order?.delegation?.delegateTool &&
                          ctx.ancestors.length === 1 &&
                          ctx.ancestors[0] === s.botId &&
                          ctx.trace.dispatchId === runId)))
              )
                tools.set(
                  def.name,
                  ToolDefinitionSchema.parse({
                    name: def.name,
                    description: def.description,
                    inputSchema: def.inputSchema,
                  }),
                );
            if (
              !helper &&
              choice.canReadPolicy &&
              s.channel === "native" &&
              !greeting &&
              !order &&
              !scope.skillCase &&
              !("ownPromptOnly" in scope && scope.ownPromptOnly)
            ) {
              registerPolicyRead(step, tools);
            }
            if (paid?.computer && tools.has(paid.enter.name))
              latest.push({
                body: managedDesktopTurnInstruction(
                  paid.desktopRunning,
                  tools.has("space_list") || tools.has("space_read"),
                ),
                source: "conversation",
                trust: "untrusted",
              });
            const layers = stageHarnessLayers(
              {
                platform: choice.platform ?? platformFloor,
                identity: choice.personaIdentity ?? defaultExpression,
                six: ctx.position?.six ?? null,
                index: tools.has("skill_read") ? (choice.skillIndex ?? "") : "",
              },
              {
                task: {
                  goal: order ? "执行已确认工作单" : "答复当前问题",
                  procedure: [
                    choice.workflow,
                    personalToolInstruction(tools),
                    choice.isAiOrg && !choice.workflow && tools.has("message_bot")
                      ? "需要同组织其他席位协同处理时，请调用 message_bot 传入目标席位 bot_id 发起协作，严禁在正文中伪造转交结果。"
                      : "",
                    tools.has("space_list") || tools.has("space_read")
                      ? "查询或阅读当前授权微盘文件时，必须调用已挂载的只读工具 space_list / space_read 获取目录与内容：先无参调用 space_list() 获取授权空间 UUID，再传入该 space UUID 调用 space_list（支持 q 按文件名检索，parent 仅传目录条目的 UUID，勿传路径或文件夹名），最后用文件条目的 id 调用 space_read 读取正文；若目标项目/共享空间不在授权目录中，直接用大白话说明权限边界，严禁为此唤醒或进入托管云电脑，严禁编造本地文件路径，严禁在正文中输出原始 <tool_call> XML 标签。"
                      : s.channel === "native" && !greeting && !order
                        ? "当前助手未挂载共享空间或项目空间的只读微盘工具（无对应空间微盘授权）。若用户要求查阅某项目或共享空间文档，请直接用大白话说明当前私人助手无该空间微盘权限（建议切换至对应项目 Bot 或联系管理员补充授权），严禁为此唤醒托管云电脑或翻找本地磁盘，严禁编造本地文件路径。"
                        : "",
                    tools.has("work_request_decision") ? STRUCTURED_DECISION_DISCIPLINE : "",
                    !greeting && s.channel !== "live_meeting"
                      ? (specialistDraftHandoffInstruction(
                          choice.personalMain ||
                            isPersonalMainAssistant({
                              positionSix: ctx.position?.six ?? null,
                              skillIds: ctx.skills.map((skill) => skill.id),
                              skillIndex: choice.skillIndex,
                              personaIdentity: choice.personaIdentity,
                            }),
                        ) ?? "")
                      : "",
                    !greeting && s.channel === "native" && mounted.length > 0
                      ? skillProcedure(
                          mounted,
                          await transaction(r.pool, s, (db) => previousReads(db, s)),
                          step.history,
                        ).replace(/\b([a-f0-9]{12})[a-f0-9]{52}\b/gi, "$1")
                      : "",
                  ]
                    .filter(Boolean)
                    .join("\n"),
                  constraints: order?.constraints ?? [],
                  evidence: [],
                },
                untrusted: [],
                history: history.map((item) => HistoryItemSchema.parse(item)),
                latest,
              },
            );
            if (choice.persona) get(ctx).persona = injectedPersona(choice.persona, layers[1]);
            return { layers, toolNames: [...tools.keys()], reserveOut };
          },
          fit: windowPort(async () => ({
            total,
            version,
            recent: 4,
            allowed: () => true,
            measure: (layers) => ({
              tokens: windowParts(layers, [...tools.values()]).total,
              costMicros: "0",
              currency: "USD",
              calls: 0,
              steps: 0,
              slots: 0,
              elapsedMs: 0,
            }),
            current: async () => {
              if (!(await authorize(ctx))) throw Error("授权已失效");
              return version;
            },
            summarize: async (prefix) =>
              prefix
                .map((item) => item.fragments.map((f) => f.body.slice(0, 80)).join(" "))
                .join("\n"),
            commit: async (v, through, summary) => {
              if (!(await authorize(ctx))) return false;
              await transaction(r.pool, s, (db) =>
                append(
                  db,
                  s,
                  runId,
                  ctx.trace.inferenceId,
                  "compression",
                  reference(runId, v.revision, [through, summary]),
                ),
              );
              return true;
            },
          })),
          async build(layers, names, abort) {
            abort.throwIfAborted();
            const step = buildStepRequest(
              layers,
              names.map((n) => {
                const t = tools.get(n);
                if (!t) throw Error("工具注册已失效");
                return t;
              }),
            );
            const revision = await guard(ctx, step);
            await regression(r, ctx, step, mode, budget.config().bounds, revision);
            return step;
          },
          encode(step, raw) {
            if (greeting) {
              if (step.tools.length) throw Error("开场白禁止工具");
              greetingAuthorization.set(request, async () => {
                const action = operation(ctx.trace, ctx.identity, "send", step);
                const decision = await verify(get(ctx).runtime, ctx, action, model);
                return decision.allowed && Date.parse(decision.validUntil) > Date.now();
              });
              return {
                ...raw,
                executeTool: undefined,
                searchTools: undefined,
                tools: [],
                ...encodeConversation(step),
                instructions: systemSlot(ctx, step),
              };
            }
            return {
              ...raw,
              executeTool:
                tools.has("work_request_decision") || tools.has("policy_read")
                  ? async (name, args, id, ...rest) => {
                      if (name === "policy_read") {
                        signal.throwIfAborted();
                        if (!tools.has(name) || !(await authorize(ctx)))
                          throw Error("条款授权已失效");
                        return transaction(r.pool, s, (db) =>
                          policyRead(db, s, args, get(ctx).sourceDigest),
                        );
                      }
                      if (name !== "work_request_decision" || !tools.has(name))
                        return raw.executeTool?.(name, args, id, ...rest);
                      signal.throwIfAborted();
                      if (!(await authorize(ctx))) throw Error("工作单授权已失效");
                      return transaction(r.pool, s, async (db) => {
                        await db.query("SET LOCAL ROLE rakazo_app");
                        return requestWorkDecision(
                          async (sql, values) => (await db.query(sql, values)).rows,
                          decisionActor,
                          id,
                          args,
                        );
                      });
                    }
                  : raw.executeTool,
              tools: raw.tools.filter(
                (t) =>
                  tools.has(t.name) &&
                  (choice.isProjectBot
                    ? isProjectDefinition(t)
                    : personal?.accepts(t) ||
                      paid?.accepts(t) ||
                      isAllowedReadOnlyStorage(t) ||
                      isAiOrgCollabTool(t) ||
                      t === policyReadTool ||
                      t.name === "skill_read" ||
                      t.name === "delegate_member" ||
                      t.name === "work_request_decision" ||
                      isServicePostTool(t.name) ||
                      isServiceWebSearch(t) ||
                      evolution.permitted(t)),
              ),
              ...encodeConversation(step),
              instructions: systemSlot(ctx, step),
            };
          },
        };
      },
      route: [
        async (ctx) => {
          const item = get(ctx);
          const choice = await transaction(r.pool, ctx.scope, (db) =>
            resolveModel(db, ctx.scope, item.model),
          );
          return {
            vision: false,
            candidates: [
              {
                model: choice.model,
                access: true,
                outbound: true,
                capabilities: item.vision ? ["text", "vision"] : ["text"],
                paths: ["conversation"],
                purposes: item.pin ? ["work"] : ["chat"],
                tier: "default",
                main: true,
              },
            ],
            current: async (ref) => sameRef(choice.model, ref) && (await authorize(ctx)),
          };
        },
        async (ctx, event) => {
          await transaction(r.pool, ctx.scope, (db) =>
            append(
              db,
              ctx.scope,
              ctx.trace.runId,
              ctx.trace.inferenceId,
              "routing",
              reference(ctx.trace.inferenceId, ctx.authEpoch, event),
            ),
          );
        },
      ],
      window: [
        async () => {
          throw Error("缺少模型窗口绑定");
        },
      ],
      skills: [
        async (ctx, ref, signal) => {
          signal.throwIfAborted();
          if (!(await authorize(ctx))) return;
          if (!ctx.skills.some((skill) => sameRef(skill, ref))) return;
          const fresh = await transaction(r.pool, ctx.scope, (db) =>
            authority(get(ctx).runtime, db, ctx.scope, ctx.trace, ctx.skills),
          );
          const found = fresh.projected.find(
            (x) => x.skill === ref.id && x.revision === ref.rev && x.version === ref.digest,
          );
          if (!found) return;
          return {
            ref,
            active: true,
            equipped: true,
            permitted: true,
            authEpoch: ctx.authEpoch,
            body: found.body,
          };
        },
      ],
      verifyOutbound,
      async buildStepRequest(layers, names, signal) {
        signal.throwIfAborted();
        if (names.length) throw Error("工具注册不可用");
        return buildStepRequest(layers, []);
      },
      billing: budget.billing,
      async estimate(ctx, signal) {
        signal.throwIfAborted();
        const item = get(ctx);
        if (item.state) throw Error("本轮已预留");
        item.state = {
          ctx,
          start: Date.now(),
          verify: () => authorize(ctx),
          provider: item.model.provider,
        };
        return budget.estimate(item.state);
      },
      async attempt(ctx, step, hold, _signal) {
        const item = get(ctx),
          state = item.state;
        if (!state || !(await authorize(ctx))) throw Error("预占或授权失效");
        if (item.pin) {
          const proof = await findHold(
            ctx.scope,
            ctx.rootId,
            ctx.trace.runId,
            ctx.trace.inferenceId,
          );
          if (!sameRef(proof, hold)) throw Error("派发预留不匹配");
        }
        await item.pin?.();
        const trace = observer(r, ctx, item.persona, step.layers[1], item.visionBridge);
        const paid = item.paid;
        const sentTools: StepRequest["tools"][] = [];
        const mountedProjectTool = (name: string) =>
          item.isProjectBot === true &&
          isProjectTool(name) &&
          currentStep().tools.some((t) => t.name === name && isProjectDefinition(t));
        const currentStep = () => {
          const base = paid?.spent()
            ? step.tools.filter((t) => !paid.withdrawn(t.name))
            : step.tools;
          return paid?.target()
            ? buildStepRequest(step.layers, [
                ...base.filter((t) => t.name !== paid.enter.name),
                ...[...paid.gui, paid.leave]
                  .filter((t) => !paid.withdrawn(t.name))
                  .map((t) =>
                    ToolDefinitionSchema.parse({
                      name: t.name,
                      description: t.description,
                      inputSchema: t.inputSchema,
                    }),
                  ),
              ])
            : paid?.spent()
              ? buildStepRequest(step.layers, base)
              : step;
        };
        return {
          tx: handle(),
          ports,
          computerTarget: paid?.target,
          replyMarker: item.replyMarker,
          async sent(body) {
            if (paid) sentTools.push(currentStep().tools);
            if (paid?.computer) {
              const target = paid.target() ?? item.model;
              state.targets ??= [];
              state.targets.push({ model: target.id, provider: target.provider });
            }
            state.sent = (state.sent ?? 0) + 1;
            await trace.sent(body);
          },
          async decode(body, target, abort, attempt) {
            abort.throwIfAborted();
            const expected = paid?.target() ?? item.model;
            if (paid && !paid.spent() && !(await paid.current())) throw Error("付费工具授权已变化");
            if (target.provider !== expected.provider || target.modelId !== expected.id)
              throw Error("模型目标变化");
            // Pi can reject an unadvertised tool before invoking executeTool. Classify
            // that attempt from its in-memory transcript before the next network send.
            if (
              ctx.purpose === "work" &&
              ctx.ancestors.length > 1 &&
              attempt?.tail.some(
                (m) =>
                  m.role === "assistant" &&
                  m.content.some((p) => p.type === "toolCall" && p.name === "delegate_member"),
              )
            )
              item.denyDepth?.();
            let projected: StepRequest;
            try {
              projected = paid
                ? checkBody(body, currentStep(), attempt, sentTools)
                : checkBody(body, step, attempt);
            } catch (error) {
              if (item.greeting && isGreetingToolDenial(error)) {
                await transaction(r.pool, ctx.scope, (db) =>
                  append(
                    db,
                    ctx.scope,
                    ctx.trace.runId,
                    ctx.trace.inferenceId,
                    "tool-denied",
                    reference(ctx.trace.inferenceId, "1", error.message),
                    error.message,
                  ),
                );
              }
              throw error;
            }
            if (item.greeting && attempt?.tail.length) throw Error("开场白禁止续答");
            await guard(ctx, projected, body);
            return { ctx, step: projected, system: systemSlot(ctx, projected) };
          },
          async resolve(client, input, abort) {
            abort.throwIfAborted();
            const args = input.args ?? {};
            checkModelData(args, null);
            const sources = await currentSources(ctx);
            guardSources(sources, args);
            const rules = currentPolicy(sources);
            const personalMounted = mountedPersonalTool(ctx, currentStep(), input.name);
            const personal = Boolean(item.personal) && personalMounted;
            const serviceWebSearch =
              !item.isProjectBot &&
              ctx.scope.channel === "service" &&
              input.name === "web_search" &&
              currentStep().tools.some((t) =>
                isCanonicalServiceWebSearch(ctx.scope.channel, item.isProjectBot, t),
              );
            const bounded = paid?.permits(input.name) && (await paid.current(input.name));
            if (isPersonalTool(input.name) && !serviceWebSearch) {
              if (item.personal) {
                if (!personal || !(await item.personal.current(input.name, args, client)))
                  throw Error("个人工具授权已失效");
              } else if (!bounded) throw Error("个人工具授权已失效");
            }
            const storageRead =
              !item.isProjectBot &&
              (ctx.scope.channel === "native" || ctx.scope.channel === "supervision") &&
              readOnlyStorageNames.has(input.name) &&
              currentStep().tools.some((t) => t.name === input.name);
            const aiOrgCollab =
              ctx.scope.channel === "native" &&
              item.isAiOrg === true &&
              AI_ORG_COLLAB_TOOL_NAMES.has(input.name) &&
              currentStep().tools.some((t) => t.name === input.name);
            const comfySkill =
              ctx.scope.channel === "native" &&
              COMFY_SKILL_TOOL_NAMES.has(input.name) &&
              currentStep().tools.some((t) => t.name === input.name) &&
              isComfyGatewayConfigured() &&
              (await transaction(r.pool, ctx.scope, async (db) => {
                const skillId = COMFY_SKILL_IDS[input.name as keyof typeof COMFY_SKILL_IDS];
                if (!skillId) return false;
                const rows = (
                  await db.query<BoundTorchSkill>(
                    `SELECT role_key AS role,role_name AS "roleName",skill,version,mode,active,item,revision,source_kind AS "sourceKind",params
                     FROM torchling_governance.bot_skill_rows($1,$2,$3,$4)
                     WHERE state='enabled' AND active AND skill=$5`,
                    [
                      ctx.scope.orgId,
                      ctx.scope.userId,
                      ctx.scope.spaceId,
                      ctx.scope.botId,
                      skillId,
                    ],
                  )
                ).rows;
                return rows.some(
                  (row) =>
                    row.skill === skillId &&
                    row.active &&
                    !torchRoleSkillIssue(row) &&
                    Array.isArray(row.item?.manifest?.tool_requirements?.suggested) &&
                    row.item.manifest.tool_requirements.suggested.includes(input.name),
                );
              }).catch(() => false));
            if (bounded && !currentStep().tools.some((t) => t.name === input.name))
              throw Error("工具不属于当前模型");
            return {
              approvalId: nativeApprovalId(ctx.trace.runId, input.id),
              policy: {
                ref: reference("policy", ctx.authEpoch, ctx.identity),
                batch: rules?.batch ?? 5,
                largeBytes: Math.min(65536, rules?.largeBytes ?? Infinity),
                mandatory: ["tool", "commit"],
                ...(personal ? { [personalTool]: input.name } : {}),
                ...(mountedProjectTool(input.name) ||
                bounded ||
                storageRead ||
                comfySkill ||
                aiOrgCollab ||
                serviceWebSearch
                  ? { [fundedTool]: input.name }
                  : {}),
              },
              args: {
                scope: ctx.scope,
                actor: ctx.scope.userId,
                operationId: input.id,
                action: input.name,
                objects: [ctx.identity],
                recipients: [],
                count: 1,
                bytes: Buffer.byteLength(JSON.stringify(args)),
                contentDigest: digest(args),
                impact: input.phase,
                reversible:
                  storageRead ||
                  serviceWebSearch ||
                  (mountedProjectTool(input.name) &&
                    input.name !== "torchling_project_task_create") ||
                  (personal && personalReads.has(input.name)),
                expiresAt: ctx.permission.validUntil,
                decider: ctx.scope.userId,
              },
            };
          },
          async facts(_ctx, effect) {
            const personal =
              item.personal && mountedPersonalTool(ctx, currentStep(), effect.action);
            const funded =
              paid?.permits(effect.action) &&
              currentStep().tools.some((t) => t.name === effect.action) &&
              (await paid.current(effect.action));
            const storageRead =
              !item.isProjectBot &&
              (ctx.scope.channel === "native" || ctx.scope.channel === "supervision") &&
              readOnlyStorageNames.has(effect.action) &&
              currentStep().tools.some((t) => t.name === effect.action);
            const aiOrgCollab =
              ctx.scope.channel === "native" &&
              item.isAiOrg === true &&
              AI_ORG_COLLAB_TOOL_NAMES.has(effect.action) &&
              currentStep().tools.some((t) => t.name === effect.action);
            const serviceWebSearch =
              !item.isProjectBot &&
              ctx.scope.channel === "service" &&
              effect.action === "web_search" &&
              currentStep().tools.some((t) =>
                isCanonicalServiceWebSearch(ctx.scope.channel, item.isProjectBot, t),
              );
            return transaction(r.pool, ctx.scope, async (db) => {
              let comfySkill = false;
              if (
                ctx.scope.channel === "native" &&
                COMFY_SKILL_TOOL_NAMES.has(effect.action) &&
                currentStep().tools.some((t) => t.name === effect.action) &&
                isComfyGatewayConfigured()
              ) {
                const skillId = COMFY_SKILL_IDS[effect.action as keyof typeof COMFY_SKILL_IDS];
                if (skillId) {
                  const rows = (
                    await db.query<BoundTorchSkill>(
                      `SELECT role_key AS role,role_name AS "roleName",skill,version,mode,active,item,revision,source_kind AS "sourceKind",params
                       FROM torchling_governance.bot_skill_rows($1,$2,$3,$4)
                       WHERE state='enabled' AND active AND skill=$5`,
                      [
                        ctx.scope.orgId,
                        ctx.scope.userId,
                        ctx.scope.spaceId,
                        ctx.scope.botId,
                        skillId,
                      ],
                    )
                  ).rows;
                  comfySkill = rows.some(
                    (row) =>
                      row.skill === skillId &&
                      row.active &&
                      !torchRoleSkillIssue(row) &&
                      Array.isArray(row.item?.manifest?.tool_requirements?.suggested) &&
                      row.item.manifest.tool_requirements.suggested.includes(effect.action),
                  );
                }
              }
              const fresh = await authority(item.runtime, db, ctx.scope, ctx.trace, ctx.skills);
              const checked = await checkedFacts(
                db,
                ctx,
                fresh,
                effect,
                ctx.selectedModel!,
                mountedProjectTool(effect.action) ||
                  funded ||
                  serviceWebSearch ||
                  (personal && "personalMain" in fresh && fresh.personalMain === true),
                storageRead,
                comfySkill,
                aiOrgCollab,
              );
              const tainted =
                (personal || checked.managedDesktop) && needsTaintConfirmation(effect.action)
                  ? await item.personal?.tainted()
                  : undefined;
              return { ...checked, tainted };
            });
          },
          async reconcile() {
            if (ctx.scope.channel !== "native" || !state.sent || !(await state.verify()))
              return false;
            return budget.close(state, false);
          },
          async finish(ref) {
            if (!sameRef(ref, hold)) throw Error("计费用量归属变化");
            const result = await budget.finish(state, hold);
            if (result && result.receipt.usage.costMicros !== null)
              item.usage?.(result.receipt.usage.costMicros);
            // A replay-only pause settles its hold but has no inference trace.
            if (result && result.receipt.usage.calls !== 0)
              await trace.usage(result.receipt, result.cache);
            return result;
          },
        };
      },
    };
  }
  const bind = <T>(work: () => Promise<T>, caller?: Runtime["caller"]) => {
    const entry = services({ ...base, caller });
    entry.resolveTurn = timezone.wrap(entry.resolveTurn);
    return withStageAServices(entry, work);
  };
  return Object.assign(bind, { adoptTimezone: timezone.adopt });
}

import type { ExternalRole, TaskPolicy } from "@rakazo/contracts/external-ai-org";
import {
  ExternalError,
  externalCard,
  externalId,
  externalQuestion,
  filterConfidential,
  structuredDraft,
} from "@rakazo/contracts/external-ai-org";
import { z } from "zod";
import { checkModelData } from "../schedule/step-request.js";

export function strictRuntime(policy: TaskPolicy, registered: string[], procedures: string[]) {
  const enabled =
    policy.strictTaskMode === true &&
    procedures.length === policy.boundSkillIds.length &&
    procedures.length >= 1 &&
    procedures.length <= 2;
  const limits = {
    exploration: Math.min(1, policy.explorationCap),
    caution: Math.max(5, policy.cautionFloor),
    verification: Math.max(5, policy.verificationFloor),
  };
  return {
    enabled,
    limits,
    tools: enabled ? strictReadTools(registered, policy.allowedTools) : [],
    modelData(data: unknown) {
      if (!enabled) throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
      checkModelData(data, null);
      return data;
    },
  };
}
export const strictResponse = z.strictObject({
  text: z.string().min(1).max(32000),
  outOfScope: z.boolean(),
  verified: z.boolean(),
  nodeId: externalId.optional(),
  card: externalCard.optional(),
  question: externalQuestion.optional(),
  draft: structuredDraft.optional(),
});
export function strictOutput(raw: unknown, policy: TaskPolicy, role: ExternalRole) {
  const refused = { text: policy.outOfScopeReply, outOfScope: true, verified: false };
  const clean = filterConfidential(raw, role);
  const parsed = strictResponse.safeParse(clean);
  if (!parsed.success) throw new ExternalError(400, "SCHEMA_VALIDATION_FAILED");
  const value = parsed.data;
  if (
    value.outOfScope ||
    !value.verified ||
    JSON.stringify(raw) !== JSON.stringify(clean) ||
    (role === "enterprise_readonly" && (value.draft || value.question || value.nodeId))
  )
    return strictResponse.parse(refused);
  checkModelData(value, null);
  return value;
}
