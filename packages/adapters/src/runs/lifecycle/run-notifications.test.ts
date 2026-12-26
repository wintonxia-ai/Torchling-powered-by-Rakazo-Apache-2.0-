import type { NotificationMessage } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import * as proactive from "../../proactive/proactive-gate.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { notifyMemberMessage, notifyRun } from "./run-notifications.js";

vi.mock("../../notifications/notification-identity.js", () => ({
  notificationIdentity: async () => undefined,
}));
// Each person's own unread count: Ada has 2 unread chats, Bea 5.
const snoozing = vi.hoisted(() => new Set<string>());
vi.mock("@rakazo/db", () => ({
  companyWorkspaceOrg: () =>
    process.env.TORCHLING_ISOLATED_DRAFTS === "1"
      ? process.env.TORCHLING_COMPANY_WORKSPACE_ORG
      : undefined,
  runAsSystem: async (_: string, run: () => Promise<unknown>) => run(),
  storedMessageBlocks: (message: { blocks: unknown[] }) => message.blocks,
  STRATEGIC_INITIATIVE_NONCE_PREFIX: "strategic-initiative",
  countUnreadInboxChats: async (_: unknown, { userId }: { userId: string }) =>
    userId === "user-1" ? 2 : 5,
  membersSnoozing: async (_: unknown, _threadId: string, userIds: string[]) =>
    new Set(userIds.filter((userId) => snoozing.has(userId))),
}));

const run = {
  spaceId: "space-1",
  userId: "user-1",
  botId: "bot-1",
  threadId: "thread-1",
  trigger: "user",
};

const message: NotificationMessage = {
  kind: "completion",
  title: "Scout finished",
  body: "The report is ready.",
  botId: "bot-1",
  threadId: "thread-1",
  runId: "run-1",
};

function deps({
  notifyOnFinish = true,
  groupId = null as string | null,
  publish = vi.fn(async () => undefined),
  members = ["user-1"],
  isHome = true,
} = {}) {
  const send = vi.fn(async () => undefined);
  const value = {
    prisma: {
      spaceMember: {
        findMany: async ({ where }: { where: { spaceId: string } }) =>
          where.spaceId === "space-1" ? members.map((userId) => ({ userId })) : [],
      },
      thread: {
        findFirst: async () => ({
          bot: { id: "bot-1", name: "Scout", color: "#000000", avatarSet: "", notifyOnFinish },
          group: null,
          groupId,
        }),
      },
      user: { findUnique: async () => ({ name: "Ada" }) },
      routine: { findUnique: async () => null },
      run: {
        findFirst: async () => ({
          bot: { id: "bot-1", name: "Scout", color: "#000000", avatarSet: "", notifyOnFinish },
          thread: { groupId, isHome, userId: "user-1" },
        }),
      },
    },
    events: { publishChatAlert: publish },
    notifications: { send },
  } as unknown as ExecutorDeps;
  return { value, publish, send };
}

