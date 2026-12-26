import { createHash, createHmac, randomUUID } from "node:crypto";
import * as adapters from "@rakazo/adapters";
import { forwardProject, projectPath } from "@rakazo/adapters/stage-a";
import type { Pool, PrismaClient } from "@rakazo/db";
import { currentDbContext, projectChatAccessSql } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { Hono } from "hono";
import { expect, it, onTestFinished, vi } from "vitest";
import { install } from "../torchling-documents/acl-and-tickets.js";
import type { WorkbenchRuntime } from "../torchling-workbench/index.js";
import { reply } from "../torchling-workbench/index.js";
import { createSupervisionStorageExecutor } from "../torchling-workbench/supervision-storage.js";
import { activateWave5 } from "./access.js";
import { mountTorchlingWork } from "./index.js";
import { supervisionProject } from "./project-tools.js";

const key = "test-only".repeat(6);
const native = randomUUID();
const actor = { spaceId: native, botId: "assistant", userId: "member" };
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

function fixture(
  file = {
    name: "项目.txt",
    media: "text/plain",
    content: Buffer.from("项目资料 13800000000").toString("base64"),
  },
) {
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("API_URL", "https://internal.invalid");
  vi.stubEnv("ENCRYPTION_KEY", key);
  const app = new Hono();
  const changed = vi.fn();
  const state = {
    lockBlocked: false,
    revokeDuringTool: false,
    grant: true,
    member: true,
    active: true,
    sessionStart: 1,
    turnTime: 2,
    loggedIn: true,
  };
  const writes: unknown[][] = [];
  const claims = new Map<unknown, unknown>();
  const rows = (...items: unknown[]) => ({ rows: items, rowCount: items.length });
  const query = vi.fn(async (sql: string, p: unknown[] = []) => {
    if (sql.includes("platform_reply_models"))
      return rows({ id: "connection", provider: "test", modelId: "model" });
    if (sql.includes(projectChatAccessSql)) {
      if (state.lockBlocked && sql.includes("FOR SHARE"))
        throw Object.assign(Error("lock timeout"), { code: "55P03" });
      const applicant = p[2] === "owner";
      // Model the extra applicant-only policy caused by row-locking w.
      if (!applicant && /FOR SHARE OF [^\n]*\bw\b/.test(sql)) return rows();
      if (state.revokeDuringTool && !sql.includes("FOR SHARE")) state.member = false;
      return state.member && p[3] === native && (applicant || p[2] === "member" || p[2] === "peer")
        ? rows({ space: native })
        : rows();
    }
    if (sql.includes("v.id=$3")) return rows({ id: p[1], name: "本人", space_name: "项目" });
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
        { id: native, kind: "project", name: "项目" },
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
      if (sql.includes("document_disk")) return [{ disk: state.grant ? disk : null }];
      if (sql.includes("'list'"))
        return [
          { data: { folders: [], rows: [{ id: entry, name: file.name, media: file.media }] } },
        ];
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
      const request = JSON.parse(String(values[2]));
      if (request.space !== disk || request.id !== entry) throw Error("foreign entry");
      return [{ data: file }];
    },
  };
  const prisma = {
    $transaction: async (fn: (a: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  mountTorchlingWork(app, pool, "https://ui.invalid", prisma, async () => null, undefined, changed);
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
  return { app, call, calls, pool, prisma, query, writes, state, changed };
}
// Keep the signed route, source-rights check, projection, authorization and blob verification real.
function markedDocument() {
  const file = { name: "notes.md", media: "application/x-torchling-document", content: "" };
  const f = fixture(file);
  const bytes = Buffer.from("# Project notes");
  const asset = {
    id: randomUUID(),
    created_by: "owner",
    file_name: file.name,
    detected_mime: "text/markdown",
    owner_kind: "project_disk",
    owner_object_id: native,
    source_project_id: native,
    source_file_space_id: disk,
    legacy_ref: entry,
    current_revision_id: randomUUID(),
  };
  const state = { visible: true, lostAfterSync: false };
  const writes: unknown[][] = [];
  const read = vi.fn(async () => bytes);
  const rows = (...items: unknown[]) => ({ rows: items, rowCount: items.length });
  const query = async (sql: string, p: unknown[] = []) => {
    const q = sql.toLowerCase();
    if (q.includes("current_user as role"))
      return rows({ role: "rakazo_doc_engine", login: "rakazo_doc_engine" });
    if (q.includes("select id from public.member")) return rows({ id: "member-id" });
    if (q.includes("join public.session")) return rows({});
    if (q.includes("visible_workspaces")) return rows({ id: native });
    if (q.includes("catalog_existing"))
      return rows({
        data: {
          spaces: state.visible
            ? [{ id: disk, native, kind: "project", permission: "access", used: 0, quota: 1024 }]
            : [],
        },
      });
    if (q.includes("from a_doc_assets")) {
      if (p[0] !== "org") return rows();
      if (q.includes("legacy_ref")) return p[1] === disk && p[2] === entry ? rows(asset) : rows();
      return p[1] === asset.id ? rows(asset) : rows();
    }
    if (q.includes("select fence_seq")) return rows({ fence_seq: "1" });
    if (q.includes("insert into a_doc_access_grants")) writes.push(p);
    if (q.includes("from a_doc_access_grants") && writes.length && !state.lostAfterSync)
      return rows({
        active: true,
        effective_perm: "read",
        source_layer: "file_space_acl",
        can_download: true,
        can_share: false,
        can_promote: false,
        can_delete: false,
        user_fence_seq: "1",
        role_fence_seq: "1",
        space_fence_seq: "0",
        project_fence_seq: "1",
        group_fence_seq: "0",
        customer_fence_seq: "0",
        file_space_fence_seq: "1",
      });
    if (q.includes("from a_doc_revisions"))
      return rows({
        storage_backend: "local_managed",
        size_bytes: bytes.length,
        content_sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    return rows();
  };
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const dispose = install({
    org: "org",
    origin: "https://ui.invalid",
    pool,
    sourcePool: pool,
    sessionFor: async () => null,
    store: { backend: "local_managed", read, put: vi.fn(), remove: vi.fn(), objects: vi.fn() },
  });
  onTestFinished(() => {
    dispose();
  });
  return { f, asset, state, writes, read };
}

it("lists an owner upload and projects once on the member's first Markdown read", async () => {
  const { f, asset, writes } = markedDocument();
  const listing = await f.call("space_list");
  expect(listing.status).toBe(200);
  expect(await listing.json()).toMatchObject({ rows: [{ id: entry, name: "notes.md" }] });
  expect(writes).toHaveLength(0);
  for (const space of [native, disk]) {
    const response = await f.call("space_read", { space, id: entry });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      excerpt: "# Project notes",
      untrustedContent: true,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]?.slice(1, 9)).toEqual([
      "org",
      asset.id,
      "member",
      "member-id",
      undefined,
      undefined,
      "file_space_acl",
      "read",
    ]);
  }
});

it("denies outsiders, other tenants, other projects, private entries and removed members before any grant", async () => {
  const { f, writes, read } = markedDocument();
  const args = { space: disk, id: entry };
  for (const change of [{ userId: "outsider" }, { orgId: "another" }, { spaceId: foreign }])
    expect((await f.call("space_read", args, { scope: { ...scope, ...change } })).status).toBe(403);
  for (const invalid of [
    { space: foreign, id: entry },
    { space: disk, id: foreign },
  ])
    expect((await f.call("space_read", invalid)).status).toBe(403);
  expect((await f.call("space_list")).status).toBe(200);
  f.state.member = false;
  expect((await f.call("space_read", args)).status).toBe(403);
  expect(writes).toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
});

it("fails closed on source revocation or a lost projection, logging only the failing stage", async () => {
  const { f, state, writes, read } = markedDocument();
  const warn = vi.spyOn(getLogger(), "warn").mockImplementation(() => {});
  state.visible = false;
  const args = { space: disk, id: entry };
  expect((await f.call("space_read", args)).status).toBe(403);
  expect(writes).toHaveLength(0);
  state.visible = true;
  state.lostAfterSync = true;
  expect((await f.call("space_read", args)).status).toBe(403);
  expect(writes).toHaveLength(1);
  expect(read).not.toHaveBeenCalled();
  expect(warn.mock.calls).toEqual([
    ["project.tool.refused", { reason: "doc-sync" }],
    ["project.tool.refused", { reason: "doc-authorize" }],
  ]);
});

it("rejects a private asset linked to a project entry before granting or reading", async () => {
  const { f, asset, writes, read } = markedDocument();
  asset.owner_kind = "private_disk";
  asset.owner_object_id = foreign;
  expect((await f.call("space_read", { space: disk, id: entry })).status).toBe(403);
  expect(writes).toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
});

it("withholds a truncated document and reports only the blob stage", async () => {
  const { f, read } = markedDocument();
  read.mockResolvedValueOnce(Buffer.alloc(0));
  const warn = vi.spyOn(getLogger(), "warn").mockImplementation(() => {});
  const response = await f.call("space_read", { space: disk, id: entry });
  expect(response.status).toBe(503);
  expect(warn.mock.calls).toEqual([["project.tool.refused", { reason: "doc-blob" }]]);
});

it("does not create a grant from a non-project storage handle", async () => {
  const { f, writes, read } = markedDocument();
  const handle = await createSupervisionStorageExecutor({
    prisma: f.prisma,
    org: "org",
    sessionId: "existing-session",
    scope: actor,
  });
  expect(await handle?.executeTool("space_read", { space: disk, id: entry }, "read")).toMatchObject(
    { status: 403 },
  );
  expect(writes).toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
});

it.each([
  ["notes.txt", "text/plain", "hello"],
  ["page.pdf", "application/pdf", "%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF"],
  ["icon.png", "image/png", "PNG"],
])("reads inline %s without a document runtime", async (name, media, raw) => {
  const f = fixture({ name, media, content: Buffer.from(raw).toString("base64") });
  const res = await f.call("space_read", { space: disk, id: entry });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ name, media, marker: false, untrustedContent: true });
});

it("distinguishes a damaged PDF from a denied read without logging its name or contents", async () => {
  const f = fixture({ name: "private.pdf", media: "application/pdf", content: "" });
  const warn = vi.spyOn(getLogger(), "warn").mockImplementation(() => {});
  const res = await f.call("space_read", { space: disk, id: entry });
  expect(res.status).toBe(503);
  expect(warn.mock.calls).toEqual([["project.tool.refused", { reason: "disk-extract" }]]);
});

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
  expect(f.calls[0]?.at(-1)).toEqual({ kind: "tenant", userId: "member", spaceId: native });
  const statements = f.query.mock.calls.map(([sql]) => sql).join(" ");
  for (const clause of [
    "SET LOCAL ROLE rakazo_app",
    "JOIN torchling_governance.workspace_requests w",
    "w.applicant=u.id OR u.id=ANY(w.audience)",
    "FOR SHARE OF b,s,m,u,sm",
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
  expect(statements).not.toContain("FOR SHARE OF b,s,m,u,sm,w");
  expect(f.query.mock.calls.find(([s]) => s.includes("a_turn_control"))?.[1]).toEqual([
    "org",
    native,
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
  expect(write.slice(0, 3)).toEqual(["org", native, "member"]);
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
    items: [{ spaceId: native, title: task.title }],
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
    expect(await execute(list, {}, "5")).toMatchObject({ items: [{ spaceId: native }] });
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
  ).resolves.toContain("本轮已读取项目文档");
  expect(f.writes).toHaveLength(0);
  const next = await supervisionProject(
    f.pool,
    f.prisma,
    "org",
    actor,
    "current",
    "assignment",
    "workbench:next",
    f.changed,
  );
  expect(await next?.executeTool(create, task, "call")).toMatchObject({
    ok: true,
    dispatched: false,
  });
  expect(await next?.executeTool(create, task, "other")).toMatchObject({ status: 409 });
  expect(f.writes).toHaveLength(1);
  expect(f.changed).toHaveBeenCalledExactlyOnceWith(native);
  expect(f.changed.mock.invocationCallOrder[0]).toBeGreaterThan(
    f.query.mock.invocationCallOrder.at(-1)!,
  );
  expect(f.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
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

it.each(["owner", "member", "peer"])(
  "pins %s to the granted disk for catalog, search and read",
  async (userId) => {
    const f = fixture();
    const owner =
      userId === "owner"
        ? await supervisionProject(
            f.pool,
            f.prisma,
            "org",
            { ...actor, userId },
            "current",
            "assignment",
            "workbench:read",
          )
        : null;
    const run = async (name: string, args: Record<string, unknown>) => {
      if (owner) return owner.executeTool(name, args, "read");
      const response = await f.call(name, args, { scope: { ...scope, userId } });
      return response.ok ? response.json() : { status: response.status };
    };
    expect(await run("space_list", {})).toMatchObject({
      spaces: [{ id: disk }],
      rows: [{ id: entry }],
    });
    for (const space of [undefined, null, "", "  ", native, disk]) {
      expect(await run("space_list", { space })).toMatchObject({ ok: true, rows: [{ id: entry }] });
      expect(await run("space_list", { space, q: "项目.txt" })).toMatchObject({
        ok: true,
        rows: [{ id: entry }],
      });
      expect(await run("space_read", { space, id: entry })).toMatchObject({
        ok: true,
        untrustedContent: true,
      });
      expect(JSON.parse(String(f.calls.at(-1)?.[3]))).toEqual({ id: entry, space: disk });
    }
    const reads = () => f.calls.filter(([sql]) => String(sql).includes("governance.files")).length;
    const count = reads();
    for (const space of [foreign, randomUUID()]) {
      expect(await run("space_read", { space, id: entry })).toMatchObject({ status: 403 });
      expect(await run("space_list", { space, q: "项目.txt" })).toMatchObject({ status: 403 });
    }
    f.state.grant = false;
    expect(await run("space_list", { space: native })).toMatchObject({ status: 403 });
    expect(reads()).toBe(count);
  },
);

it.each(["space_list", "space_read", list, create])(
  "rolls back %s on a lost audience at the last check",
  async (name) => {
    const f = fixture();
    f.state.revokeDuringTool = true;
    const res = await f.call(
      name,
      name === create ? task : name === "space_read" ? { space: native, id: entry } : {},
    );
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("项目资料");
    const sql = f.query.mock.calls.map(([s]) => s);
    expect(sql.filter((s) => s.includes(projectChatAccessSql))).toHaveLength(2);
    expect(sql.at(-2)).toContain(projectChatAccessSql);
    expect(sql.at(-1)).toBe("ROLLBACK");
    expect(sql.join(" ")).not.toMatch(/REPEATABLE READ|COMMIT/);
    expect(f.changed).not.toHaveBeenCalled();
  },
);

it("denies outsiders, reports only fixed reasons, and notifies once after a committed service write", async () => {
  const f = fixture();
  const warn = vi.spyOn(getLogger(), "warn").mockImplementation(() => {});
  expect((await f.call(create, task, { scope: { ...scope, userId: "outsider" } })).status).toBe(
    403,
  );
  expect((await f.call("space_list", { space: foreign, q: "sensitive/path" })).status).toBe(403);
  expect((await f.call(list, {}, { holder: "stale" })).status).toBe(403);
  expect((await f.call(list, {}, {}, { Cookie: "sensitive" })).status).toBe(403);
  expect(warn.mock.calls).toEqual(
    ["member-lock", "disk-scope", "turn", "signature"].map((reason) => [
      "project.tool.refused",
      { reason },
    ]),
  );
  expect(f.writes).toHaveLength(0);
  expect(f.changed).not.toHaveBeenCalled();
  expect((await f.call(create, task)).status).toBe(200);
  expect(f.changed).toHaveBeenCalledExactlyOnceWith(native);
  expect(f.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
});

it("renders only in-process receipts from this supervision turn and suppresses failures", async () => {
  const f = fixture();
  const deps = {
    pool: f.pool,
    changed: f.changed,
    secretStore: {},
    runtime: { describe: () => ({ capabilities: { scripted: false } }) },
  } as unknown as WorkbenchRuntime;
  vi.spyOn(adapters, "resolveOrganizationModelKey").mockResolvedValue({
    connectionId: "connection",
    billing: "organization",
    redact: [],
  });
  const run = (id: string) =>
    reply(
      deps,
      f.prisma,
      actor,
      id,
      "新建任务",
      "",
      [],
      signal,
      "org",
      0,
      "assignment",
      undefined,
      "current",
    );
  let execute = false;
  vi.spyOn(adapters, "runTorchlingTurn").mockImplementation(
    async function* (_deps, _scope, request) {
      if (execute) await request.executeTool!(create, task, "create");
      yield { type: "done", text: "已创建任务，编号 12345678" };
    },
  );
  expect(await run("skipped")).toContain("未创建");
  execute = true;
  f.state.active = false;
  expect(await run("denied")).toContain("未收到有效");
  expect(f.changed).not.toHaveBeenCalled();
  f.state.active = true;
  const answer = await run("success");
  expect(answer).toContain("quick=" + String(f.writes[0]?.[5]));
  expect(answer).not.toContain("12345678");
  expect(f.changed).toHaveBeenCalledExactlyOnceWith(native);
});

it("fails closed on a membership lock timeout without dispatching an operation", async () => {
  const f = fixture();
  f.state.lockBlocked = true;
  expect((await f.call("space_list")).status).toBe(403);
  expect((await f.call(create, task)).status).toBe(403);
  expect(f.calls).toHaveLength(0);
  expect(f.writes).toHaveLength(0);
  expect(f.changed).not.toHaveBeenCalled();
});
