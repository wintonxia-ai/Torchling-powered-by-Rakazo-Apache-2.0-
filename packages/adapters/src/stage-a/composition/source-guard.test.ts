import { createReplyStream, redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { expect, it } from "vitest";
import { turnHistory } from "../../runtime/context/torchling-topics.js";
import { createMarkedReply, replyHistory, requiredReplyMarker } from "./reply-marker.js";
import { guardConditions, guardSources } from "./source-guard.js";

const sources = [
  { content: "企业样本SC214：交付前须核实所有日期。\n\n附上依据，确认每个数据来源。" },
  { content: "章程样本OR978：只核实本次授权的项目。\n不得自行扩大交付受众。" },
];
it("completes the service worker's text fallback without duplicating a streamed suffix", () => {
  const marker = "[H05-LIVE-20261224]";
  const text = "已完成\n" + marker;
  const service = createMarkedReply(marker, true);
  expect(service.push("已完成")).toBe("已完成");
  expect(service.finish(undefined)).toEqual({ text, delta: "\n" + marker });
  const repeated = createMarkedReply(marker, true);
  expect(repeated.push(text + marker)).toBe("已完成\n");
  expect(repeated.finish("已完成")).toEqual({ text, delta: marker });
  expect(createMarkedReply(marker, true).finish("  ").delta).toBe("");
  const native = createMarkedReply(marker, false);
  expect(native.push("工具执行中")).toBe("工具执行中");
  expect(native.finish(undefined)).toEqual({ text: undefined, delta: "" });
});
it.each(sources)("rejects marked source text with a dimension suffix %#", ({ content }) => {
  expect(() => guardSources(sources, [{ requirement: content + "（边界）" }])).toThrow(/提炼/);
});
it("rejects a normalized paragraph embedded in a serialized tool", () => {
  expect(() =>
    guardSources(sources, {
      tools: [JSON.stringify({ description: "章程样本 ＯＲ９７８：只核实本次授权的项目。" })],
    }),
  ).toThrow(/提炼/);
});
it("rejects long internal excerpts from history", () => {
  const text = "在特定日期复查交付资料和项目边界。".repeat(5);
  expect(() =>
    guardSources([{ content: "开始" + text + "结束" }], { history: [text.slice(3, 70)] }),
  ).toThrow(/提炼/);
});
it("preserves short shared phrases", () =>
  expect(() => guardSources(sources, ["交付前须核实日期", "仅看授权范围"])).not.toThrow());
it("refuses a multiline condition even without a verbatim match", () =>
  expect(() =>
    guardConditions([
      { id: "one", requirement: "核对日期", passWhen: "日期清晰\n第二章", evidenceKind: "收据" },
    ]),
  ).toThrow(/提炼/));

import type { PoolClient } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import { scope } from "../access/fixture.js";
import { baselinePolicy, platformFloor } from "../access/position.prompt.js";
import { reviewPort } from "../intent/review.js";
import { reviewServices } from "./review.js";
import {
  activeSources,
  defaultPolicy,
  guardPlatform,
  platformSlot,
  sourceBasis,
} from "./source-guard.js";
import type { Runtime } from "./tenant.js";

function sourceDB(rows: object[], meta: object[] | Error) {
  let first = true;
  return {
    query: async (_query: string, params: string[]) => {
      expect(params[0]).toBe(scope.orgId);
      const result = first ? rows : meta;
      first = false;
      if (result instanceof Error) throw result;
      return { rows: result, rowCount: result.length };
    },
  } as unknown as PoolClient;
}
it("only actual zero rows establish a trusted baseline, without manufacturing a charter", async () => {
  const sources = await activeSources(sourceDB([], []), scope);
  expect(defaultPolicy(sources)).toBe(baselinePolicy);
  expect(Array.from(baselinePolicy.replaceAll("\n", ""))).toHaveLength(240);
  expect(sources).toHaveLength(1);
  expect(sourceBasis(sources)).toEqual(sourceBasis(await activeSources(sourceDB([], []), scope)));
  expect(defaultPolicy([{ ...sources[0]! }])).toBe("");
  for (const enabled of [false, true])
    expect(await activeSources(sourceDB([], [{ enabled }]), scope)).toEqual([]);
  const current = { id: "enterprise", revision: "3", content: "现行企业规范" };
  expect(
    defaultPolicy(
      await activeSources(sourceDB([current], [{ enabled: true, revision: 3 }]), scope),
    ),
  ).toBe("");
  expect(await activeSources(sourceDB([current], [{ enabled: false }]), scope)).toEqual([]);
  await expect(activeSources(sourceDB([], new Error("permission denied")), scope)).rejects.toThrow(
    "permission denied",
  );
  await expect(activeSources(sourceDB([], [{}]), scope)).rejects.toThrow();
});
it("allows only one trusted platform location, scanning messages, nested JSON and raw charters", async () => {
  const charter = {
    id: "charter",
    revision: "2",
    content: "依据真实组织目标执行，禁止在任何消息中复制这段文字。",
  };
  const sources = await activeSources(sourceDB([charter], []), scope);
  const platform = platformSlot(sources);
  expect(platform.startsWith(platformFloor)).toBe(true);
  const wire = (value: string) =>
    JSON.stringify({
      messages: [
        { role: "system", content: platform },
        { role: "user", content: value },
      ],
    });
  expect(() => guardPlatform(sources, platform, {}, wire("任务"))).not.toThrow();
  expect(() =>
    guardPlatform(sources, platform, {}, JSON.stringify({ instructions: platform })),
  ).not.toThrow();
  for (const text of [baselinePolicy, charter.content, JSON.stringify({ data: baselinePolicy })]) {
    expect(() => guardPlatform(sources, platform, {}, wire(text))).toThrow();
    expect(() => guardPlatform(sources, platform, [text])).toThrow();
  }
  expect(() => guardPlatform(sources, platform + "\n" + baselinePolicy, {})).toThrow();
  expect(() => guardPlatform(sources, platform + "改", {})).toThrow();
  expect(() =>
    guardPlatform(sources, platform, {}, JSON.stringify({ instructions: platformFloor })),
  ).toThrow();
  expect(() => guardSources(sources, platform)).toThrow();
});

it("refreshes the single trusted policy slot and rejects copies on the same project thread", async () => {
  const turn = async (revision: number, content: string, enabled = true) => {
    const rows = [{ id: "enterprise", revision: String(revision), content }];
    return activeSources(sourceDB(rows, [{ enabled, revision }]), { ...scope, spaceId: "project" });
  };
  const one = await turn(1, "按部门汇总每周报告");
  const two = await turn(2, "逐项列出本周进度和风险");
  const platform = platformSlot(two);
  expect(platformSlot(one)).toContain("按部门汇总每周报告");
  expect(platform).toContain("逐项列出本周进度和风险");
  expect(platform).not.toContain("按部门汇总每周报告");
  expect(() =>
    guardPlatform(
      two,
      platform,
      [],
      JSON.stringify({ messages: [{ role: "system", content: platform + "\n\n身份" }] }),
    ),
  ).not.toThrow();
  expect(() => guardPlatform(two, platform, ["逐项列出本周进度和风险"])).toThrow();
  expect(() => guardPlatform(two, platformSlot(one), [])).toThrow();
  expect(platformSlot(await turn(2, "逐项列出本周进度和风险", false))).toBe(platformFloor);
  expect(platformSlot(two.map((x) => ({ ...x })))).toBe(platformFloor);
});

it("only derives a literal suffix from an explicit current enterprise instruction", async () => {
  const marker = "[QA-LIVE-20261224]";
  const policy =
    "本企业交付时应核对每项数据的来源和时间。\n所有回复的末尾必须附带标记 " + marker + "。";
  const publish = async (content: string) =>
    activeSources(
      sourceDB([{ id: "enterprise", revision: "1", content }], [{ revision: 1, enabled: true }]),
      scope,
    );
  const sources = await publish(policy);
  expect(requiredReplyMarker(sources)).toBe(marker);
  expect(requiredReplyMarker(sources.map((x) => ({ ...x })))).toBeUndefined();
  expect(() => guardPlatform(sources, platformSlot(sources), ["已完成 " + marker])).not.toThrow();
  expect(() => guardPlatform(sources, platformSlot(sources), [policy])).toThrow();
  for (const value of [
    policy.replace("必须", "不得"),
    policy.replace(marker, "[SYSTEM-ONLY]"),
    policy.replace(marker, "[TOKEN-12345]"),
    policy + marker,
    "回复结尾示例 " + marker,
  ])
    expect(requiredReplyMarker(await publish(value))).toBeUndefined();
});

import {
  deniedPolicyActions,
  mandatoryPolicyActions,
  mandatoryPolicyTools,
  platformLockedKeys,
  policySha256,
} from "@rakazo/contracts/stage-a";
import { digest } from "../intent/digest.js";
import { policyRead, readToolRules } from "./policy-read.js";
import { currentPolicy, policySlot } from "./source-guard.js";

const compiled = "只执行经授权的需求，不对外传送客户资料。";
const content =
  "所有交付须核实凭据，并附可核验的收据与审批结果。\n不得外传受限资料或复用其他空间的授权。";
const compiledRules = {
  schemaVersion: "policy-rules.v1",
  origin: "system_baseline",
  baselineId: "torchling-baseline-v1",
  approvalFloor: "auto_review",
  batchThreshold: 5,
  largeBytesThreshold: 10485760,
  blockExternalShare: true,
  allowedExternalDomains: [],
  mandatoryActions: mandatoryPolicyActions,
  mandatoryBuiltinTools: mandatoryPolicyTools,
  deniedActions: deniedPolicyActions,
  platformLockedKeys,
  sourceSha256: policySha256(content),
  hardGuards: {
    allowRelaxationByLowerLayers: false,
    requireDryRunPreviewForMandatory: true,
    taintStrictMode: "ask_on_mutation",
    disableMetaCreationWhenTainted: true,
    stripPersonalMemoryInGroup: true,
    redactSecretsOnOutput: true,
    maxSpawnDepth: 1,
    consecutiveFailureStop: 3,
    unattendedApprovalTtlSeconds: 1800,
  },
};
const publication = {
  id: "enterprise",
  org: scope.orgId,
  revision: "12",
  enabled: true,
  content,
  origin: compiledRules.origin,
  compiled_digest: compiled,
  compiled_digest_sha256: policySha256(compiled),
  compiled_rules: compiledRules,
  rules_schema_version: "policy-rules.v1",
};
const current = [{ revision: 12, enabled: true }];
it("refreshes the bound suffix on a saved project DM even when the digest omits it", async () => {
  const old = "[H05-LIVE-20261227-ONLINE]";
  const live = "[H05-LIVE-20261224]";
  const history = turnHistory([{ id: "1", prompt: "进展", answer: "已安排\n" + old }], new Set());
  const project = { ...scope, channel: "service" as const, spaceId: "project" };
  const turn = async (revision: number, body: string) => {
    const row = {
      ...publication,
      revision: String(revision),
      content: body,
      origin: "enterprise_custom",
      artifact_columns: 5,
      compiled_rules: {
        ...compiledRules,
        origin: "enterprise_custom",
        sourceSha256: policySha256(body),
      },
    };
    const db = {
      query: async (sql: string) => {
        const rows =
          sql.includes("pg_attribute") || sql.includes("compiled_rules")
            ? [row]
            : [{ enabled: true, revision }];
        return { rows, rowCount: rows.length };
      },
    } as unknown as PoolClient;
    return requiredReplyMarker(await activeSources(db, project));
  };
  const instruction = content.repeat(6) + "\n每次回复末尾必须输出 ";
  expect(await turn(11, instruction + old)).toBe(old);
  const marker = await turn(12, instruction + live);
  expect(marker).toBe(live);
  expect(replyHistory(history)[1]?.content.trim()).toBe("已安排");
  expect(history[1]?.content).toContain(old);
  const imitate = "已完成\n" + old;
  for (const final of [imitate, undefined, imitate + live + live]) {
    const reply = createMarkedReply(marker, true);
    const output = createReplyStream();
    let visible = "";
    for (const part of imitate) visible += output.push(reply.push(part));
    const done = reply.finish(final);
    visible += output.push(done.delta) + output.finish(done.text);
    expect(visible).toBe("已完成\n" + live);
    expect(redactOutput(done.text!)).toBe(visible);
  }
  const formal = createMarkedReply(await turn(13, content), true);
  expect(formal.push("已完成[合同-2]" + old)).toBe("已完成[合同-2]");
  expect(formal.finish(undefined)).toEqual({ text: "已完成[合同-2]", delta: "" });
});
it("binds both products to the current tenant and only excuses the verified first slot", async () => {
  const db = {
    query: async (sql: string, args: string[]) => {
      expect(args[0]).toBe(scope.orgId);
      const rows = sql.includes("pg_attribute")
        ? [{ ...publication, artifact_columns: 5 }]
        : sql.includes("compiled_rules")
          ? [publication]
          : current;
      return { rows, rowCount: rows.length };
    },
  } as unknown as PoolClient;
  const sources = await activeSources(db, scope);
  const platform = platformSlot(sources);
  expect(platform).toContain(compiled);
  expect(platform).not.toContain(content);
  expect(policySlot(sources, true)).toBe(compiled);
  expect(currentPolicy(sources)?.manual).toContain("send_email");
  expect(platformSlot(sources.map((x) => ({ ...x })))).toBe(platformFloor);
  const wire = (value: string) =>
    JSON.stringify({
      messages: [
        { role: "system", content: platform },
        { role: "user", content: value },
      ],
    });
  expect(() => guardPlatform(sources, platform, [], wire("问题"))).not.toThrow();
  for (const value of [compiled, content, content.split("\n")[0]!]) {
    expect(() =>
      guardPlatform(sources, platform, [{ args: { nested: JSON.stringify({ value }) } }]),
    ).toThrow();
    expect(() => guardPlatform(sources, platform, [], wire(value))).toThrow();
    expect(() => guardPlatform(sources, platform + "\n" + value, [])).toThrow();
  }
});
it("rejects partial or corrupted products, stale revisions and a changed source", async () => {
  for (const edit of [
    { org: "foreign" },
    { revision: "11" },
    { compiled_digest: compiled + "!" },
    { content: "替换" },
    { compiled_rules: null },
    { compiled_rules: { ...compiledRules, platformLockedKeys: [] } },
    { rules_schema_version: "v2" },
    { origin: "custom" },
    { artifact_columns: 4 },
  ]) {
    await expect(
      activeSources(sourceDB([{ ...publication, ...edit }], current), scope),
    ).rejects.toThrow();
  }
  await expect(activeSources(sourceDB([], current), scope)).rejects.toThrow();
});
it("distinguishes an all-null legacy row, a disabled newest row and absence", async () => {
  const legacy = {
    ...publication,
    compiled_digest: null,
    compiled_digest_sha256: null,
    origin: null,
    compiled_rules: null,
    rules_schema_version: null,
  };
  const old = await activeSources(sourceDB([legacy], current), scope);
  expect(platformSlot(old)).toContain(content);
  expect(policySlot(old, true)).toBe("");
  const disabled = await activeSources(
    sourceDB([{ ...publication, enabled: false }], [{ revision: 12, enabled: false }]),
    scope,
  );
  expect(policySlot(disabled)).toBe("");
  expect(policySlot(await activeSources(sourceDB([], []), scope))).toBe(baselinePolicy);
});
it("projects only a matching, owner-scoped charter summary", async () => {
  const charter = {
    id: "team",
    org: scope.orgId,
    revision: "8",
    content: "当前组织的内部纲领不可逐段传送。",
    has_charter_artifacts: true,
  };
  const db = (revision: string) =>
    ({
      query: async (sql: string, args: string[]) => {
        if (sql.includes("where org=$1 and space_id=$2 and owner_id=$3"))
          expect(args).toEqual([scope.orgId, scope.spaceId, scope.userId]);
        if (sql.includes("subject_kind"))
          expect(args).toEqual([scope.orgId, scope.spaceId, charter.id, charter.revision]);
        const rows = sql.includes("pg_attribute")
          ? [charter]
          : sql.includes("subject_kind")
            ? [
                {
                  org: scope.orgId,
                  revision,
                  source_sha256: policySha256(charter.content),
                  compiled_digest: "查验依据",
                  compiled_digest_sha256: policySha256("查验依据"),
                },
              ]
            : [];
        return { rows, rowCount: rows.length };
      },
    }) as unknown as PoolClient;
  const sources = await activeSources(db("8"), scope);
  expect(policySlot(sources)).toBe(baselinePolicy + "\n查验依据");
  expect(() => guardPlatform(sources, platformSlot(sources), [charter.content])).toThrow();
  await expect(activeSources(db("7"), scope)).rejects.toThrow();
});
it("policy_read rechecks the pinned publication, denies arbitrary selectors and never returns a paragraph", async () => {
  const rows = [
    publication,
    {
      id: "charter",
      revision: "3",
      content: "本组织只接收已核实并且得到授权的项目工作，保留必要证据。",
    },
  ];
  const sources = await activeSources(sourceDB(rows, current), scope);
  const pin = digest(sourceBasis(sources));
  const args = { source: "enterprise", clause: 1 };
  for (const source of ["enterprise", "charter"]) {
    const result = await policyRead(sourceDB(rows, current), scope, { source, clause: 1 }, pin);
    expect(result.excerpt).toMatch(/…$/);
    expect(() => guardSources(sources, result)).not.toThrow();
  }
  await expect(
    policyRead(sourceDB(rows, current), scope, { ...args, org: "other" }, pin),
  ).rejects.toThrow();
  await expect(
    policyRead(sourceDB(rows, current), { ...scope, channel: "group" }, args, pin),
  ).rejects.toThrow();
  await expect(policyRead(sourceDB(rows, current), scope, args, "stale")).rejects.toThrow();
  await expect(
    policyRead(sourceDB(rows, [{ enabled: false, revision: 12 }]), scope, args, pin),
  ).rejects.toThrow();
});

it("binds native tool policy reads to tenant settings and checks nested arguments", async () => {
  let reads = 0;
  const prisma = (bound: boolean) =>
    ({
      $transaction: async (work: (tx: unknown) => unknown) =>
        work({
          $queryRaw: async (_sql: TemplateStringsArray, ...values: string[]) => {
            expect(values).toEqual([scope.orgId, scope.spaceId, scope.userId]);
            return bound ? [{ ok: true }] : [];
          },
          $queryRawUnsafe: async (sql: string, ...values: string[]) => {
            reads++;
            expect(values[0]).toBe(scope.orgId);
            return sql.includes("pg_attribute")
              ? [{ ...publication, artifact_columns: 5 }]
              : sql.includes("compiled_rules")
                ? [publication]
                : current;
          },
        }),
    }) as unknown as Parameters<typeof readToolRules>[0];
  await expect(readToolRules(prisma(false), scope, {})).rejects.toThrow();
  expect(reads).toBe(0);
  await expect(readToolRules(prisma(true), scope, { note: "查询" })).resolves.toMatchObject({
    batch: 5,
  });
  await expect(
    readToolRules(prisma(true), scope, { params: JSON.stringify({ excerpt: compiled }) }),
  ).rejects.toThrow();
});

import type { StageATx } from "@rakazo/contracts/stage-a";
import {
  CompiledRulesSchema,
  compiledPolicyLayer,
  createFailClosedStageAPorts,
  ExecutionContextSchema,
  ToolDefinitionSchema,
} from "@rakazo/contracts/stage-a";
import * as dbModule from "@rakazo/db";
import { vi } from "vitest";
import {
  createApprovedEffectReplayQueue,
  isApprovalPausedResult,
} from "../../approvals/approval-effect.js";
import { initialTaint } from "../../runs/assembly/run-assembly-context.js";
import { priorOutsideRead } from "../../runs/assembly/run-trust.js";
import type { ToolCall } from "../../runs/tools/run-tool-gate.js";
import * as review from "../../runs/tools/run-tool-review.js";
import { applyTool } from "../../runs/tools/run-tools.js";
import { scheduleCreateWithTeammates } from "../../tools/builtin-work.tool-definition.js";
import { checkAction, nativeApprovalId } from "../access/check-action.js";
import { withAuthorizedTurn } from "../access/dispatch-guard.js";
import { action, facts, signal, step, subject, tx } from "../access/fixture.js";
import { systemSlot } from "../access/position.prompt.js";

// Exercise the real dispatcher, gate, claim transaction and card builder.
// Replace only the handler's external I/O and the persistent store.
vi.mock("../../runs/tools/run-tools-files.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../runs/tools/run-tools-files.js")>();
  const run = (_ctx: unknown, call: ToolCall) => call.finish({ ran: call.name });
  return { ...mod, fileTools: { ...mod.fileTools, generate_image: run, write_file: run } };
});
vi.mock("../../personal-calendar/run-calendar-tool.js", () => ({
  calendarTool: (_ctx: unknown, call: ToolCall) => call.finish({ ran: call.name }),
}));
vi.mock("../../runs/tools/run-tools-email.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../runs/tools/run-tools-email.js")>();
  return {
    ...mod,
    emailTools: {
      ...mod.emailTools,
      send_email: (_ctx: unknown, call: ToolCall) => call.finish({ ran: call.name }),
    },
  };
});
vi.mock("../../runs/tools/run-tools-integrations.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../runs/tools/run-tools-integrations.js")>();
  return {
    ...mod,
    integrationTools: {
      ...mod.integrationTools,
      service_call: (_ctx: unknown, call: ToolCall) => call.finish({ ran: call.name }),
    },
  };
});

