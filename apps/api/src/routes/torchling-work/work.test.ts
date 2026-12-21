import "../stage-a/intent/review.test-support.js";
import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { options } from "./access.js";
import { changeOrder } from "./changes.js";
import { createOrder, prepare } from "./creation.js";
import {
  authorizeTorchlingWorkRun,
  mountTorchlingWork,
  submitTorchlingBotDelivery,
} from "./index.js";
import type { Context, Order, Tx } from "./model.js";
import { create, hash, parse, preview, review, submit } from "./model.js";
import { list } from "./reads.js";

const origin = "https://example.test";
const path = "/api/torchling/work";
const me = { id: "user-a", name: "Member" };
const other = { id: "user-b", name: "Member" };
const space = { id: "space-a", name: "Workspace" };
const actor: Actor = {
  userId: me.id,
  spaceId: space.id,
  email: "member@example.test",
  isDeploymentOwner: false,
};
const identity = { org: "org-a", userId: me.id, spaceId: space.id, ring: undefined, space, me };
const source = { threadId: "thread", messageId: "message" };
const draft = {
  source,
  spaceId: space.id,
  leadBotId: "bot-b",
  reviewerId: me.id,
  title: "Report",
  objective: "Review",
  scope: "Scope",
  deliverable: "Summary",
  criteria: "Accurate",
};
const previewInput = { ...draft, confirmId: randomUUID(), previewRevision: null };
const workId = randomUUID();
const deliveryId = randomUUID();
const reviewInput = {
  requestId: randomUUID(),
  expectedRevision: 2,
  deliveryId,
  criteriaVersion: 1,
  decision: "approve" as const,
  reason: null,
};
const submission = {
  requestId: randomUUID(),
  expectedRevision: 1,
  previousDeliveryId: null,
  criteriaVersion: 1,
  version: "v1",
  summary: "Report",
  evidence: "Results",
};
const work = {
  id: workId,
  creator_id: me.id,
  reviewer_id: me.id,
  reviewer_name: me.name,
  current_delivery_id: deliveryId,
  revision: 2,
  state: "pending_review",
  criteria_version: 1,
} satisfies Partial<Order>;

type Respond = (query: string, params: unknown[]) => unknown[] | number;
function transaction(respond: Respond) {
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const answer = respond(sql, params);
    return typeof answer === "number"
      ? { rows: [], rowCount: answer }
      : { rows: answer, rowCount: answer.length };
  });
  const release = vi.fn();
  const tx = { query, release };
  const ctx: Context = { ...identity, tx: tx as unknown as Tx };
  return { tx, ctx, query, release };
}

