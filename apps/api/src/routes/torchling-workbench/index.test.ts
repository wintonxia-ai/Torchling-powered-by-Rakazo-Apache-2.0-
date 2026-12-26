import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { RAW_TOOL_CALL_FALLBACK_TEXT } from "@rakazo/adapters";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { Target, WorkbenchRuntime } from "./index.js";
import { card, mountWorkbench, reply } from "./index.js";

it("fails closed before an unbound provider can run", async () => {
  const run = vi.fn();
  const deps = {
    runtime: { describe: () => ({ capabilities: { scripted: false } }), run },
    resolveModel: async () => ({ id: "chosen", provider: "local" }),
  } as unknown as WorkbenchRuntime;
  await expect(
    reply(
      deps,
      {} as PrismaClient,
      { userId: "u", spaceId: "s", botId: "b" },
      "t",
      "p",
      "i",
      [],
      new AbortController().signal,
    ),
  ).rejects.toThrow("任职");
  expect(run).not.toHaveBeenCalled();
});
it("does not publish a reply when final accounting fails", async () => {
  const deps = {
    runtime: {
      describe: () => ({ capabilities: { scripted: true } }),
      async *run() {
        yield { type: "done", text: "pending" };
        throw Error("settlement failed");
      },
    },
  } as unknown as WorkbenchRuntime;
  await expect(
    reply(
      deps,
      {} as PrismaClient,
      { userId: "u", spaceId: "s", botId: "b" },
      "t",
      "p",
      "i",
      [],
      new AbortController().signal,
    ),
  ).rejects.toThrow("settlement failed");
});

const member: Target = {
  mode: "organization",
  bot: "b",
  name: "运营",
  space: "alpha",
  assignment: null,
  team: "org",
  team_name: "甲",
  leader: false,
  label: "成员",
  color: "#94838C::shape_0",
  avatar_set: "organic",
  activity: null,
  unread: 0,
  message_id: null,
  excerpt: null,
  column_name: "prompt",
};
it("keeps image and shape parameters and never invents activity for an empty thread", () => {
  expect(card(member, "")).toMatchObject({
    shape: 0,
    color: member.color,
    avatarSet: "organic",
    lastVisibleActivityAt: null,
    avatarUrl: null,
    unread: 0,
  });
  const url = "data:image/png;base64,ABCD";
  expect(card({ ...member, color: url }, "a\nb")).toMatchObject({
    avatarUrl: url,
    shape: null,
    preview: "a b",
  });
});
it("uses a new isolated runtime thread and only completed contextual turns", async () => {
  const history = [
    { id: "1", prompt: "可见", answer: "已收到", createdAt: "", state: "done" as const },
    { id: "2", prompt: "未完成", answer: null, createdAt: "", state: "running" as const },
  ];
  const run = vi.fn(async function* (_req: AgentRunRequest) {
    yield { type: "done", text: "收到" };
  });
  const deps = {
    runtime: { describe: () => ({ capabilities: { scripted: true } }), run },
  } as unknown as WorkbenchRuntime;
  const result = await reply(
    deps,
    {} as PrismaClient,
    { userId: "me", spaceId: "alpha", botId: "b" },
    "once",
    "本轮",
    "岗位",
    history,
    new AbortController().signal,
  );
  expect(result).toBe("收到");
  expect(run.mock.calls[0]?.[0]).toMatchObject({
    threadId: "workbench:once",
    runId: "workbench:once",
    botId: "b",
    tools: [],
    history: [
      { role: "user", content: "可见" },
      { role: "assistant", content: "已收到" },
    ],
  });
});
it("preserves the resolved workspace title, business space and context authority in the directory", () => {
  for (const workspace of [
    "开发甲的私人空间",
    "进化组织的工作空间",
    "研发项目的工作空间",
    "炬灵开发组的工作空间",
  ]) {
    const actual = card(
      { ...member, workspace, business: "business-space", can_inspect: false },
      "",
    );
    expect(actual).toMatchObject({ workspace, business: "business-space", canInspect: false });
  }
});

it("sanitizes raw <tool_call> XML in supervision replies and returns an honest fallback when emptied", async () => {
  const leak =
    "<tool_call><function=search_files><parameter=path>/Users/james/project.docx</parameter></function></tool_call>";
  const run = vi.fn(async function* () {
    yield { type: "text" as const, text: "<tool_call><function=search_files>" };
    yield { type: "text" as const, text: "<parameter=path>/Users/james/project.docx</parameter>" };
    yield { type: "text" as const, text: "</function></tool_call>" };
    yield { type: "done" as const, text: leak };
  });
  const deps = {
    runtime: { describe: () => ({ capabilities: { scripted: true } }), run },
  } as unknown as WorkbenchRuntime;
  const result = await reply(
    deps,
    {} as PrismaClient,
    { userId: "me", spaceId: "alpha", botId: "b" },
    "leak-turn",
    "查项目方案",
    "岗位",
    [],
    new AbortController().signal,
  );
  expect(result).toBe(RAW_TOOL_CALL_FALLBACK_TEXT);
  expect(result).not.toContain("<tool_call");
  expect(result).not.toContain("/Users/james");
});