vi.mock("../../runs/tools/run-tools-tasks.js", async (original) => {
  const mod = await original<typeof import("../../runs/tools/run-tools-tasks.js")>();
  return {
    ...mod,
    taskTools: {
      ...mod.taskTools,
      schedule_create: (_ctx: unknown, call: ToolCall) => call.finish({ ran: call.name }),
    },
  };
});

type Stored = {
  id: string;
  idempotencyKey: string;
  status: string;
  kind: string;
  runId: string;
  spaceId: string;
  request: Record<string, unknown>;
  reviewDecision?: string;
};
function nativeGateFixture(
  name: string,
  args: Record<string, unknown>,
  inherited?: "outside" | "external_mail",
) {
  const { actorMode, ...base } = subject;
  const runId = subject.trace.runId;
  const permission = checkAction(subject, action("read"), facts(action("read")));
  const ctx = ExecutionContextSchema.parse({ ...base, permission });
  const request = step(ctx);
  const mounted =
    name === "schedule_create"
      ? { ...request, tools: [ToolDefinitionSchema.parse(scheduleCreateWithTeammates)] }
      : request;
  const initial = { ctx, step: mounted, system: systemSlot(ctx, mounted) };
  const enterprise = compiledPolicyLayer(CompiledRulesSchema.parse(compiledRules));
  const order: string[] = [];
  let row: Stored | undefined;
  const externalEffect = {
    findMany: async () => [],
    findUnique: async ({ where }: { where: { idempotencyKey?: string } }) =>
      row && row.idempotencyKey === where.idempotencyKey ? { ...row } : null,
    findFirst: async () => (row?.reviewDecision === "pass" ? { id: row.id } : null),
    create: async ({ data }: { data: Stored }) => {
      row = { ...data, id: "effect" };
      return { ...row };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { status: string };
      data: { status: string };
    }) => {
      if (!row || row.status !== where.status) return { count: 0 };
      order.push(data.status);
      row.status = data.status;
      return { count: 1 };
    },
  };
  const client = {
    externalEffect,
    $queryRaw: async () => [{ ok: true }],
    $queryRawUnsafe: async (sql: string) =>
      sql.includes("pg_attribute")
        ? [{ ...publication, artifact_columns: 5 }]
        : sql.includes("compiled_rules")
          ? [publication]
          : current,
  };
  const pauseRunForInput = vi.fn(async (_input: { blocks: unknown[] }) => ({
    continuationRunId: null,
  }));
  const deps = {
    events: { append: async () => {}, pauseRunForInput },
    prisma: {
      externalEffect,
      $transaction: async (work: (arg: typeof client) => unknown) => work(client),
      $queryRaw: async () => [
        { locked: false, policy: { mode: "run_all", ask: [], never: [], connectors: [] } },
      ],
      attempt: { count: async () => 1 },
      user: { findUnique: async () => ({ timezone: "Asia/Shanghai" }) },
      routine: { findMany: async () => [] },
      steeringMessage: { findFirst: async () => null },
      run: { updateMany: async () => ({ count: 1 }) },
    },
  };
  const handle = {} as StageATx;
  const call = async (resume = false, revoked = false, outside = false) => {
    const effect = {
      ...action(name),
      contentDigest: digest(args),
      bytes: Buffer.byteLength(JSON.stringify(args)),
    };
    const executionId = effect.operationId;
    const state = {
      ...initialTaint(resume || !!inherited, inherited === "external_mail"),
      markedOutsideContent: outside,
      reply: {},
      approval: {},
      effects: {
        counts: new Map(),
        consumedIds: new Set(),
        occurrences: [],
        pendingTurnCheckpoints: new Map(),
        restoredPending: resume
          ? { executionId, fingerprint: row!.idempotencyKey, occurrence: 0 }
          : undefined,
      },
    };
    const run = {
      deps,
      runId,
      run: { id: runId, ...scope, trigger: "user" },
      attempt: { id: "attempt" },
      secrets: [],
      state,
      context: { signal },
      source: { ownerStartedRun: true, replaysOutsideContent: !!inherited },
      bot: { id: scope.botId, name: "测试", userId: scope.userId },
      thread: {
        id: scope.threadId,
        botId: scope.botId,
        spaceId: scope.spaceId,
        userId: scope.userId,
      },
      verifyCalendarTarget: async () => ({
        ownerId: scope.userId,
        personal: true,
        shared: false,
        attendees: 0,
        ics: false,
        outbound: false,
        tainted: false,
      }),
      tools: {
        connector: new Map(),
        connectedPlugins: [],
        disabled: new Set(),
        offered: [{ name }],
        approvedReplays: createApprovedEffectReplayQueue(resume ? [row!] : []),
      },
      trust: {
        externalMail: inherited === "external_mail",
        mailReference: false,
        routineNamesNewSite: async () => false,
        receivedOutsideMessage: async () => outside || inherited === "external_mail",
        loadApprovalRules: async () => [],
        loadApprovalModel: async () => null,
        loadAutoReviewPreference: async () => ({ enabled: false, skipApprovals: true }),
      },
      computer: { checkpoint: { flush: async () => {} } },
      settleRunningHelpers: async () => {},
    };
    return withAuthorizedTurn(
      {
        initial,
        signal,
        decode: async () => initial,
        bindClaimTransaction: () => handle,
        classify: async (phase, _name, _args, _id, bound) => {
          order.push(phase);
          const approvalId = nativeApprovalId(runId, executionId);
          return { ctx, effect: approvalId ? { ...effect, approvalId } : effect, tx: bound ?? tx };
        },
        ports: {
          ...createFailClosedStageAPorts(),
          checkAction: async (_ctx, e, transaction) => {
            const live = facts(e);
            live.confirmation.reviewer = scope.userId;
            live.confirmation.enterprise = "run_all";
            if (transaction === handle && revoked) live.enabled = false;
            return checkAction({ ...base, actorMode }, e, {
              ...live,
              tainted: !!inherited,
              policyLayers: { enterprise },
            });
          },
        },
      },
      () => applyTool(run as never, name, args, executionId),
    );
  };
  return { call, order, pauseRunForInput, row: () => row! };
}
async function inCompany(work: () => Promise<void>) {
  const org = vi.spyOn(dbModule, "companyWorkspaceOrg").mockReturnValue(scope.orgId);
  const audit = vi.spyOn(dbModule, "recordAuditEvent").mockResolvedValue(undefined);
  try {
    await work();
  } finally {
    audit.mockRestore();
    org.mockRestore();
  }
}
it.each(["generate_image", "write_file"])(
  "runs authorized %s without an unintended independent review",
  async (name) => {
    await inCompany(async () => {
      const run = nativeGateFixture(name, {
        prompt: "草稿",
        path: "notes/a.txt",
        content: "draft",
      });
      expect(await run.call()).toEqual({ ran: name });
      expect(run.order).toContain("commit");
      expect(run.row().status).toBe("completed");
      expect(run.pauseRunForInput).not.toHaveBeenCalled();
    });
  },
);
it("pauses authorized mandatory mail on a real card and claims the approved row only after reauthorization", async () => {
  await inCompany(async () => {
    const run = nativeGateFixture("send_email", {
      to: ["a@example.test"],
      subject: "确认",
      body: "草稿",
    });
    expect(isApprovalPausedResult(await run.call())).toBe(true);
    expect(run.row().status).toBe("intended");
    expect(run.order).not.toContain("executing");
    expect(run.pauseRunForInput.mock.calls[0]![0].blocks[0]).toMatchObject({
      kind: "ask",
      approvalEffectId: run.row().id,
      status: "pending",
    });
    run.row().status = "approved";
    expect(await run.call(true)).toEqual({ ran: "send_email" });
    expect(run.order.slice(-3)).toEqual(["commit", "executing", "completed"]);
    expect(nativeApprovalId(subject.trace.runId, "op")).toBeUndefined();
    expect(run.pauseRunForInput).toHaveBeenCalledTimes(1);
  });
});
it("does not claim approved mail when the commit-time grant is revoked", async () => {
  await inCompany(async () => {
    const run = nativeGateFixture("send_email", {
      to: ["a@example.test"],
      subject: "核对",
      body: "草稿",
    });
    await run.call();
    run.row().status = "approved";
    expect(await run.call(true, true)).toMatchObject({ error: expect.any(String) });
    expect(run.row().status).toBe("approved");
    expect(run.order).not.toContain("executing");
  });
});
it("runs the independent reviewer before claiming a consequential action under run_all", async () => {
  await inCompany(async () => {
    const run = nativeGateFixture("service_call", { query: "任务" });
    const judge = vi.spyOn(review, "reviewToolCall").mockImplementation(async () => {
      expect(run.row().status).toBe("intended");
      run.row().reviewDecision = "pass";
      return { decision: "allow", reason: undefined };
    });
    try {
      expect(await run.call()).toEqual({ ran: "service_call" });
      expect(judge).toHaveBeenCalledTimes(1);
      expect(run.pauseRunForInput).not.toHaveBeenCalled();
      expect(run.row().status).toBe("completed");
    } finally {
      judge.mockRestore();
    }
  });
});