describe("notifyRun chat alerts", () => {
  it("publishes the alert for open apps alongside the push", async () => {
    const { value, publish, send } = deps();
    await notifyRun(value, run, message);
    expect(publish).toHaveBeenCalledWith("user-1", {
      kind: "completion",
      title: "Scout finished",
      body: "The report is ready.",
      spaceId: "space-1",
      botId: "bot-1",
      threadId: "thread-1",
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("names the group a bot's alert came from", async () => {
    const { value, publish } = deps({ notifyOnFinish: false, groupId: "group-1" });
    await notifyRun(value, run, message);
    expect(publish).toHaveBeenCalledWith("user-1", expect.objectContaining({ groupId: "group-1" }));
  });

  it("publishes nothing for a muted chat", async () => {
    const { value, publish, send } = deps({ notifyOnFinish: false });
    await notifyRun(value, run, message);
    expect(publish).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("never holds up or blocks the push", async () => {
    const { value, send } = deps({ publish: vi.fn(() => new Promise<undefined>(() => {})) });
    await notifyRun(value, run, message);
    expect(send).toHaveBeenCalledOnce();
    const failing = deps({ publish: vi.fn(async () => Promise.reject(new Error("down"))) });
    await notifyRun(failing.value, run, message);
    expect(failing.send).toHaveBeenCalledOnce();
  });

  it("still pushes where open apps have no alert publisher", async () => {
    const { value, send } = deps();
    delete (value.events as { publishChatAlert?: unknown }).publishChatAlert;
    await notifyRun(value, run, message);
    expect(send).toHaveBeenCalledOnce();
  });

  it("publishes even where phones have no push provider", async () => {
    const { value, publish } = deps();
    delete (value as { notifications?: unknown }).notifications;
    await notifyRun(value, run, message);
    expect(publish).toHaveBeenCalledOnce();
  });
});

// Ada (user-1) and Bea (user-2) share space-1; nobody else is in it.
describe("notifications in a shared Space", () => {
  const shared = ["user-1", "user-2"];
  const recipients = (send: ReturnType<typeof deps>["send"]) =>
    send.mock.calls
      .map((call) => (call as unknown[])[1] as { userId: string })
      .map((c) => c.userId);

  it("tells everyone about a reply, each with their own unread count", async () => {
    const { value, publish, send } = deps({ members: shared });
    await notifyRun(value, run, message);
    expect(recipients(send).sort()).toEqual(["user-1", "user-2"]);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ badge: 2 }),
      expect.objectContaining({ userId: "user-1" }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ badge: 5 }),
      expect.objectContaining({ userId: "user-2" }),
    );
    expect(publish.mock.calls.map((call) => (call as unknown[])[0]).sort()).toEqual([
      "user-1",
      "user-2",
    ]);
  });

  it("keeps a private topic preview with its owner even in a shared Space", async () => {
    const { value, publish, send } = deps({ members: shared, isHome: false });
    await notifyRun(value, run, message);
    expect(recipients(send)).toEqual(["user-1"]);
    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith("user-1", expect.anything());
  });

  it("reaches every member of a larger Space, a few at a time", async () => {
    const many = Array.from({ length: 12 }, (_, index) => `user-${index + 1}`);
    const { value, send } = deps({ members: many });
    await notifyRun(value, run, message);
    expect(recipients(send).sort()).toEqual([...many].sort());
  });

  it("keeps a reply to another bot with the person whose run it is", async () => {
    const { value, send } = deps({ members: shared });
    await notifyRun(value, { ...run, trigger: "bot_message" }, message);
    expect(recipients(send)).toEqual(["user-1"]);
  });

  it("holds a reply for whoever snoozed the chat, but still asks its owner to answer", async () => {
    snoozing.add("user-1");
    try {
      const { value, publish, send } = deps({ members: shared });
      await notifyRun(value, run, message);
      expect(recipients(send)).toEqual(["user-2"]);
      expect(publish.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["user-2"]);

      const help = deps({ members: shared });
      await notifyRun(help.value, run, { ...message, kind: "help" });
      expect(recipients(help.send)).toEqual(["user-1"]);
    } finally {
      snoozing.clear();
    }
  });

  it("asks only the person whose run it is to answer, take over, or fix a failure", async () => {
    for (const kind of ["help", "takeover", "failure"] as const) {
      const { value, publish, send } = deps({ members: shared });
      await notifyRun(value, run, { ...message, kind });
      expect(recipients(send)).toEqual(["user-1"]);
      expect(publish.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["user-1"]);
    }
  });

  it("pushes Ada's message to Bea, never to Ada or someone outside the Space", async () => {
    const { value, publish, send } = deps({ members: shared });
    await notifyMemberMessage(value, {
      spaceId: "space-1",
      threadId: "thread-1",
      authorUserId: "user-1",
      text: "Can you plan dinner for Saturday?",
    });
    expect(recipients(send)).toEqual(["user-2"]);
    expect(send).toHaveBeenCalledWith(
      {
        kind: "completion",
        title: "Scout",
        body: "Ada: Can you plan dinner for Saturday?",
        botId: "bot-1",
        threadId: "thread-1",
        badge: 5,
      },
      expect.objectContaining({ userId: "user-2", spaceId: "space-1" }),
    );
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(
      "user-2",
      expect.objectContaining({ threadId: "thread-1" }),
    );
  });

  it("sends nothing for a message in a muted chat or a Space of one", async () => {
    const muted = deps({ members: shared, notifyOnFinish: false });
    await notifyMemberMessage(muted.value, {
      spaceId: "space-1",
      threadId: "thread-1",
      authorUserId: "user-1",
      text: "hello",
    });
    const alone = deps();
    await notifyMemberMessage(alone.value, {
      spaceId: "space-1",
      threadId: "thread-1",
      authorUserId: "user-1",
      text: "hello",
    });
    for (const { send, publish } of [muted, alone]) {
      expect(send).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    }
  });
});

describe("company delivery", () => {
  function company(ready: boolean, options: Parameters<typeof deps>[0] = {}) {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const harness = deps(options);
    const tx = {
      $queryRawUnsafe: vi.fn(async (sql: string) => {
        if (sql.includes("to_regclass")) return [{ ready }];
        if (sql.includes("private_source"))
          return [
            { main: "main", private_source: true, timezone: "Asia/Shanghai", home: "space-1" },
          ];
        if (sql.includes("INSERT INTO")) return [{ id: "receipt" }];
        return [];
      }),
      $executeRawUnsafe: vi.fn(async () => 1),
      threadRead: { findUnique: async () => null },
      bot: {
        findFirstOrThrow: async () => ({
          id: "main",
          name: "Assistant",
          color: "#000000",
          avatarSet: "",
        }),
      },
      user: { findUnique: async () => ({ timezone: "Asia/Shanghai" }) },
    };
    Object.assign(harness.value.prisma, {
      $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(tx),
      message: {
        findFirst: async () => ({
          id: "approval",
          blocks: [{ kind: "ask", approvalEffectId: "effect" }],
        }),
      },
    });
    return { ...harness, tx };
  }

  it("keeps approvals actionable and ordinary replies working before installation", async () => {
    const { value, send, publish } = company(false);
    await notifyRun(value, { ...run, trigger: "routine" }, message);
    expect(send).not.toHaveBeenCalled();
    await notifyRun(value, run, message);
    await notifyRun(value, { ...run, id: "approval" }, { ...message, kind: "help" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it("does not silence shared replies for peers during the initiator's quiet hours", async () => {
    const { value, send, publish, tx } = company(true, {
      groupId: "group-1",
      members: [run.userId, "user-2", "user-3"],
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    snoozing.add("user-3");
    try {
      vi.setSystemTime(new Date("2026-01-06T15:00Z"));
      await notifyRun(value, run, message);
      expect(tx.$queryRawUnsafe).not.toHaveBeenCalled();
      expect(publish).toHaveBeenCalledWith(
        "user-2",
        expect.objectContaining({ groupId: "group-1" }),
      );
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: "group-1" }),
        expect.objectContaining({ userId: "user-2" }),
      );
      expect(publish).not.toHaveBeenCalledWith("user-3", expect.anything());
      expect(send).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId: "user-3" }),
      );
    } finally {
      snoozing.clear();
      vi.useRealTimers();
    }
  });

  it("classifies the persisted approval and retains the original action link at night", async () => {
    const { value, send, publish } = company(true);
    const gate = vi.spyOn(proactive, "gateProactiveDelivery");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-06T15:00Z"));
      await notifyRun(value, run, message);
      await notifyRun(value, { ...run, trigger: "routine" }, { ...message, body: "NO_RESPONSE" });
      expect(send).not.toHaveBeenCalled();
      await notifyRun(value, run, { ...message, kind: "help" });
      expect(gate).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ source: "approval_l2" }),
        expect.any(Function),
      );
      expect(publish).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ botId: "main", threadId: run.threadId, kind: "help" }),
        expect.objectContaining({ userId: run.userId }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
