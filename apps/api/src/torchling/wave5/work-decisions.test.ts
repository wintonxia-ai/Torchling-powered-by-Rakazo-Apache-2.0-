import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  AnswerWorkDecisionInputSchema,
  AnswerWorkDecisionResultSchema,
  WorkDecisionListSchema,
  WorkDecisionQuerySchema,
  WorkRequestDecisionInputSchema,
} from "@rakazo/contracts";
import { createDb, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { decisionContinuationPrompt } from "../../../../../packages/adapters/src/runs/assembly/continuation.prompt.js";
import { STRUCTURED_DECISION_DISCIPLINE } from "../../../../../packages/adapters/src/runs/assembly/run-instructions.prompt.js";
import {
  requestWorkDecision,
  workRequestDecision,
} from "../../../../../packages/adapters/src/runs/tools/run-tools-work-decision.js";
import { deliverWorkDecisionJob } from "../../../../../packages/adapters/src/runs/wakeups/work-decision-delivery.js";
import {
  guardSystem,
  hasPositionCopy,
  systemSlot,
} from "../../../../../packages/adapters/src/stage-a/access/position.prompt.js";
import { buildStepRequest } from "../../../../../packages/adapters/src/stage-a/schedule/step-request.js";
import { WORK_REQUEST_DECISION_TOOL } from "../../../../../packages/adapters/src/tools/builtin-work.tool-definition.js";
import { design, Session } from "../../../../../packages/db/src/stage-a/cross-workflow/store.js";
import { authorizeReadOnly } from "../../routes/torchling-work/access.js";
import { decisionDelivery } from "../mount.js";
import { answerWorkDecision } from "./work-decisions.js";
import { mountWorkDecisions } from "./work-decisions-routes.js";
import { detailProjection, overviewQuery, workOverview } from "./work-overview.js";

const options = [
  { label: "先验证", summary: "多花一天，降低风险" },
  { label: "直接执行", summary: "节约时间，可能返工" },
];
const input = { question: "选择哪条路径？", context: "明天截止。", options, recommendedIndex: 0 };
const base = "/api/v1/torchling/work-decisions";
const origin = "https://example.invalid";
const actor = {
  org: "nm",
  userId: "creator",
  botId: "bot-s1",
  spaceId: "s1",
  runId: "trial",
  messageId: "msg-s1",
  threadId: "t-s1",
};

it.each(
  [
    undefined,
    [],
    options.slice(0, 1),
    [...options, ...options, ...options],
    [...options, { label: " 先验证 ", summary: "重复" }],
    [options[0], { label: "空" }],
  ].map((supplied) => ({ supplied })),
)("rejects malformed options before touching storage %j", async ({ supplied }) => {
  const query = vi.fn();
  expect(
    await requestWorkDecision(query, actor, "call", { ...input, options: supplied }),
  ).toMatchObject({ status: 400, code: "INVALID_DECISION_SCHEMA" });
  expect(query).not.toHaveBeenCalled();
});
it("locks all lengths, option indices and workflow references", () => {
  for (const extra of [
    { question: "a".repeat(141) },
    { context: "b".repeat(1201) },
    { recommendedIndex: 2 },
    { recommendedIndex: 0.1 },
    { workflowNodeId: "node" },
    { extra: 1 },
    { options: [options[0], { label: "b".repeat(81), summary: "ok" }] },
    { options: [options[0], { label: "ok", summary: "a".repeat(241) }] },
  ])
    expect(WorkRequestDecisionInputSchema.safeParse({ ...input, ...extra }).success).toBe(false);
  expect(WorkRequestDecisionInputSchema.parse(input)).toEqual(input);
  expect(AnswerWorkDecisionInputSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
  expect(
    AnswerWorkDecisionInputSchema.safeParse({ expectedVersion: 1, selectedOptionIndex: 0 }).success,
  ).toBe(true);
  expect(
    WorkDecisionQuerySchema.safeParse({ threadId: "t", messageId: Array(41).fill("m") }).success,
  ).toBe(false);
});
it("requires a space header before accessing the session or database", async () => {
  const app = new Hono();
  const session = vi.fn();
  mountWorkDecisions(app, {
    org: "nm",
    pool: {} as never,
    session,
    send: vi.fn(),
    ring: undefined,
    origin,
  });
  const result = await app.request(base + "/" + randomUUID() + "/answer", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
  });
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({ code: "INVALID_SPACE_HEADER" });
  expect(session).not.toHaveBeenCalled();
});
it("uses a stable decision discipline and a single follow-up nonce family", () => {
  expect(STRUCTURED_DECISION_DISCIPLINE).toContain(
    "日常闲聊、信息查询、无分歧常规任务、或未绑定有效 work_order 时禁止调用",
  );
  expect(hasPositionCopy(STRUCTURED_DECISION_DISCIPLINE)).toBe(false);
  const step = buildStepRequest(
    [
      STRUCTURED_DECISION_DISCIPLINE,
      "助手",
      null,
      { goal: "任务", procedure: "", constraints: [], evidence: [] },
      [],
      [],
      [],
      [{ body: "test", source: "conversation", trust: "untrusted" }],
    ],
    [WORK_REQUEST_DECISION_TOOL] as never,
  );
  const system = systemSlot({ scope: { channel: "native" } } as never, step);
  expect(system).toContain(STRUCTURED_DECISION_DISCIPLINE);
  guardSystem(system, system);
  expect(decisionContinuationPrompt("user", "decision-resume:test", {})).toBeUndefined();
  expect(decisionContinuationPrompt("follow_up", "other", {})).toBeUndefined();
  expect(decisionContinuationPrompt("follow_up", "decision-resume:test", {})).toContain(
    "不得就同一已决问题重复发问",
  );
});
it("keeps terminal decision rows immutable and delivery rights append-only", () => {
  const sql = readFileSync(
    new URL(
      "../../../../../yansheng/governance/stage-a/50-runtime/17-work-decisions.sql",
      import.meta.url,
    ),
    "utf8",
  );
  expect(sql.split("\n").length).toBeLessThanOrEqual(450);
  expect(sql.match(/FORCE ROW LEVEL SECURITY/g)).toHaveLength(2);
  expect(sql.match(/FOR UPDATE TO rakazo_app/g)).toHaveLength(1);
  expect(sql).toContain(
    "GRANT SELECT, INSERT ON torchling_governance.a_w5_work_decision_deliveries",
  );
  expect(sql).toContain("wd.answered_by = a_w5_work_decision_deliveries.actor_user_id");
  expect(sql.trim()).toMatch(
    /REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;\s*COMMIT;$/,
  );
});

// Explicitly opt in with a disposable, schema-only PG15 fixture.
const database = process.env.NM_DECISION_TEST_DATABASE_URL;
if (database)
  it("exercises the native tool, decisions and actual follow-up queue under application RLS", async () => {
    const url = new URL(database);
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.username).toBe("rakazo_app");
    expect(url.pathname).toBe("/test_unlocked");
    expect(Number(url.port)).toBeGreaterThan(49000);
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "nm");
    const { pool, prisma } = createDb(database, { encryptContent: false, poolMax: 6 });
    try {
      const app = new Hono();
      const session = async (req: Request) => {
        const userId = req.headers.get("test-user")!;
        return {
          actor: { userId, spaceId: req.headers.get("x-rakazo-space-id") ?? "s1" },
          sessionId: "sid-" + userId,
        };
      };
      mountWorkDecisions(app, {
        pool,
        session,
        ring: undefined,
        org: "nm",
        origin,
        send: decisionDelivery(prisma),
      });
      const request = async (
        userId: string,
        path: string,
        body?: unknown,
        key?: string,
        spaceId = "s1",
      ) =>
        runAsTenant({ userId, spaceId }, async () => {
          const res = await app.request(base + path, {
            method: body ? "POST" : "GET",
            headers: {
              "test-user": userId,
              origin,
              "x-rakazo-space-id": spaceId,
              "Idempotency-Key": key ?? randomUUID(),
              "content-type": "application/json",
            },
            body: body ? JSON.stringify(body) : undefined,
          });
          const text = await res.text();
          if (res.status >= 500) throw Error("decision HTTP " + res.status + " " + text);
          return { status: res.status, body: JSON.parse(text) };
        });
      const create = (spaceId: string, key: string, raw: unknown) =>
        runAsTenant({ userId: "creator", spaceId }, async () =>
          workRequestDecision(
            {
              deps: { prisma },
              run: {
                spaceId,
                userId: "creator",
                sourceMessageId: "msg-" + spaceId,
                trigger: "user",
              },
              thread: { id: "t-" + spaceId },
              runId: "trial",
              bot: { id: "bot-" + spaceId },
            } as never,
            { args: raw, executionId: key, finish: async (x: unknown) => x } as never,
          ),
        ) as Promise<{ decisionId: string; status: string; workItemId: string }>;
      const list = async () =>
        WorkDecisionListSchema.parse(
          (await request("target", "?mine=true&spaceId=s1&spaceId=s2")).body,
        );
      const before = await list();
      for (const supplied of [undefined, [], [options[0]]])
        expect(await create("s1", randomUUID(), { ...input, options: supplied })).toMatchObject({
          status: 400,
          code: "INVALID_DECISION_SCHEMA",
        });
      expect(await list()).toEqual(before);
      const key = randomUUID();
      const draft = { ...input, targetUserId: "target" };
      const one = await create("s1", key, draft);
      expect(one).toMatchObject({ status: "open", taskNo: "T-001" });
      expect(await create("s1", key, draft)).toMatchObject({
        replayed: true,
        decisionId: one.decisionId,
      });
      expect(await create("s1", key, { ...draft, question: "changed" })).toMatchObject({
        status: 409,
        code: "IDEMPOTENCY_KEY_REUSED",
      });
      const two = await create("s2", randomUUID(), {
        ...draft,
        options: [
          ...options,
          { label: "第三项", summary: "好" },
          { label: "第四项", summary: "快" },
        ],
      });
      expect((await list()).counts.open).toBe(before.counts.open + 2);
      const projection = async () =>
        runAsTenant({ userId: "creator", spaceId: "s1" }, async () => {
          const tx = await pool.connect();
          try {
            await tx.query("BEGIN");
            await tx.query("SET LOCAL ROLE rakazo_app");
            const ctx = await authorizeReadOnly(tx, actor);
            const overview = await workOverview(ctx, overviewQuery.parse({ spaceId: ["s1"] }));
            const detail = await detailProjection(ctx, one.workItemId, {
              canDispatch: false,
              canReview: false,
              canSetReviewer: false,
              canSubmit: false,
            });
            return { overview, detail };
          } finally {
            await tx.query("ROLLBACK");
            tx.release();
          }
        });
      const projected = await projection();
      expect(projected.detail).toMatchObject({
        executionState: "needs_human",
        blockedReason: "等待人工决策：" + input.question,
        nextAction: "请前往任务中心「需要我」完成决策",
        pendingDecision: { decisionId: one.decisionId },
      });
      expect(projected.overview.counts.openDecisions).toBeGreaterThan(0);
      const path = "/" + one.decisionId + "/answer";
      const choice = { expectedVersion: 1, selectedOptionIndex: 0 };
      for (const who of ["reader", "spaceowner", "owner", "other"])
        expect((await request(who, path, choice)).status).toBe(403);
      expect((await request("target", path, choice, randomUUID(), "s2")).status).toBe(403);
      expect((await request("target", path, { ...choice, expectedVersion: 2 })).body).toMatchObject(
        { code: "VERSION_CONFLICT", currentVersion: 1 },
      );
      const idem = randomUUID();
      const results = await Promise.all(
        Array.from({ length: 6 }, () => request("target", path, choice, idem)),
      );
      expect(results.every((result) => result.status === 200)).toBe(true);
      const responses = results.map((r) => AnswerWorkDecisionResultSchema.parse(r.body));
      expect(responses.filter((x) => !x.replayed)).toHaveLength(1);
      expect(new Set(responses.map((x) => x.continuation.runId)).size).toBe(1);
      expect(responses[0]?.decision.taskNo).toBe("T-001");
      expect(responses[0]?.continuation.runId).toBeTruthy();
      expect(responses[0]?.continuation).toEqual(responses[1]?.continuation);
      expect(
        (await request("target", path, { ...choice, selectedOptionIndex: 1 }, idem)).body.code,
      ).toBe("IDEMPOTENCY_KEY_REUSED");
      expect((await request("target", path, choice)).body.code).toBe("DECISION_NOT_OPEN");
      expect((await projection()).detail.executionState).not.toBe("needs_human");
      const early = await create("s1", randomUUID(), draft);
      const last = await create("s1", randomUUID(), draft);
      const earlyPath = `/${early.decisionId}/answer`;
      const earlyKey = randomUUID();
      const initial = await request("target", earlyPath, choice, earlyKey);
      expect(initial.body).toMatchObject({
        work: { remainingOpenDecisions: 1 },
        continuation: { status: "pending", reason: "remaining_open_decisions", runId: null },
      });
      expect(
        (await request("target", `/${last.decisionId}/answer`, choice)).body.continuation.status,
      ).toBe("enqueued");
      expect((await request("target", earlyPath, choice, earlyKey)).body).toMatchObject({
        replayed: true,
        continuation: { runId: null },
      });
      const ownerDecision = await create("s1", randomUUID(), { ...input, targetUserId: "owner" });
      const owner = await request("owner", "/" + ownerDecision.decisionId + "/answer", {
        expectedVersion: 1,
        customReply: "先校验",
      });
      expect(owner.body).toMatchObject({
        ok: true,
        decision: { answeredBy: "owner" },
        continuation: { status: "enqueued" },
      });
      expect(
        (await request("spaceowner", "/" + two.decisionId + "/answer", choice, randomUUID(), "s2"))
          .status,
      ).toBe(403);
      const race = await Promise.all(
        [0, 1].map((selectedOptionIndex) =>
          request(
            "target",
            "/" + two.decisionId + "/answer",
            { ...choice, selectedOptionIndex },
            randomUUID(),
            "s2",
          ),
        ),
      );
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      if (process.env.W1_WORKFLOW_TEST_RUN_ID) {
        const workflowRunId = process.env.W1_WORKFLOW_TEST_RUN_ID;
        const me = { ...actor, userId: "creator" };
        const disconnected = async () => {
          const d = await create("s1", randomUUID(), {
            ...input,
            workflowRunId,
            workflowNodeId: "node1",
          });
          const answerKey = randomUUID();
          await runAsTenant(me, async () => {
            const tx = await pool.connect();
            try {
              await tx.query("BEGIN");
              await tx.query("SET LOCAL ROLE rakazo_app");
              const ctx = await authorizeReadOnly(tx, me);
              expect(await answerWorkDecision(ctx, d.decisionId, answerKey, choice)).toMatchObject({
                resumeIntended: true,
                workflowResumed: true,
              });
              await tx.query("COMMIT");
            } catch (e) {
              await tx.query("ROLLBACK");
              throw e;
            } finally {
              tx.release();
            }
          });
          return {
            decisionId: d.decisionId,
            replay: () => request(me.userId, `/${d.decisionId}/answer`, choice, answerKey),
          };
        };
        // A revoked run and its decisions must transition together across Space boundaries.
        const pending = await create("s1", randomUUID(), {
          ...input,
          workflowRunId,
          workflowNodeId: "node1",
          targetUserId: me.userId,
        });
        const flowId = "11111111-1111-4111-8111-111111111111";
        const rollback = new Error("revert revocation probe");
        await expect(
          runAsTenant({ ...me, userId: "admin" }, () =>
            prisma.$transaction(async (tx) => {
              await tx.$executeRaw`SET LOCAL ROLE rakazo_app`;
              const s = new Session(tx, { ...me, userId: "admin" });
              await s.init(flowId);
              await design(s, flowId, {
                action: "pause",
                authVersion: 1,
                layoutRevision: 1,
                flowId,
              });
              expect(
                await s.query(
                  "SELECT status,version,current_setting('app.space_id') AS space FROM a_w5_work_decisions WHERE decision_id=$1::uuid",
                  pending.decisionId,
                ),
              ).toEqual([{ status: "canceled", version: 2, space: "s1" }]);
              throw rollback;
            }),
          ),
        ).rejects.toThrow(rollback.message);
        for (const [userId, status] of [
          ["reader", "canceled"],
          ["admin", "superseded"],
          ["reader", "answered"],
        ] as const) {
          await runAsTenant({ ...me, userId }, async () => {
            const tx = await pool.connect();
            try {
              await tx.query("BEGIN");
              await tx.query("SET LOCAL ROLE rakazo_app");
              await authorizeReadOnly(tx, { ...me, userId });
              const fields =
                status === "answered"
                  ? ",answered_by=current_setting('app.user_id'),answered_at=now(),selected_option_index=0,answer_idempotency_key='test-denied',answer_digest=repeat('a',64)"
                  : "";
              await expect(
                tx.query(
                  `UPDATE torchling_governance.a_w5_work_decisions SET status=$1,version=version+1${fields} WHERE decision_id=$2`,
                  [status, pending.decisionId],
                ),
              ).rejects.toMatchObject({ code: "42501" });
            } finally {
              await tx.query("ROLLBACK");
              tx.release();
            }
          });
        }
        expect(
          (await request(me.userId, `/${pending.decisionId}/answer`, choice)).body.continuation
            .workflowResumed,
        ).toBe(true);
        const retry = await disconnected();
        expect((await retry.replay()).body).toMatchObject({
          replayed: true,
          continuation: { status: "enqueued", workflowResumed: true },
        });
        const lost = await disconnected();
        const enqueue = vi.fn(async () => undefined);
        const compensate = () =>
          deliverWorkDecisionJob(
            { prisma, jobs: { enqueue } as never },
            {
              actorUserId: me.userId,
              decisionId: lost.decisionId,
              orgId: actor.org,
              spaceId: actor.spaceId,
            },
          );
        await compensate();
        await compensate();
        const final = await lost.replay();
        expect(final.body).toMatchObject({
          replayed: true,
          continuation: { status: "enqueued", workflowResumed: true },
        });
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith(
          expect.objectContaining({ payload: { runId: final.body.continuation.runId } }),
        );
      }
      const history = await request(
        "target",
        "?status=all&mine=false&threadId=t-s1&messageId=msg-s1&messageId=other",
      );
      expect(
        WorkDecisionListSchema.parse(history.body).items.some(
          (d) => d.decisionId === one.decisionId && d.receiptMessageId && d.continuationRunId,
        ),
      ).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await prisma.$disconnect();
      await pool.end();
    }
  }, 60000);