it("preserves fenced code blocks containing <tool_call> examples in supervision replies", async () => {
  const code = "示例：\n```xml\n<tool_call><function=demo></function></tool_call>\n```";
  const run = vi.fn(async function* () {
    yield { type: "text" as const, text: code };
    yield { type: "done" as const, text: code };
  });
  const deps = {
    runtime: { describe: () => ({ capabilities: { scripted: true } }), run },
  } as unknown as WorkbenchRuntime;
  const result = await reply(
    deps,
    {} as PrismaClient,
    { userId: "me", spaceId: "alpha", botId: "b" },
    "code-turn",
    "解释格式",
    "岗位",
    [],
    new AbortController().signal,
  );
  expect(result).toBe(code);
});

it("drops dissolved private teams on a fresh directory read even with stale workbench targets", async () => {
  const app = new Hono();
  const delegated = {
    ...member,
    bot: "peer",
    team: "other",
    team_name: "乙",
    space: "beta",
    assignment: "mandate",
  };
  const paused = { ...member, team: "paused", space: "paused-space", bot: "paused-seat" };
  const empty = { ...member, team: "empty", space: "empty-space", bot: null };
  const query = async (sql: string) => ({
    rows: sql.includes("workbench_targets") ? [member, delegated, paused, empty] : [],
  });
  const teams = vi
    .fn()
    .mockResolvedValueOnce([{ id: member.team, pausedAt: null }])
    .mockResolvedValue([
      { id: paused.team, pausedAt: new Date() },
      { id: empty.team, pausedAt: null },
    ]);
  mountWorkbench(
    app,
    { query } as unknown as Pool,
    "org",
    { $queryRaw: teams } as unknown as PrismaClient,
    async () => ({ actor: { userId: "me", spaceId: "home" }, sessionId: "sid" }),
    {} as WorkbenchRuntime,
  );
  const read = async () => {
    const res = await app.request("/api/v1/torchling/workbench");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    return res.json();
  };
  expect(await read()).toMatchObject({
    organizations: [{ teamId: "org", bots: [{ botId: "b" }] }, { teamId: "other" }],
  });
  expect(await read()).toMatchObject({
    organizations: [{ teamId: "other", bots: [{ botId: "peer" }] }],
  });
  expect(teams.mock.calls[1]?.[0].join("?")).toContain("archived_at IS NULL");
  expect(teams.mock.calls[1]?.slice(1)).toEqual(["org", "me"]);
});

it("projects only the caller's visible service conversation and never repeats a supervised assistant", async () => {
  const app = new Hono();
  const owner = {
    ...member,
    mode: "supervision",
    workspace: "一组的工作空间",
    bot: "already",
    assignment: "assignment",
    team: null,
  };
  const query = vi.fn(async (sql: string, args: unknown[]) => {
    if (/^(BEGIN|ROLLBACK|SET LOCAL|COMMIT|SELECT set_config)/.test(sql)) return { rows: [] };
    if (sql.includes("workbench_targets")) return { rows: [owner] };
    if (sql.includes("SELECT id FROM torchling_governance.visible_workspaces"))
      return { rows: [{ id: "alpha" }] };
    expect(sql).toContain("d.org=$1 AND d.bot=p.bot AND d.member_id=$3");
    expect(sql).toContain("workbench_hidden('service',d.id::text,q.seq::text)");
    expect(sql).toContain("r.actor=$3 AND r.recipient_ref=$3");
    expect(sql).not.toMatch(/workbench_turns|workbench_conversation/);
    expect(args).toEqual(["org", "alpha", "me", "sid", ["already"]]);
    return {
      rows: [
        owner,
        {
          ...member,
          bot: "new",
          mode: "project",
          team: null,
          workspace: "二组的工作空间",
          unread: 2,
          excerpt: "自己的回复",
          can_inspect: true,
          assignment: "never",
        },
      ],
    };
  });
  mountWorkbench(
    app,
    { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool,
    "org",
    {} as PrismaClient,
    async () => ({ actor: { userId: "me", spaceId: "home" }, sessionId: "sid" }),
    {} as WorkbenchRuntime,
  );
  const res = await app.request("/api/v1/torchling/workbench");
  expect(res.status).toBe(200);
  const result = await res.json();
  expect(result).toMatchObject({
    uid: "me",
    supervision: [{ botId: "already", workspace: "一组" }],
    projectBots: [
      {
        botId: "new",
        mode: "project",
        workspace: "二组",
        canInspect: false,
        spaceId: "alpha",
        serviceSpaceId: "alpha",
        unread: 2,
        preview: "自己的回复",
      },
    ],
  });
  expect(JSON.stringify(result)).not.toContain("never");
});