function endpoint(answer: Respond, loggedIn = true) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", identity.org);
  const { tx, query, release } = transaction(answer);
  const connect = vi.fn(async () => {
    expect(currentDbContext()).toEqual({ kind: "tenant", userId: me.id, spaceId: space.id });
    return tx;
  });
  const app = new Hono();
  app.onError((error, c) => c.json({ message: error.message }, 500));
  mountTorchlingWork(app, { connect } as unknown as Pool, origin, {} as PrismaClient, async () =>
    loggedIn ? { actor } : null,
  );
  function post(suffix: string, data: unknown, web = origin) {
    return app.request(path + suffix, {
      method: "POST",
      headers: { origin: web, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  }
  return { post, app, connect, query, release };
}

function unexpected(sql: string): never {
  throw new Error(`Unexpected query ${sql}`);
}

it("excludes archived fixtures before counting, paging or searching titles and objectives", async () => {
  const current = {
    ...work,
    creator_name: me.name,
    lead_bot_name: "主理人",
    title: "交付核对",
    objective: "复核",
  };
  const archived = { ...current, title: "Q15-20a287群转", objective: "Q16-03f9f4" };
  let cursor: (typeof current)[] = [];
  const { ctx } = transaction((sql) => {
    if (sql.startsWith("FETCH")) return cursor.splice(0);
    if (sql.startsWith("CLOSE")) return [];
    const rows = sql.includes("showcase_archived_at IS NULL") ? [current] : [archived, current];
    if (sql.startsWith("DECLARE")) {
      cursor = rows;
      return [];
    }
    if (sql.includes("GROUP BY state")) return [{ state: current.state, n: rows.length }];
    return rows.slice(0, 1);
  });
  const page = { offset: 0, limit: 1 };
  expect(await list(ctx, page)).toMatchObject({
    items: [{ title: current.title }],
    total: 1,
    hasMore: false,
  });
  for (const q of ["Q15", "Q16"]) {
    expect(await list(ctx, { ...page, q })).toMatchObject({ items: [], total: 0 });
  }
  expect((await list(ctx, { ...page, q: "复核" })).total).toBe(1);
});

describe("work HTTP boundary", () => {
  it("requires a session before looking up a work identifier", async () => {
    const { app, connect } = endpoint(unexpected, false);
    expect((await app.request(`${path}/${workId}`)).status).toBe(401);
    expect(connect).not.toHaveBeenCalled();
  });
  it("rejects a foreign origin and an injected actor before checkout", async () => {
    const { post, connect } = endpoint(unexpected);
    expect((await post("/preview", previewInput, "https://other.test")).status).toBe(403);
    expect((await post("/preview", { ...previewInput, creatorId: other.id })).status).toBe(400);
    expect(connect).not.toHaveBeenCalled();
  });
  it("never treats an incomplete group source as a plain order", async () => {
    const { post, app, connect } = endpoint(unexpected);
    expect((await app.request(`${path}/options?messageId=msg`)).status).toBe(400);
    expect((await app.request(`${path}/options?threadId=x&threadId=y&messageId=z`)).status).toBe(
      400,
    );
    expect((await post("/preview", { ...previewInput, source: { threadId: "t" } })).status).toBe(
      400,
    );
    expect(
      (
        await post("", {
          confirmId: randomUUID(),
          previewRevision: 1,
          previewDigest: "a".repeat(64),
          draft: { ...draft, source: { threadId: "", messageId: "x" } },
          reassignmentDigest: null,
        })
      ).status,
    ).toBe(400);
    expect(connect).not.toHaveBeenCalled();
    expect(preview.safeParse({ ...previewInput, source: null }).success).toBe(true);
  });
  it("rechecks the configured organization and declared Space under the tenant scope", async () => {
    const { app, query } = endpoint((sql, params) => {
      if (sql === "BEGIN" || sql === "ROLLBACK" || sql.startsWith("SET LOCAL")) return 0;
      if (sql.includes("work_people")) {
        expect(params).toEqual([identity.org, space.id, me.id]);
        return [];
      }
      return unexpected(sql);
    });
    expect((await app.request(path, { headers: { "x-rakazo-space-id": "space-b" } })).status).toBe(
      403,
    );
    expect((await app.request(path)).status).toBe(403);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      expect.stringContaining("lock_timeout"),
      expect.stringContaining("work_people"),
      "ROLLBACK",
    ]);
  });
  it("rolls back the batch and order update when the audit insert fails", async () => {
    const { post, query, release } = endpoint((sql) => {
      if (sql === "BEGIN" || sql === "ROLLBACK" || sql.startsWith("SET LOCAL")) return 0;
      if (sql.includes("work_people")) return [me];
      if (sql.includes("SELECT * FROM"))
        return [{ ...work, state: "open", revision: 1, current_delivery_id: null }];
      if (sql.includes("FROM torchling_governance.work_events")) return [];
      if (
        sql.startsWith("INSERT INTO torchling_governance.work_deliveries") ||
        sql.startsWith("UPDATE")
      )
        return 1;
      if (sql.startsWith("INSERT INTO torchling_governance.work_events"))
        throw new Error("audit unavailable");
      return unexpected(sql);
    });
    const response = await post(`/${workId}/submit`, submission);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: "audit unavailable" });
    expect(query.mock.calls.slice(-4).map(([sql]) => sql.split(/\s/)[0])).toEqual([
      "INSERT",
      "UPDATE",
      "INSERT",
      "ROLLBACK",
    ]);
    expect(release).toHaveBeenCalledWith(false);
  });
});

