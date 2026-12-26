import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

function fixture(project?: { member: boolean }) {
  const actor = {
    userId: "user-1",
    spaceId: "space-1",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  } satisfies Actor;
  const bot = {
    id: "bot-1",
    userId: project ? "former-creator" : actor.userId,
    spaceId: actor.spaceId,
    archivedAt: project ? null : new Date(),
    threads: [
      {
        id: "thread-1",
        botId: "bot-1",
        isHome: true,
        groupId: null,
        helperBotId: null,
        externalConversationId: null,
        userId: project ? "former-creator" : "user-1",
        spaceId: "space-1",
      },
    ],
    computer: null,
  };
  const findBot = vi.fn(
    async ({ where }: { where: { id: string; spaceId: string; archivedAt?: null } }) => {
      return where.id === bot.id &&
        where.spaceId === bot.spaceId &&
        (where.archivedAt === undefined || bot.archivedAt === null)
        ? bot
        : null;
    },
  );
  const findMessages = vi.fn(async () => [
    {
      id: "message-1",
      seq: 1,
      threadId: "thread-1",
      role: "user",
      botId: "bot-1",
      blocks: [{ kind: "text", text: "Saved conversation" }],
      createdAt: new Date(),
      runId: null,
    },
  ]);
  const prisma = {
    space: { findUnique: vi.fn(async () => null) },
    bot: { findFirst: findBot },
    userModelPreference: { findFirst: vi.fn(async () => null) },
    spaceSettingOverride: { findUnique: vi.fn(async () => null) },
    userModelRoleChoice: { findMany: vi.fn(async () => []) },
    deploymentSettings: { findUnique: vi.fn(async () => null) },
    $queryRaw: vi.fn(async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const sql = parts.join("?");
      if (project && sql.includes("visible_workspaces")) {
        // Simulate project_read_only = true. A write must fail even for a member.
        if (sql.includes("project_read_only") && values.includes(true)) return [];
        return [{ id: actor.spaceId, kind: "project", manager: false }];
      }
      if (sql.includes('SELECT "nextMessageSeq"')) return [{ nextMessageSeq: 2 }];
      if (sql.includes("FROM thread_reads")) return [{ unread: true, lastReadSeq: 0, woke: false }];
      return [];
    }),
    threadRead: { update: vi.fn(), upsert: vi.fn() },
    spaceMember: {
      count: vi.fn(async () => 1),
      findUnique: vi.fn(async () => (project?.member ? { id: "member" } : null)),
    },
    message: { findMany: findMessages },
    event: { findFirst: vi.fn(async () => null) },
    run: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(prisma)),
  };
  const deps = {
    prisma: prisma as unknown as PrismaClient,
    env: { webOrigin: "http://127.0.0.1", sandboxProvider: "fake", agentRuntime: "scripted" },
  } as RouterDeps;
  const handler = new RPCHandler(createRouter(deps));
  async function call(proc: string, input: unknown, requestActor = actor) {
    const { response } = await handler.handle(
      new Request(`http://127.0.0.1/rpc/${proc}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      { prefix: "/rpc", context: { actor: requestActor } },
    );
    if (!response) throw new Error("no response");
    return { status: response.status, body: await response.json() };
  }
  return { actor, call, findBot, findMessages, prisma };
}

// IsolationError is opaque at the RPC boundary. Access is denied before any history reads or writes.
describe("archived thread read authorization", () => {
  it("updates only personal read state on an archived bot", async () => {
    const { call, prisma } = fixture();
    expect((await call("threads/markRead", { botId: "bot-1" })).status).toBe(200);
    expect(prisma.threadRead.update).toHaveBeenCalledOnce();
  });
  it("lets the only remaining member read and snooze a read-only project but not stop a run", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    try {
      const { call, prisma } = fixture({ member: true });
      const ref = { botId: "bot-1" };
      const until = new Date(Date.now() + 3600000).toISOString();
      expect((await call("threads/markRead", ref)).status).toBe(200);
      expect((await call("threads/snooze", { ...ref, until })).status).toBe(200);
      expect(prisma.threadRead.update).toHaveBeenCalledOnce();
      expect(prisma.threadRead.upsert).toHaveBeenCalledOnce();
      expect(prisma.spaceMember.count).not.toHaveBeenCalled();
      expect(prisma.spaceMember.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { spaceId_userId: { spaceId: "space-1", userId: "user-1" } },
        }),
      );
      expect((await call("threads/stop", ref)).status).toBe(500);
      const former = fixture({ member: false });
      expect((await former.call("threads/markRead", ref)).status).toBe(500);
      expect(former.prisma.threadRead.update).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each(["threads/get", "threads/messages"])(
    "%s reads the owned archived history",
    async (proc) => {
      const { call, findBot } = fixture();
      const result = await call(proc, { botId: "bot-1" });
      expect(result.status).toBe(200);
      expect(result.body.json.messages).toEqual([expect.objectContaining({ id: "message-1" })]);
      expect(findBot).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "bot-1", spaceId: "space-1" } }),
      );
    },
  );
  it.each(["threads/get", "threads/messages"])("%s keeps space isolation", async (proc) => {
    const { actor, call, findMessages } = fixture();
    expect(
      (await call(proc, { botId: "bot-1" }, { ...actor, spaceId: "other-space" })).status,
    ).toBe(500);
    expect(findMessages).not.toHaveBeenCalled();
  });
  it.each([
    ["threads/send", { botId: "bot-1", text: "Cannot send" }],
    [
      "threads/react",
      { botId: "bot-1", messageId: "message-1", reaction: "👍", clientNonce: "fixture" },
    ],
    [
      "threads/answer",
      { botId: "bot-1", runId: "run-1", messageId: "message-1", answer: "Cannot answer" },
    ],
    ["threads/clear", { botId: "bot-1" }],
    ["threads/stop", { botId: "bot-1" }],
    ["threads/followUp", { botId: "bot-1", text: "Cannot run" }],
    ["computer/boot", { botId: "bot-1" }],
  ])("%s still rejects an archived bot", async (proc, input) => {
    const { call, findBot } = fixture();
    expect((await call(proc as string, input)).status).toBe(500);
    expect(findBot).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ archivedAt: null }) }),
    );
  });
});