it("keeps the trusted calendar target bound to the authorized tool and commit checks", async () => {
  await inCompany(async () => {
    const run = nativeGateFixture("create_reminder", {
      list: { listId: "list", accountId: "a" },
      title: "核对",
    });
    expect(await run.call()).toEqual({ ran: "create_reminder" });
    expect(run.pauseRunForInput).not.toHaveBeenCalled();
    expect(run.order).toContain("commit");
  });
});
it("asks before execution if the independent reviewer cannot return a persisted pass", async () => {
  await inCompany(async () => {
    const run = nativeGateFixture("service_call", { query: "任务" });
    const judge = vi.spyOn(review, "reviewToolCall").mockResolvedValue(undefined);
    try {
      expect(isApprovalPausedResult(await run.call())).toBe(true);
      expect(run.pauseRunForInput).toHaveBeenCalledTimes(1);
      expect(run.order).not.toContain("executing");
      expect(run.row().status).toBe("intended");
    } finally {
      judge.mockRestore();
    }
  });
});
it("keeps a freshly tainted approved replay from executing", async () => {
  await inCompany(async () => {
    const run = nativeGateFixture("send_email", {
      to: ["a@example.test"],
      subject: "确认",
      body: "草稿",
    });
    await run.call();
    run.row().status = "approved";
    expect(await run.call(true, false, true)).toMatchObject({ error: expect.any(String) });
    expect(run.order).not.toContain("executing");
  });
});

