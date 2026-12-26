import { createHmac } from "node:crypto";
import { evaluatePolicy, nativeInputs, nativePath } from "@rakazo/adapters/stage-a";
import type { Pool, PrismaClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { registerWavePool } from "../../torchling/wave5/pool-role.js";
import { wave5BHosts, wave5ScheduleHosts } from "../../torchling/wave5/routes-p1.js";
import { mountWave5P2 } from "../../torchling/wave5/routes-p2.js";
import { activateWave5 } from "./access.js";
import { mountTorchlingWork } from "./index.js";

const key = "test-only".repeat(6);
const scope = {
  orgId: "org",
  userId: "owner",
  spaceId: "home",
  botId: "assistant",
  threadId: "thread",
  channel: "native",
};
const draft = { to: "other@example.invalid", subject: "示例", body: "示例草稿" };
const event = {
  title: "示例日程",
  startAt: "2030-01-01T09:00",
  endAt: "2030-01-01T10:00",
  location: "A",
  notes: "B",
};
const task = { title: "示例任务", dueAt: "2030-01-01T09:00" };
const mail = {
  subject: "报价",
  fromName: "示例",
  fromEmail: "sender@example.invalid",
  timeLabel: "09:00",
  folder: "inbox",
  unread: true,
  snippet: "价格",
  messages: [{ bodyText: "private" }],
  attachments: ["private"],
};

function fixture(mountSchedule = true) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", scope.orgId);
  vi.stubEnv("ENCRYPTION_KEY", key);
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", key);
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://mail.invalid");
  const app = new Hono();
  const issued: unknown[][] = [];
  const bound: unknown[] = [];
  const rows = (items: unknown[]) => ({ rows: items, rowCount: items.length });
  const native = {
    id: "event",
    own: true,
    title: event.title,
    notes: "private",
    start_at: new Date("2030-01-01T01:00Z"),
    end_at: new Date("2030-01-01T02:00Z"),
    time_zone: "Asia/Shanghai",
    all_day: false,
    revision: 1,
  };
  const query = vi.fn(async (sql: string, p: unknown[] = []) => {
    if (sql.includes("set_config")) bound.push(currentDbContext());
    if (sql.includes("SELECT * FROM torchling_planner.eligible_bots"))
      return rows([{ id: scope.botId }]);
    if (sql.includes(" AS action,") && sql.includes(" AS bot"))
      return rows([{ action: true, bot: true }]);
    if (sql.includes("work_bot_choices")) return rows([{ id: scope.botId, authority: "private" }]);
    if (sql.includes("v.id=$3"))
      return rows([{ id: scope.userId, name: "me", space_name: "space" }]);
    if (sql.includes("v.id,v.kind"))
      return rows([{ id: "project", name: "project", kind: "project" }]);
    if (sql.includes("ORDER BY u.name,u.id"))
      return rows(p[1] === "readonly" ? [] : [{ id: scope.userId }]);
    if (
      sql.includes("creator_id,request_id,request_hash,id,title") ||
      sql.includes("owner_user_id,request_id,id,request_hash,title")
    ) {
      issued.push(p);
      return rows([{ id: "new" }]);
    }
    if (sql.includes("q.updated_at::text"))
      return rows([
        {
          id: "task",
          title: task.title,
          assignee_id: scope.userId,
          reviewer_id: scope.userId,
          creator_id: scope.userId,
          state: "open",
          due_at: native.start_at,
          time_zone: "Asia/Shanghai",
          updated: "now",
          specification: '{"objective":"private"}',
        },
      ]);
    if (sql.includes("e.*, e.owner_user_id"))
      return rows([native, { ...native, id: "foreign", own: false }]);
    return rows([]);
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  activateWave5(pool, scope.orgId);
  const check = vi.fn(async () => ({ bot: { disabledBuiltinTools: [] } }));
  const employee = vi.fn(async () => ({
    role: "member",
    user: { id: scope.userId, email: "owner@example.invalid" },
  }));
  const access = vi.fn(async (parts: TemplateStringsArray) => {
    const sql = parts.join("?");
    return sql.includes("public_bot_catalog") || sql.includes("personal_bot_home")
      ? [{ allowed: true }]
      : [{ id: scope.botId, main: true, self: true }];
  });
  let effect: unknown;
  const claimed = vi.fn(async () => ({ request: effect }));
  const prisma = {
    run: { findFirst: check },
    externalEffect: { findFirst: claimed },
    member: { findFirst: employee },
    $queryRaw: access,
  };
  mountTorchlingWork(
    app,
    pool,
    "https://ui.invalid",
    prisma as unknown as PrismaClient,
    async () => null,
  );
  if (mountSchedule) {
    const sealPool = { ...pool };
    registerWavePool(sealPool, "seal", "tl_w5_base");
    mountWave5P2(app, { pool: sealPool as Pool, signingKey: new Uint8Array(32) });
  }
  function call(name: string, args: object, patch: object = {}, signingKey = key) {
    effect = args;
    const body = JSON.stringify({
      scope,
      runId: "run",
      fence: 3,
      at: Date.now(),
      name,
      args,
      effectId: name.endsWith("_list") && name !== "torchling_goal_list" ? undefined : "effect",
      ...patch,
    });
    const mac = createHmac("sha256", signingKey)
      .update("torchling:personal-tools:v1\n")
      .update(body)
      .digest("hex");
    return app.request(nativePath, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Torchling-Signature": mac },
      body,
    });
  }
  const upstream = vi.fn(async (_url: URL, init: RequestInit) =>
    Response.json(init.body ? JSON.parse(String(init.body)) : [mail]),
  );
  const account = {
    auth_mode: "host_assertion",
    userId: "owner",
    tenant_id: "org",
    authorized_project_ids: ["space:home"],
    mailboxId: "box",
    csrfToken: "csrf",
  };
  const session = vi.fn(async () => Response.json(account));
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) =>
    url.pathname === "/api/v1/session/me" ? session() : upstream(url, init),
  );
  return {
    app,
    call,
    upstream,
    session,
    account,
    check,
    employee,
    access,
    claimed,
    query,
    issued,
    bound,
  };
}

