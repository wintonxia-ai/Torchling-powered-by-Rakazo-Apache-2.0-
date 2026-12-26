import { createHmac, randomUUID } from "node:crypto";
import * as adapters from "@rakazo/adapters";
import { forwardProject, projectPath } from "@rakazo/adapters/stage-a";
import type { Pool, PrismaClient } from "@rakazo/db";
import { currentDbContext, projectChatAccessSql } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { WorkbenchRuntime } from "../torchling-workbench/index.js";
import { reply } from "../torchling-workbench/index.js";
import { activateWave5 } from "./access.js";
import { mountTorchlingWork } from "./index.js";
import { supervisionProject } from "./project-tools.js";

const key = "test-only".repeat(6);
const actor = { spaceId: "project", botId: "assistant", userId: "member" };
const scope = { ...actor, orgId: "org", threadId: randomUUID(), channel: "service" as const };
const turnId = scope.threadId + ":7";
const envelope = {
  scope,
  channel: "service" as const,
  runId: turnId,
  turnId,
  messageRef: "7",
  holder: "holder",
  fence: "3",
  toolCallId: "tool",
};
const disk = randomUUID(),
  foreign = randomUUID(),
  entry = randomUUID();
const create = "torchling_project_task_create",
  list = "torchling_project_task_list";
const task = { title: "验收", dueAt: "2030-05-01T10:00" };
const signal = new AbortController().signal;