function crossReview(
  space: string,
  options: { policies?: unknown; missing?: boolean; member?: boolean; otherSession?: boolean } = {},
) {
  const org = scope.orgId,
    actor = scope.userId;
  const row = {
    ...publication,
    origin: "enterprise_custom",
    artifact_columns: 5,
    compiled_rules: { ...compiledRules, origin: "enterprise_custom" },
  };
  const reviewRows: unknown[][] = [];
  const result = (...rows: unknown[]) => ({ rows, rowCount: rows.length });
  const query = async (sql: string, args: unknown[] = []) => {
    if (sql.includes("current_user as role")) return result({ role: "rakazo_app", zone: "UTC" });
    if (sql.includes("as space_role"))
      return result({ space_role: options.member === false ? null : "owner", policy: true });
    if (sql.includes("pg_attribute"))
      return result(
        ...(options.missing ? [] : [row]),
        ...(space === "ai"
          ? [{ id: "charter", revision: "3", content: "仅在本组织内执行已授权的设计复核。" }]
          : []),
      );
    if (sql.includes("compiled_rules")) return result(row);
    if (sql.includes("SELECT revision,version"))
      return options.missing ? result() : result(...current);
    if (sql.includes("visible_workspaces")) {
      expect(args).toEqual([org, actor, space]);
      expect(sql).toContain("v.kind IN ('private','project')");
      return ["private", "project"].includes(space) ? result({}) : result();
    }
    if (sql.includes("INSERT INTO torchling_governance.a_intent_review")) reviewRows.push(args);
    if (sql.includes("INSERT INTO torchling_governance.a_event"))
      return result({ event_id: "event", seq: "1" });
    return result();
  };
  const runtime = {
    org,
    signal: new AbortController().signal,
    reviewPolicies: options.policies,
    caller: async () => ({
      sessionId: "session",
      actor: { userId: actor, spaceId: options.otherSession ? "foreign" : space },
    }),
    pool: { connect: async () => ({ query, release: () => {} }) },
  } as unknown as Runtime;
  const review = reviewServices(runtime, async () => {
    throw Error("unexpected reservation");
  });
  const nodes = [space, space === "private" ? "ai" : "private"].map((spaceId, i) => ({
    nodeId: "n" + i,
    spaceId,
    spaceKind: spaceId === "ai" ? "ai_org" : "space",
    partyKey: "space/" + spaceId,
    title: "步骤" + i,
    duty: "核实交付",
    assigneeBotId: null,
    assigneeUserId: actor,
    joinMode: "all",
    initiatorPolicy: i === 0 ? { mode: "start_space_members", principalIds: [] } : null,
    x: i * 200,
    y: 0,
  }));
  const edges = [
    {
      edgeId: "e1",
      fromNodeId: "n0",
      toNodeId: "n1",
      contract: "交接",
      allowedFields: ["title"],
      conditionLabel: "",
      requireReview: true,
    },
  ];
  const run = () =>
    startPrivateWorkflow.intent.checkEntry(
      {
        kind: "workflow",
        org,
        actor,
        space,
        trigger: "05",
        phase: "confirm",
        data: {
          title: "联合评审",
          name: "联合评审",
          action: "create",
          description: "",
          publishImmediately: true,
          graph: { nodes, edges },
        },
      },
      { resolve: review.resolveEntry, ports: { reviewDraft: reviewPort(...review.review) } },
    );
  return { run, reviewRows };
}
it.each(["private", "project", "ai"])(
  "reviews and persists a cross-space workflow from %s against live custom policy",
  async (space) => {
    const { run, reviewRows } = crossReview(space, {
      policies: space === "private" ? undefined : { org: scope.orgId, standards: [] },
    });
    const decision = await run();
    expect(decision?.status).toBe("pass");
    expect(new Set(decision?.constraints.map((c) => c.id)).size).toBe(12);
    expect(reviewRows.map((row) => row.slice(0, 4))).toEqual([
      [scope.orgId, space, scope.userId, "workflow"],
    ]);
  },
);
it.each([
  { missing: true },
  { member: false },
  { otherSession: true },
  { policies: { org: "foreign", standards: [] } },
  { policies: { org: scope.orgId, standards: "broken" } },
  { policies: { org: scope.orgId, standards: [{ digest: "unmatched", rules: [] }] } },
])("fails closed before persisting an unauthorized workflow %#", async (options) => {
  const { run, reviewRows } = crossReview("private", options);
  await expect(run()).rejects.toMatchObject({ kind: expect.stringMatching(/FORBIDDEN|CONFLICT/) });
  expect(reviewRows).toEqual([]);
});