it("assembles and encodes only the authorized native decision tool in the platform slot", async () => {
  const mount = await import("../../../../../packages/adapters/src/stage-a/composition/mount.js");
  const tenant = await import("../../../../../packages/adapters/src/stage-a/composition/tenant.js");
  const models = await import(
    "../../../../../packages/adapters/src/runtime/pi/pi-runtime-models.js"
  );
  const { phaseOneRuntime } = await import(
    "../../../../../packages/adapters/src/stage-a/composition/runtime.js"
  );
  const stop = new AbortController();
  let bound = true;
  const db = {
    query: async (sql: string) => ({
      rows: sql.includes("current_user")
        ? [{ role: "rakazo_app", zone: "UTC" }]
        : sql.includes("work_orders") && bound
          ? [{ id: "w" }]
          : [],
    }),
    release: vi.fn(),
  };
  const services = vi
    .spyOn(mount, "withStageAServices")
    .mockImplementation(async (_service, work) => work());
  vi.spyOn(models, "resolveRuntimeModel").mockReturnValue({ model: undefined } as never);
  vi.spyOn(tenant, "context").mockImplementation(
    async (_r, scope) =>
      ({
        ctx: { scope, skills: [], trace: { inferenceId: "turn" }, authEpoch: "1" },
        choice: { model: { id: "m", rev: "1", digest: "a".repeat(64) } },
        skills: [],
        mode: null,
        zone: "UTC",
      }) as never,
  );
  try {
    const bind = phaseOneRuntime({
      org: "nm",
      pool: { connect: async () => db } as never,
      key: "test",
      signal: stop.signal,
    });
    await bind(async () => {});
    const service = services.mock.calls[0]![0];
    const fixture = await import("../../../../../packages/adapters/src/stage-a/access/fixture.js");
    const { PositionCache } = await import(
      "../../../../../packages/adapters/src/stage-a/access/position.prompt.js"
    );
    const { checkAction } = await import(
      "../../../../../packages/adapters/src/stage-a/access/check-action.js"
    );
    const { actorMode, ...baseContext } = fixture.subject;
    const position = await new PositionCache().resolve(
      fixture.scope,
      [fixture.entry("A")],
      { required: true },
      "zh",
      fixture.limit,
      async (r) => fixture.body(r.id),
    );
    if (!position) throw Error("Missing fixture position");
    const action = fixture.action("read");
    const permission = checkAction(
      { ...baseContext, actorMode, position },
      action,
      fixture.facts(action),
    );
    const ref = fixture.ref("guide");
    vi.mocked(tenant.context).mockResolvedValueOnce({
      ctx: { ...baseContext, position, permission, skills: [ref] },
      choice: { model: fixture.model },
      skills: [{ name: "Guide", ref }],
      mode: null,
      zone: "UTC",
    } as never);
    const withSkills = {
      history: [],
      prompt: "review",
      tools: [],
      model: { provider: "scripted", id: "model", contextWindow: 64000, maxTokens: 2048 },
    } as never;
    const bindingWithSkills = await service.resolveTurn(
      {
        ...actor,
        taskId: "task",
        messageRef: "m",
        order: { goal: ref, criteria: ref, review: ref, constraints: [], pin: vi.fn() },
      } as never,
      "trial",
      "t-s1",
      stop.signal,
      withSkills,
    );
    const withOrder = await bindingWithSkills.assemble(
      withSkills,
      bindingWithSkills.ctx,
      stop.signal,
    );
    expect(withOrder.layers[3].procedure).toContain("skill_read");
    for (const [extra, active] of [
      [{}, true],
      [{ trigger: "created" }, false],
      [{ supervision: true }, false],
      [{ publicConversation: "external" }, false],
      [{ ownPromptOnly: true }, false],
      [{ unbound: true }, false],
    ] as const) {
      bound = !("unbound" in extra);
      const scope = {
        userId: "creator",
        spaceId: "s1",
        botId: "bot-s1",
        taskId: "task",
        messageRef: "msg-s1",
        ...extra,
      };
      const request = {
        history: [],
        prompt: "选择路径",
        tools: [WORK_REQUEST_DECISION_TOOL],
        model: { provider: "scripted", id: "model", contextWindow: 64000, maxTokens: 2048 },
      } as never;
      const binding = await service.resolveTurn(scope, "trial", "t-s1", stop.signal, request);
      const assembled = await binding.assemble(request, binding.ctx, stop.signal);
      const step = buildStepRequest(
        assembled.layers,
        active ? ([WORK_REQUEST_DECISION_TOOL] as never) : [],
      );
      const outbound = binding.encode(step, request);
      expect(outbound.tools.map((t) => t.name)).toEqual(active ? ["work_request_decision"] : []);
      const initial = { system: systemSlot(binding.ctx, step) };
      expect(initial.system.includes(STRUCTURED_DECISION_DISCIPLINE)).toBe(active);
      guardSystem(initial.system, outbound.instructions);
    }
  } finally {
    stop.abort();
    vi.restoreAllMocks();
  }
});