function fixture() {
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("API_URL", "https://internal.invalid");
  vi.stubEnv("ENCRYPTION_KEY", key);
  const app = new Hono();
  const state = { member: true, active: true, sessionStart: 1, turnTime: 2, loggedIn: true };
  const writes: unknown[][] = [];
  const claims = new Map<unknown, unknown>();
  const rows = (...items: unknown[]) => ({ rows: items, rowCount: items.length });
  const query = vi.fn(async (sql: string, p: unknown[] = []) => {
    if (sql.includes("platform_reply_models"))
      return rows({ id: "connection", provider: "test", modelId: "model" });
    if (sql.includes(projectChatAccessSql))
      return state.member ? rows({ space: "project" }) : rows();
    if (sql.includes("v.id=$3"))
      return rows({ id: actor.userId, name: "本人", space_name: "项目" });
    if (sql.startsWith("SELECT 1 FROM torchling_governance.workbench_conversation"))
      return state.active ? rows({}) : rows();
    if (sql.includes("a_turn_control"))
      return state.active && p[7] === envelope.holder && p[8] === envelope.fence
        ? rows({})
        : rows();
    if (sql.includes("FROM public.session"))
      return state.loggedIn && state.sessionStart <= state.turnTime
        ? rows({ id: "existing-session" })
        : rows();
    if (sql.includes("ORDER BY u.name,u.id"))
      return rows(
        { id: actor.userId, name: "本人" },
        { id: "peer", name: "同事" },
        { id: "x", name: "重名" },
        { id: "y", name: "重名" },
      );
    if (sql.includes("'project-task-create'")) {
      if (sql.startsWith("INSERT")) {
        if (claims.has(p[2])) return rows();
        claims.set(p[2], p[4]);
        return rows({});
      }
      return claims.get(p[2]) === p[4] ? rows({}) : rows();
    }
    if (sql.includes("INSERT INTO torchling_planner.quick_work")) {
      const repeated = writes.some((v) => v[3] === p[3]);
      writes.push(p);
      return repeated ? rows() : rows({ id: p[5] });
    }
    if (sql.includes("AND request_hash=$5")) {
      const previous = writes[0];
      return previous?.[4] === p[4] ? rows({ id: previous?.[5] }) : rows();
    }
    if (sql.includes("v.id,v.kind"))
      return rows(
        { id: "project", kind: "project", name: "项目" },
        { id: "private", kind: "private", name: "私人" },
      );
    if (sql.includes("q.updated_at::text"))
      return rows({
        id: "quick",
        title: task.title,
        state: "open",
        assignee_id: actor.userId,
        creator_id: actor.userId,
        reviewer_id: actor.userId,
        time_zone: "Asia/Shanghai",
        due_at: new Date(),
        specification: "{}",
        updated: "now",
      });
    return rows();
  });
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  activateWave5(pool, "org");
  const calls: unknown[][] = [];
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const sql = parts.join("?");
      calls.push([sql, ...values, currentDbContext()]);
      if (sql.includes("document_disk")) return [{ disk }];
      if (sql.includes("catalog_existing"))
        return [
          {
            data: {
              spaces: [disk, foreign].map((id) => ({
                id,
                name: "资料",
                kind: "project",
                permission: "access",
              })),
            },
          },
        ];
      return [
        {
          data: {
            name: "项目.txt",
            media: "text/plain",
            content: Buffer.from("项目资料 13800000000").toString("base64"),
          },
        },
      ];
    },
  };
  const prisma = {
    $transaction: async (fn: (a: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  mountTorchlingWork(app, pool, "https://ui.invalid", prisma, async () => null);
  const call = (
    name: string,
    args: object = {},
    patch: object = {},
    headers: Record<string, string> = {},
  ) => {
    const body = JSON.stringify({ ...envelope, at: Date.now(), name, args, ...patch });
    const mac = createHmac("sha256", key)
      .update("torchling:project-tools:v1\n" + body)
      .digest("hex");
    return app.request(projectPath, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Torchling-Signature": mac, ...headers },
      body,
    });
  };
  return { app, call, calls, pool, prisma, query, writes, state };
}
it("uses the authenticated service holder and locks the original session through disk access", async () => {
  const f = fixture();
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) => f.app.request(url.href, init));
  const result = await forwardProject({ ...envelope, name: "space_list", args: {} }, signal);
  expect(result).toMatchObject({ ok: true, spaces: [{ id: disk }] });
  const text = await forwardProject(
    { ...envelope, name: "space_read", args: { space: disk, id: entry } },
    signal,
  );
  expect(text).toMatchObject({ ok: true, untrustedContent: true });
  expect(JSON.stringify(text)).not.toContain("13800000000");
  expect(f.calls.every((c) => c[2] === "existing-session")).toBe(true);
  expect(f.calls[0]?.at(-1)).toEqual({ kind: "tenant", userId: "member", spaceId: "project" });
  const statements = f.query.mock.calls.map(([sql]) => sql).join(" ");
  for (const clause of [
    "SET LOCAL ROLE rakazo_app",
    "FOR SHARE OF b,s,m,u,sm,w",
    "d.org=c.org",
    "d.bot=$4",
    "d.member_id=c.sender_id",
    "t.state='pending'",
    "c.channel='service'",
    "c.conversation_id=$5",
    "c.message_id=$6",
    "c.turn_id=$7",
    "c.run_ref=$8",
    "c.access_epoch::text=$9",
    "c.stop_state='active'",
    "c.disposition_id IS NULL",
    "FOR SHARE OF c,d,t",
    's."userId"=$2',
    's."createdAt" <= t.created_at',
    "timezone('UTC', clock_timestamp())",
    's."activeOrganizationId" IS NULL OR s."activeOrganizationId"=$1',
    'ORDER BY s."updatedAt" DESC, s.id DESC LIMIT 1 FOR SHARE OF s',
  ])
    expect(statements).toContain(clause);
  expect(f.query.mock.calls.find(([s]) => s.includes("a_turn_control"))?.[1]).toEqual([
    "org",
    "project",
    "member",
    "assistant",
    scope.threadId,
    "7",
    turnId,
    "holder",
    "3",
  ]);
  expect((await f.call("space_read", { space: foreign, id: entry })).status).toBe(403);
});
it("never borrows a later login and never reaches storage or work after revocation", async () => {
  const f = fixture();
  for (const patch of [{ fence: "stale" }, { holder: "wrong" }, { turnId: "wrong" }])
    expect((await f.call("space_list", {}, patch)).status).toBe(403);
  f.state.sessionStart = 3;
  expect((await f.call("space_read", { space: disk, id: entry })).status).toBe(403);
  f.state.sessionStart = 1;
  f.state.loggedIn = false;
  expect((await f.call(create, task)).status).toBe(403);
  f.state.loggedIn = true;
  f.state.active = false;
  expect((await f.call(list)).status).toBe(403);
  f.state.active = true;
  f.state.member = false;
  expect((await f.call(create, task)).status).toBe(403);
  expect(f.calls).toEqual([]);
  expect(f.writes).toEqual([]);
});
it("rejects cookies, API keys, forged MAC, stale timestamps, mismatched scopes and supervision on HTTP", async () => {
  const f = fixture();
  for (const headers of [
    { "X-Torchling-Signature": "a".repeat(64) },
    { "x-api-key": "fake" },
    { Cookie: "fake" },
    { Authorization: "fake" },
  ] as Record<string, string>[])
    expect((await f.call("space_list", {}, {}, headers)).status).toBe(403);
  for (const patch of [
    { channel: "supervision" },
    { scope: { ...scope, channel: "supervision" } },
    { scope: { ...scope, orgId: "other" } },
    { at: Date.now() - 40000 },
    { at: Date.now() + 40000 },
    { sessionId: "borrowed" },
    { name: "space_write" },
  ])
    expect((await f.call("space_list", {}, patch)).status).toBe(403);
  expect(f.query).not.toHaveBeenCalled();
});
it("locks task filtering and assignment, returns the original receipt and rejects mismatched replays", async () => {
  const f = fixture();
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) => f.app.request(url.href, init));
  const args = { ...task, assigneeName: "同事" };
  const first = await forwardProject({ ...envelope, name: create, args }, signal);
  expect(first).toMatchObject({ ok: true, replayed: false, dispatched: false });
  const write = f.writes[0]!;
  expect(write.slice(0, 3)).toEqual(["org", "project", "member"]);
  expect(write[3]).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-a[\da-f]{3}-[\da-f]{12}$/);
  expect(write.slice(7, 9)).toEqual(["peer", "member"]);
  expect(write[11]).toBeNull();
  expect(await (await f.call(create, args)).json()).toMatchObject({
    replayed: true,
    workId: write[5],
  });
  expect((await f.call(create, { ...task, title: "不同标题" })).status).toBe(409);
  expect((await f.call(create, task, { toolCallId: "another" })).status).toBe(409);
  const next = scope.threadId + ":8";
  expect((await f.call(create, task, { turnId: next, runId: next, messageRef: "8" })).status).toBe(
    200,
  );
  expect(f.writes.at(-1)?.[3]).not.toEqual(write[3]);
  expect(f.writes.at(-1)?.slice(7, 9)).toEqual(["member", "member"]);
  for (const bad of [
    { assigneeName: "重名" },
    { assigneeName: "同" },
    { assigneeName: "陌生人" },
    { botId: "ai" },
    { spaceId: "private" },
    { reviewerId: "other" },
  ])
    expect((await f.call(create, { ...task, ...bad })).status).toBe(400);
  expect((await f.call(list, { spaceId: "private" })).status).toBe(400);
  expect(await (await f.call(list)).json()).toMatchObject({
    items: [{ spaceId: "project", title: task.title }],
  });
  expect(
    f.query.mock.calls.some(([sql]) =>
      sql.includes("INSERT INTO torchling_governance.work_orders"),
    ),
  ).toBe(false);
});
it("uses the owner's current HTTP session in process, pins the disk and fences writes on the actual reply path", async () => {
  const f = fixture();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.spyOn(adapters, "resolveOrganizationModelKey").mockResolvedValue({
    connectionId: "connection",
    billing: "organization",
    redact: [],
  });
  vi.spyOn(adapters, "runTorchlingTurn").mockImplementation(async function* (_deps, s, request) {
    expect(s.supervision).toBe(true);
    expect(request.tools).toHaveLength(4);
    const execute = request.executeTool!;
    expect(await execute("space_list", {}, "1")).toMatchObject({ spaces: [{ id: disk }] });
    const pending = execute("space_read", { space: disk, id: entry }, "2");
    expect(await execute(create, task, "3")).toMatchObject({
      status: 403,
      error: expect.stringContaining("新一条消息"),
    });
    expect(await pending).toMatchObject({ untrustedContent: true });
    expect(await execute("space_read", { id: entry, space: foreign }, "4")).toMatchObject({
      status: 403,
    });
    expect(await execute(list, {}, "5")).toMatchObject({ items: [{ spaceId: "project" }] });
    yield { type: "done", text: "完成" };
  });
  const deps = {
    pool: f.pool,
    secretStore: {},
    runtime: { describe: () => ({ capabilities: { scripted: false } }) },
  } as unknown as WorkbenchRuntime;
  await expect(
    reply(
      deps,
      f.prisma,
      actor,
      "turn",
      "查看",
      "",
      [],
      signal,
      "org",
      0,
      "assignment",
      undefined,
      "current",
    ),
  ).resolves.toBe("完成");
  expect(f.writes).toHaveLength(0);
  const next = await supervisionProject(
    f.pool,
    f.prisma,
    "org",
    actor,
    "current",
    "assignment",
    "workbench:next",
  );
  expect(await next?.executeTool(create, task, "call")).toMatchObject({
    ok: true,
    dispatched: false,
  });
  expect(await next?.executeTool(create, task, "other")).toMatchObject({ status: 409 });
  expect(f.writes).toHaveLength(1);
  expect(f.calls.every((c) => c[2] === "current")).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(f.query.mock.calls.some(([sql]) => sql.includes("FROM public.session"))).toBe(false);
  expect(
    f.query.mock.calls
      .filter(([sql]) =>
        sql.startsWith("SELECT 1 FROM torchling_governance.workbench_conversation"),
      )
      .every(([, p]) => p?.[1] === "current"),
  ).toBe(true);
});