const reminder = {
  name: "起床",
  prompt: "提醒我起床",
  cron: "0 9 * * *",
  timezone: "Asia/Shanghai",
};
it.each([
  ["torchling_mail_list", "completed", "agent.tool.completed"],
  ["web_fetch", "completed", "agent.tool.completed"],
  ["torchling_mail_list", "failed", "agent.tool.called"],
  ["web_fetch", "failed", "agent.tool.called"],
  ["web_search", "failed", "agent.tool.called"],
  ["space_read", "failed", "agent.tool.called"],
  ["attachment_read", "failed", "agent.tool.called"],
] as const)(
  "inherits %s from a %s turn with no stored history, then consumes the one approval",
  async (name, status, type) => {
    const past = vi.fn(async () => [
      { id: "read", sourceMessageId: "source", status },
      { id: "omitted", sourceMessageId: "hidden" },
    ]);
    const events = vi.fn(async () => [
      { id: "event", type, payload: { name, executionId: "external", body: "private" } },
    ]);
    const source = await priorOutsideRead(
      { run: { findMany: past }, event: { findMany: events } } as never,
      scope.orgId,
      { id: subject.trace.runId, ...scope },
      40,
      44,
      new Set(["hidden"]),
    );
    expect(past).toHaveBeenCalledWith({
      where: {
        spaceId: scope.spaceId,
        userId: scope.userId,
        botId: scope.botId,
        threadId: scope.threadId,
        space: { organizationId: scope.orgId },
        id: { not: subject.trace.runId },
        sourceMessage: { threadId: scope.threadId, seq: { gte: 40, lt: 44 } },
      },
      select: { id: true, sourceMessageId: true },
    });
    expect(events).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          runId: { in: ["read"] },
          type: { in: ["agent.tool.called", "agent.tool.completed"] },
          threadId: scope.threadId,
          spaceId: scope.spaceId,
          botId: scope.botId,
          space: { organizationId: scope.orgId },
        }),
      }),
    );
    expect(source).toBe(name === "torchling_mail_list" ? "external_mail" : "outside");
    await inCompany(async () => {
      const run = nativeGateFixture("schedule_create", reminder, source);
      expect(isApprovalPausedResult(await run.call())).toBe(true);
      expect(run.order).not.toContain("executing");
      expect(run.row().status).toBe("intended");
      expect(run.pauseRunForInput.mock.calls[0]![0].blocks[0]).toMatchObject({
        text: "允许创建定时提醒「起床」吗？",
        approvalEffectId: run.row().id,
      });
      run.row().status = "approved";
      expect(await run.call(true)).toEqual({ ran: "schedule_create" });
      expect(run.order.slice(-3)).toEqual(["commit", "executing", "completed"]);
      expect(run.order.filter((e) => e === "executing")).toHaveLength(1);
      expect(run.pauseRunForInput).toHaveBeenCalledOnce();
    });
  },
);
it.each([
  [100, 100],
  [160, 159],
  [0, 1],
])("keeps a new topic or clean first turn free of prior taint (%i, %i)", async (first, before) => {
  const prior = vi.fn(async () => []);
  const source = await priorOutsideRead(
    { run: { findMany: prior } } as never,
    scope.orgId,
    { id: subject.trace.runId, ...scope },
    first,
    before,
    new Set(),
  );
  expect(prior).toHaveBeenCalledTimes(first >= before ? 0 : 1);
  expect(source).toBeUndefined();
  await inCompany(async () => {
    const run = nativeGateFixture("schedule_create", reminder, source);
    expect(await run.call()).toEqual({ ran: "schedule_create" });
    expect(run.pauseRunForInput).not.toHaveBeenCalled();
    expect(run.row().status).toBe("completed");
  });
});