it("enforces strict personal schemas and forces confirmation even for tainted goal reads", async () => {
  const f = fixture(),
    id = "40be43d8-2d4b-4106-ae1e-452d5b862562";
  const actions = {
    torchling_task_create: { title: "任务" },
    torchling_task_update: { workId: id, parked: true },
    torchling_task_complete: { workId: id },
    torchling_goal_list: {},
    torchling_goal_create: { title: "目标", outcomeSummary: "完成交付" },
    torchling_goal_update: { goalId: id, revision: 2, progressNote: "进展" },
  };
  for (const [action, args] of Object.entries(actions)) {
    for (const source of ["mail", "web", "file", "parsedFile", "external_mail"])
      expect(evaluatePolicy({ action, personal: true, sources: [{ source }] }).decision).toBe(
        "manual_confirm",
      );
    for (const channel of [
      "group",
      "service",
      "consult",
      "supervision",
      "workflow",
      "live_meeting",
    ])
      expect((await f.call(action, args, { scope: { ...scope, channel } })).status).toBe(403);
    expect((await f.call(action, args, { effectId: undefined })).status).toBe(403);
    expect((await f.call(action, { ...args, ownerId: "peer" })).status).toBe(403);
    f.claimed.mockResolvedValueOnce({ request: { ...args, spaceId: "altered" } });
    expect((await f.call(action, args)).status).toBe(403);
  }
  expect(f.query).not.toHaveBeenCalled();
  expect(nativeInputs.torchling_task_update.safeParse({ workId: id }).success).toBe(false);
  expect(nativeInputs.torchling_goal_update.safeParse({ goalId: id, title: "测试" }).success).toBe(
    false,
  );
  for (const statusNote of ["超".repeat(241), "多\n行"])
    expect(
      nativeInputs.torchling_task_create.safeParse({ title: "任务", statusNote }).success,
    ).toBe(false);
});
it("projects only visible task summaries and refuses revoked selections", async () => {
  const f = fixture();
  const q = { spaceId: "project", keyword: "示例", status: "open" };
  expect(await (await f.call("torchling_task_list", q)).json()).toEqual({
    ok: true,
    hasMore: false,
    items: [
      {
        id: "task",
        spaceId: "project",
        status: "open",
        title: task.title,
        dueAt: "2030-01-01T01:00:00.000Z",
        isPersonalLightweight: true,
        followupRoutineId: null,
        statusNote: "",
        parked: false,
      },
    ],
  });
  expect(
    await (await f.call("torchling_task_list", { ...q, keyword: "other" })).json(),
  ).toMatchObject({ items: [] });
  expect((await f.call("torchling_task_list", { spaceId: "revoked" })).status).toBe(403);
});
it("uses /quick under the requested tenant with the owner as both assignee and reviewer", async () => {
  const f = fixture();
  expect((await f.call("torchling_task_create", task)).status).toBe(200);
  expect((await f.call("torchling_task_create", { ...task, spaceId: "project" })).status).toBe(200);
  expect(f.issued[0]?.slice(0, 3)).toEqual(["org", "home", "owner"]);
  expect(f.issued[0]?.[11]).toBe(scope.botId);
  expect(f.issued[1]?.[11]).toBeUndefined();
  expect(f.issued[1]?.slice(7, 11)).toEqual([
    "owner",
    "owner",
    "2030-01-01T01:00:00.000Z",
    "Asia/Shanghai",
  ]);
  expect(f.bound).toContainEqual({ kind: "tenant", userId: "owner", spaceId: "project" });
  expect((await f.call("torchling_task_create", { ...task, spaceId: "readonly" })).status).toBe(
    403,
  );
  expect(f.issued).toHaveLength(2);
});
it.each([undefined, "false"])(
  "allows both native schedule tools with events mounted and 5B=%s",
  async (flag) => {
    vi.stubEnv("TORCHLING_W5_5B_ENABLED", flag);
    const f = fixture();
    expect(wave5BHosts.has(f.app)).toBe(false);
    expect(wave5ScheduleHosts.has(f.app)).toBe(true);
    expect((await f.call("torchling_schedule_list", {})).status).toBe(200);
    expect((await f.call("torchling_schedule_create", event)).status).toBe(200);
    expect(f.issued).toHaveLength(1);
  },
);
it("denies both native schedule tools before P2 mounts even if 5B is enabled", async () => {
  vi.stubEnv("TORCHLING_W5_5B_ENABLED", "true");
  const f = fixture(false);
  expect(wave5ScheduleHosts.has(f.app)).toBe(false);
  expect((await f.call("torchling_schedule_list", {})).status).toBe(403);
  expect((await f.call("torchling_schedule_create", event)).status).toBe(403);
  expect(f.issued).toHaveLength(0);
});
it("lists only owned events, defaulting to seven days and accepting a local calendar window", async () => {
  const f = fixture();
  const page = await (await f.call("torchling_schedule_list", {})).json();
  expect(Date.parse(page.to) - Date.parse(page.from)).toBe(7 * 86400000);
  expect(page.events.map((e: { id: string }) => e.id)).toEqual(["event"]);
  const result = await f.call("torchling_schedule_list", { from: "2030-01-01", to: "2030-01-02" });
  expect(await result.json()).toMatchObject({
    from: "2029-12-31T16:00:00.000Z",
    to: "2030-01-01T16:00:00.000Z",
  });
});
it("creates a native event only for the owner, preserving location and rejecting invalid times", async () => {
  const f = fixture();
  expect((await f.call("torchling_schedule_create", event)).status).toBe(200);
  expect(f.issued[0]?.slice(0, 3)).toEqual(["org", "home", "owner"]);
  expect(f.issued[0]?.slice(7, 12)).toEqual([
    "2030-01-01T01:00:00.000Z",
    "2030-01-01T02:00:00.000Z",
    "Asia/Shanghai",
    false,
    "地点：A\nB",
  ]);
  expect(
    (await f.call("torchling_schedule_create", { ...event, endAt: event.startAt })).status,
  ).toBe(400);
  expect(f.issued).toHaveLength(1);
  expect(f.upstream).not.toHaveBeenCalled();
});
it("binds inbox search to the authenticated employee and strips bodies and attachments", async () => {
  const f = fixture();
  f.upstream.mockResolvedValueOnce(
    Response.json([{ ...mail, unread: false }, ...Array(22).fill(mail)]),
  );
  const res = await f.call("torchling_mail_list", { unread: true, keyword: "报价" });
  const result = await res.json();
  expect(result).toMatchObject({ source: "external_mail", tainted: true });
  expect(result.items).toHaveLength(20);
  expect(result.items[0]).toEqual({
    subject: "报价",
    sender: "示例",
    fromEmail: mail.fromEmail,
    time: "09:00",
    summary: "价格",
    unread: true,
  });
  expect(JSON.stringify(result)).not.toContain("private");
  const [url, req] = f.upstream.mock.calls[0]!;
  expect(url.pathname).toBe("/api/v1/mail/threads");
  expect(url.searchParams.get("search")).toBe("报价");
  expect(req).toMatchObject({ method: "GET", redirect: "error" });
  const token = new Headers(req.headers).get("X-TorchLink-Host-Assertion")!;
  expect(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString())).toMatchObject({
    sub: "owner",
    tenantId: "org",
    email: "owner@example.invalid",
    projectId: "space:home",
  });
});
it("only posts a human draft with no approval or delivery and falls back only when unsupported", async () => {
  const f = fixture();
  const res = await f.call("torchling_mail_draft", draft);
  expect(await res.json()).toMatchObject({ saved: true, sent: false, requiresHumanSend: true });
  expect(f.upstream).toHaveBeenCalledOnce();
  const [url, req] = f.upstream.mock.calls[0]!;
  expect(String(url)).toBe("https://mail.invalid/api/v1/mail/drafts");
  expect(req.method).toBe("POST");
  expect(new Headers(req.headers).get("X-CSRF-Token")).toBe("csrf");
  expect(JSON.parse(String(req.body))).toMatchObject({
    ...draft,
    senderMode: "human",
    mode: "new",
    approvedByHuman: false,
    attachments: [],
  });
  f.upstream.mockResolvedValueOnce(new Response(null, { status: 405 }));
  expect(await (await f.call("torchling_mail_draft", draft)).json()).toMatchObject({
    saved: false,
    sent: false,
    draft,
  });
  f.upstream.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await f.call("torchling_mail_draft", draft)).status).toBe(403);
  expect(f.upstream.mock.calls.every(([u]) => u.pathname === "/api/v1/mail/drafts")).toBe(true);
});
it("returns the normalized draft ID without relaxing ownership, approval or idempotency", async () => {
  const f = fixture();
  const receipt = {
    id: "  server-draft-42  ",
    mode: "new",
    senderMode: "human",
    approvedByHuman: false,
    mailboxId: "box",
  };
  f.upstream.mockResolvedValueOnce(Response.json(receipt));
  const res = await f.call("torchling_mail_draft", draft);
  expect(await res.json()).toMatchObject({
    id: "server-draft-42",
    saved: true,
    sent: false,
    requiresHumanSend: true,
  });
  const [url, req] = f.upstream.mock.calls[0]!;
  expect(url.pathname).toBe("/api/v1/mail/drafts");
  const key = new Headers(req.headers).get("Idempotency-Key");
  expect(key).toBeTruthy();
  expect(JSON.parse(String(req.body)).id).toBe("draft_" + key);
  for (const patch of [
    { id: " " },
    { id: "x".repeat(201) },
    { mailboxId: "foreign" },
    { approvedByHuman: true },
    { senderMode: "bot" },
    { mode: "reply" },
  ]) {
    f.upstream.mockResolvedValueOnce(Response.json({ ...receipt, ...patch }));
    expect((await f.call("torchling_mail_draft", draft)).ok).toBe(false);
  }
});
it("refuses a mismatched employee session before reading or writing mail", async () => {
  const f = fixture();
  const wrong = { ...f.account, userId: "other" };
  f.session.mockResolvedValueOnce(Response.json(wrong)).mockResolvedValueOnce(Response.json(wrong));
  expect((await f.call("torchling_mail_list", {})).status).toBe(403);
  expect((await f.call("torchling_mail_draft", draft)).status).toBe(403);
  expect(f.upstream).not.toHaveBeenCalled();
});
it("returns an unsent draft card without contacting an unconfigured mailbox", async () => {
  const f = fixture();
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "");
  expect(await (await f.call("torchling_mail_draft", draft)).json()).toMatchObject({
    saved: false,
    sent: false,
    draft,
    requiresHumanSend: true,
  });
  expect(f.session).not.toHaveBeenCalled();
  expect(f.upstream).not.toHaveBeenCalled();
});
it("denies stale or unsigned calls, foreign channels and unclaimed writes", async () => {
  const f = fixture();
  const name = "torchling_mail_list";
  expect((await f.call(name, {}, {}, "wrong")).status).toBe(403);
  expect((await f.call(name, {}, { at: 0 })).status).toBe(403);
  for (const channel of ["live_meeting", "supervision", "group", "consult", "service", "workflow"])
    expect((await f.call(name, {}, { scope: { ...scope, channel } })).status).toBe(403);
  expect(f.check).not.toHaveBeenCalled();
  f.claimed.mockResolvedValueOnce({ request: { ...draft, to: "unexpected@example.invalid" } });
  expect((await f.call("torchling_mail_draft", draft)).status).toBe(403);
  expect(f.upstream).not.toHaveBeenCalled();
});
it("rejects public bots, another employee and inconsistent mailbox owners", async () => {
  const f = fixture();
  f.access.mockResolvedValueOnce([{ allowed: false }]);
  expect((await f.call("torchling_mail_list", {})).status).toBe(403);
  f.employee.mockResolvedValueOnce({
    role: "member",
    user: { id: "another", email: "someone@example.invalid" },
  });
  expect((await f.call("torchling_mail_list", {})).status).toBe(403);
  expect(f.upstream).not.toHaveBeenCalled();
  f.upstream.mockResolvedValueOnce(Response.json([{ ...mail, ownerUserId: "other" }]));
  expect((await f.call("torchling_mail_list", {})).status).toBe(403);
});