describe("confirmed group order", () => {
  function fixture() {
    let pending: Record<string, unknown> | null = null;
    const bots = [
      { id: "bot-a", name: "A" },
      { id: "bot-b", name: "B" },
    ];
    const { ctx, query } = transaction((sql, params) => {
      if (sql.includes("FROM public.chat_groups")) return [{ id: "group", bot: "bot-a" }];
      if (sql.includes("work_bot_choices")) return bots;
      if (sql.includes("work_people")) return [me];
      if (sql.startsWith("INSERT INTO torchling_governance.work_previews")) {
        pending = {
          thread_id: source.threadId,
          message_id: source.messageId,
          revision: 1,
          digest: params[6],
          valid: true,
          default_bot_id: "bot-a",
        };
        return 1;
      }
      if (sql.includes("FROM torchling_governance.work_previews") && sql.startsWith("SELECT"))
        return pending ? [pending] : [];
      if (sql.includes("FROM torchling_governance.work_orders")) return [];
      if (sql.startsWith("INSERT")) return 1;
      return unexpected(sql);
    });
    return {
      ctx,
      query,
      expire: () => {
        if (pending) pending.valid = false;
      },
    };
  }
  it("binds confirmation to the selected message, fields and acknowledged Bot change", async () => {
    const { ctx, query } = fixture();
    const p = await prepare(ctx, parse(preview, previewInput));
    expect(p.requiresReassignment).toBe(true);
    const data = parse(create, {
      confirmId: p.confirmId,
      previewRevision: p.previewRevision,
      previewDigest: p.previewDigest,
      draft: p.draft,
      reassignmentDigest: p.previewDigest,
    });
    await expect(
      createOrder(ctx, { ...data, draft: { ...data.draft, source: null } }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      createOrder(ctx, { ...data, draft: { ...data.draft, title: "Other" } }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(createOrder(ctx, { ...data, reassignmentDigest: null })).rejects.toMatchObject({
      status: 409,
    });
    await expect(createOrder(ctx, data)).resolves.toMatchObject({ revision: 1, state: "open" });
    expect(
      query.mock.calls.filter(([sql]) =>
        sql.startsWith("INSERT INTO torchling_governance.work_orders"),
      ),
    ).toHaveLength(1);
  });
  it("rejects an expired preview before the first creation", async () => {
    const { ctx, expire } = fixture();
    const p = await prepare(ctx, previewInput);
    expire();
    await expect(
      createOrder(ctx, {
        confirmId: p.confirmId,
        previewRevision: p.previewRevision,
        previewDigest: p.previewDigest,
        draft: p.draft,
        reassignmentDigest: p.previewDigest,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("does not silently replace an unavailable original group Bot", async () => {
    const { ctx } = transaction((sql) => {
      if (sql.includes("FROM public.chat_groups")) return [{ id: "group", bot: "removed" }];
      if (sql.includes("work_bot_choices"))
        return [
          { id: "bot-a", name: "A" },
          { id: draft.leadBotId, name: "B" },
        ];
      if (sql.includes("work_people")) return [me];
      return unexpected(sql);
    });
    await expect(prepare(ctx, previewInput)).rejects.toMatchObject({ status: 409 });
  });
  it("requires a new confirmation after an AI leadership change, even with the same Bot ID", async () => {
    let epoch = 1;
    let digest: unknown;
    const { ctx } = transaction((sql, params) => {
      if (sql.includes("work_bot_choices"))
        return [
          {
            id: draft.leadBotId,
            name: "Lead",
            authority: "ai-organization",
            ai_org_id: "team",
            leader_revision: epoch,
          },
        ];
      if (sql.includes("work_people")) return [me];
      if (sql.startsWith("INSERT INTO torchling_governance.work_previews")) {
        digest = params[6];
        return 1;
      }
      if (sql.includes("FROM torchling_governance.work_previews"))
        return [
          {
            thread_id: null,
            message_id: null,
            digest,
            valid: true,
            revision: 1,
            default_bot_id: draft.leadBotId,
          },
        ];
      if (sql.includes("FROM torchling_governance.work_orders")) return [];
      return unexpected(sql);
    });
    const prepared = await prepare(ctx, { ...previewInput, source: null });
    expect(prepared.leadBot).toEqual({ id: draft.leadBotId, name: "Lead" });
    epoch++;
    await expect(
      createOrder(ctx, {
        confirmId: prepared.confirmId,
        previewDigest: prepared.previewDigest,
        previewRevision: 1,
        draft: prepared.draft,
        reassignmentDigest: null,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe("current delivery and reviewer", () => {
  it("requires a return reason and nonblank evidence", () => {
    expect(review.safeParse({ ...reviewInput, decision: "return" }).success).toBe(false);
    expect(submit.safeParse({ ...submission, evidence: " " }).success).toBe(false);
  });
  it("denies a former reviewer before reading a receipt even when still the creator", async () => {
    const { ctx, query } = transaction(() => [{ ...work, reviewer_id: other.id }]);
    await expect(
      changeOrder(ctx, workId, { kind: "review", data: reviewInput }),
    ).rejects.toMatchObject({ status: 403 });
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("rejects an inactive replacement without changing the prior designation", async () => {
    const { ctx, query } = transaction((sql) => (sql.includes("work_orders") ? [work] : []));
    await expect(
      changeOrder(ctx, workId, {
        kind: "setReviewer",
        data: { requestId: randomUUID(), expectedRevision: 2, reviewerId: other.id },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.at(-1)?.[1]).toEqual([identity.org, space.id, other.id]);
  });
  it("returns a still-authorized historical receipt without changing the new batch", async () => {
    const { ctx, query } = transaction((sql) =>
      sql.includes("work_orders")
        ? [{ ...work, revision: 4, current_delivery_id: randomUUID() }]
        : [
            {
              actor_id: me.id,
              actor_is_bot: false,
              command_hash: hash(identity.org, space.id, me.id, workId, "submit", submission),
              action: "submit",
              state: "pending_review",
              revision: 2,
              deliveryId,
            },
          ],
    );
    await expect(
      changeOrder(ctx, workId, { kind: "submit", data: submission }),
    ).resolves.toMatchObject({ deliveryId, revision: 2, replayed: true });
    await expect(
      changeOrder(ctx, workId, { kind: "submit", data: { ...submission, evidence: "different" } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.every(([sql]) => sql.startsWith("SELECT"))).toBe(true);
  });
  it("will not review a returned batch with either a stale or a refreshed order revision", async () => {
    const { ctx, query } = transaction((sql) => {
      if (sql.includes("work_orders"))
        return [{ ...work, revision: 4, current_delivery_id: randomUUID() }];
      if (sql.includes("work_events")) return [];
      if (sql.includes("work_people")) return [me];
      return unexpected(sql);
    });
    for (const expectedRevision of [2, 4]) {
      await expect(
        changeOrder(ctx, workId, { kind: "review", data: { ...reviewInput, expectedRevision } }),
      ).rejects.toMatchObject({ status: 409 });
    }
    expect(query.mock.calls.every(([sql]) => sql.startsWith("SELECT"))).toBe(true);
  });
  it("allows the designated human to approve their own current submission", async () => {
    const { summary, version, evidence } = submission;
    const { ctx, query } = transaction((sql) => {
      if (sql.includes("SELECT * FROM")) return [work];
      if (sql.includes("FROM torchling_governance.work_events")) return [];
      if (sql.includes("work_people")) return [me];
      if (sql.includes("FROM torchling_governance.work_deliveries"))
        return [
          {
            criteria_version: 1,
            decision: null,
            summary,
            version,
            evidence,
            manifest_hash: hash(summary, version, evidence),
          },
        ];
      if (sql.startsWith("UPDATE") || sql.startsWith("INSERT")) return 1;
      return unexpected(sql);
    });
    await expect(
      changeOrder(ctx, workId, { kind: "review", data: reviewInput }),
    ).resolves.toMatchObject({ state: "approved", revision: 3 });
    expect(query.mock.calls.at(-3)?.[1]?.[4]).toBe(me.id);
    const statements = query.mock.calls.map(([sql]) => sql);
    expect(statements[0]).toContain("FOR UPDATE");
    expect(
      statements.find((sql) => sql.includes("FROM torchling_governance.work_deliveries")),
    ).not.toMatch(/FOR (SHARE|UPDATE)/);
  });
  it("only replays an identical decision by the current reviewer and never reopens an approved order", async () => {
    const { ctx, query } = transaction((sql, args) => {
      if (sql.includes("work_orders")) return [{ ...work, revision: 3, state: "approved" }];
      if (sql.includes("work_events"))
        return args[3] === reviewInput.requestId
          ? [
              {
                actor_id: me.id,
                actor_is_bot: false,
                command_hash: hash(identity.org, space.id, me.id, workId, "review", reviewInput),
                state: "approved",
                action: "approve",
                revision: 3,
                deliveryId,
              },
            ]
          : [];
      if (sql.includes("work_people")) return [me];
      return unexpected(sql);
    });
    await expect(
      changeOrder(ctx, workId, { kind: "review", data: reviewInput }),
    ).resolves.toMatchObject({ replayed: true, revision: 3 });
    await expect(
      changeOrder(ctx, workId, {
        kind: "review",
        data: { ...reviewInput, decision: "return", reason: "Redo" },
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      changeOrder(ctx, workId, {
        kind: "review",
        data: { ...reviewInput, requestId: randomUUID(), expectedRevision: 3 },
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      changeOrder(ctx, workId, {
        kind: "submit",
        data: { ...submission, expectedRevision: 3, previousDeliveryId: deliveryId },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.every(([sql]) => sql.startsWith("SELECT"))).toBe(true);
  });
  it("links a resubmission only to the currently returned delivery", async () => {
    const { ctx, query } = transaction((sql) => {
      if (sql.includes("SELECT * FROM")) return [{ ...work, state: "returned", revision: 3 }];
      if (sql.includes("FROM torchling_governance.work_events")) return [];
      if (sql.includes("work_people")) return [me];
      if (sql.includes("FROM torchling_governance.work_deliveries"))
        return [{ batch_no: 1, criteria_version: 1, decision: "return" }];
      if (sql.startsWith("INSERT") || sql.startsWith("UPDATE")) return 1;
      return unexpected(sql);
    });
    const command = { ...submission, expectedRevision: 3 };
    await expect(changeOrder(ctx, workId, { kind: "submit", data: command })).rejects.toMatchObject(
      { status: 409 },
    );
    const result = await changeOrder(ctx, workId, {
      kind: "submit",
      data: { ...command, previousDeliveryId: deliveryId },
    });
    expect(result).toMatchObject({ state: "pending_review", revision: 4 });
    expect(result.deliveryId).not.toBe(deliveryId);
    expect(query.mock.calls.at(-3)?.[1]?.slice(4, 6)).toEqual([2, deliveryId]);
  });
  it("refuses to close on a mismatched batch criteria version", async () => {
    const { ctx } = transaction((sql) => {
      if (sql.includes("work_orders")) return [work];
      if (sql.includes("work_events")) return [];
      if (sql.includes("work_people")) return [me];
      if (sql.includes("work_deliveries")) return [{ criteria_version: 2 }];
      return unexpected(sql);
    });
    await expect(
      changeOrder(ctx, workId, { kind: "review", data: reviewInput }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe("trusted Bot submission", () => {
  const run = { runId: "run-a", expectedRevision: 1, workId };
  const botData = {
    ...run,
    artifactId: "artifact-a",
    requestId: randomUUID(),
    previousDeliveryId: null,
    criteriaVersion: 1,
  };
  function setup(
    options: { authority?: string; noRun?: boolean; noArtifact?: boolean; nonOwner?: boolean } = {},
  ) {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", identity.org);
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "1");
    let status = "running";
    const { ctx, tx, query } = transaction((sql, args) => {
      if (["BEGIN", "ROLLBACK", "COMMIT"].includes(sql) || sql.startsWith("SET LOCAL")) return 0;
      if (sql.includes("work_people")) return [{ ...me, space_name: space.name }];
      if (sql.includes("SELECT * FROM"))
        return [
          {
            ...work,
            state: "open",
            revision: 1,
            current_delivery_id: null,
            creator_id: options.nonOwner ? other.id : me.id,
            lead_bot_id: draft.leadBotId,
            thread_id: null,
            message_id: null,
          },
        ];
      if (sql.includes("work_bot_choices"))
        return [
          {
            id: draft.leadBotId,
            name: "Lead",
            authority: options.authority ?? "project",
            ai_org_id: null,
            leader_revision: null,
          },
        ];
      if (sql.includes("FROM torchling_governance.work_assignments")) {
        expect(args.slice(0, 6)).toEqual([
          identity.org,
          space.id,
          workId,
          me.id,
          draft.leadBotId,
          run.runId,
        ]);
        return options.noRun ? [] : [{ task_id: "task", status, group_id: null }];
      }
      if (sql.includes("JOIN public.artifacts")) {
        expect(args).toEqual([
          identity.org,
          space.id,
          workId,
          draft.leadBotId,
          me.id,
          run.runId,
          "task",
          1,
          botData.artifactId,
          null,
        ]);
        return options.noArtifact ? [] : [{ name: "Report", version: 3, hash: "f".repeat(64) }];
      }
      if (sql.includes("FROM torchling_governance.work_events")) return [];
      if (sql.startsWith("INSERT") || sql.startsWith("UPDATE")) return 1;
      return unexpected(sql);
    });
    const pool = { connect: async () => tx } as unknown as Pool;
    const prisma = {} as PrismaClient;
    return {
      ctx,
      pool,
      prisma,
      query,
      finish: () => {
        status = "completed";
      },
    };
  }
  it("does not accept a Bot identity or a run link through HTTP", async () => {
    const { post, app, connect } = endpoint(unexpected);
    expect(
      (await post(`/${workId}/submit`, { ...submission, ...botData, submitterKind: "bot" })).status,
    ).toBe(400);
    expect(
      (
        await app.request(`${path}/${workId}/review`, {
          method: "POST",
          headers: { origin, "content-type": "application/json", "x-api-key": "fake" },
          body: JSON.stringify(reviewInput),
        })
      ).status,
    ).toBe(403);
    expect(connect).not.toHaveBeenCalled();
  });
  it("cannot attach a run outside a verified server tenant", async () => {
    const { pool, prisma, query } = setup();
    await expect(authorizeTorchlingWorkRun(pool, prisma, run)).rejects.toMatchObject({
      status: 403,
    });
    expect(query).not.toHaveBeenCalled();
  });
  it("limits catalog projection to identity and refuses to use it as a resource Space grant", async () => {
    const { ctx, pool, prisma, query } = setup({ authority: "catalog" });
    expect((await options(ctx, null)).bots).toEqual([
      { id: draft.leadBotId, name: "Lead", spaceName: "公共岗位" },
    ]);
    await expect(
      runAsTenant(actor, () => authorizeTorchlingWorkRun(pool, prisma, run)),
    ).rejects.toMatchObject({ status: 403 });
    expect(query.mock.calls.some(([sql]) => sql.includes("JOIN public.runs"))).toBe(false);
  });
  it("never lets the reviewer authorize an unrelated creator's native run", async () => {
    const { pool, prisma } = setup({ nonOwner: true });
    await expect(
      runAsTenant(actor, () => authorizeTorchlingWorkRun(pool, prisma, run)),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("refuses an out-of-scope native run even when its Bot name matches", async () => {
    const { pool, prisma } = setup({ noRun: true });
    await expect(
      runAsTenant(actor, () => authorizeTorchlingWorkRun(pool, prisma, run)),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("checks the live grant and artifact before disclosing an earlier receipt", async () => {
    const { pool, prisma, query, finish } = setup({ noArtifact: true });
    finish();
    await expect(
      runAsTenant(actor, () => submitTorchlingBotDelivery(pool, prisma, botData)),
    ).rejects.toMatchObject({ status: 403 });
    expect(query.mock.calls.some(([sql]) => sql.includes("work_events"))).toBe(false);
  });
  it("takes the submitter, delegation and evidence from a matched assignment, completed run and artifact", async () => {
    const { pool, prisma, query, finish } = setup();
    await runAsTenant(actor, () => authorizeTorchlingWorkRun(pool, prisma, run));
    await expect(
      runAsTenant(actor, () => submitTorchlingBotDelivery(pool, prisma, botData)),
    ).rejects.toMatchObject({ status: 403 });
    finish();
    const result = await runAsTenant(actor, () =>
      submitTorchlingBotDelivery(pool, prisma, botData),
    );
    expect(result).toMatchObject({ state: "pending_review", action: "submit", revision: 2 });
    const args = query.mock.calls.find(([sql]) =>
      sql.startsWith("INSERT INTO torchling_governance.work_deliveries"),
    )?.[1];
    expect(args?.slice(6, 8)).toEqual([draft.leadBotId, "Lead"]);
    expect(args?.slice(12)).toEqual([
      "Report",
      "v3",
      `SHA-256 ${"f".repeat(64)}`,
      true,
      me.id,
      me.name,
      run.runId,
      botData.artifactId,
    ]);
    expect(query.mock.calls.at(-2)?.[1]?.[6]).toBe(draft.leadBotId);
  });
});
