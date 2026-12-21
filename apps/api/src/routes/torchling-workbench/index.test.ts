import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import type { Target, WorkbenchRuntime } from "./index.js";
import { card, reply } from "./index.js";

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
