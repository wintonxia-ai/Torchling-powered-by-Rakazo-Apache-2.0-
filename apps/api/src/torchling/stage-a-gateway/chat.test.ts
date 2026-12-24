import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Actor } from "@rakazo/contracts";
import type { ReadonlyRegistration } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { readOperation, registerOperation, runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import { sendAsUser } from "../../threads/thread-send.js";
import { resolveThreadTarget } from "../../threads/thread-target.js";
import { installChat, localChat } from "./chat.js";
import { authorizedHistory } from "./harness-envelope.js";
import { RuntimeReplies } from "./replies.js";
import { developmentOrigin, loopbackRequest } from "./runtime.js";

const actor = { spaceId: "space", userId: "user" },
  target = { botId: "bot", threadId: "thread" };
const profile = {
  deviceId: "dev",
  agentId: "codex",
  modelId: "model",
  reasoningEffort: "medium",
  permissionMode: "read_only",
};
function setup(
  bound = true,
  online = true,
  real?: { prisma: PrismaClient; actor: typeof actor; target: typeof target },
  agentId = "codex",
) {
  const selected = { ...profile, agentId };
  const bindingId = randomUUID();
  const owner = real?.actor ?? actor;
  let saved: unknown[] = [];
  const db = {
    query: async (query: string, args: unknown[] = []) => {
      if (query.includes("INSERT INTO torchling_governance.a_local_run")) saved = args;
      const rows = query.includes("FROM public.bots")
        ? [real?.target ?? target]
        : (query.includes("device_binding_events") ||
              query.includes("FROM torchling_governance.bot_device_binding")) &&
            bound
          ? [{ id: bindingId, device_id: "dev", version: "1" }]
          : query.includes("a_bot_harness_profiles")
            ? [{ ...selected, profile_digest: runtimeDigest(selected) }]
            : [];
      return {
        rows,
        rowCount: query.includes("pg_roles") || query.includes("public.session") ? 1 : rows.length,
      };
    },
    release: vi.fn(),
  };
  const attempt = vi.fn(),
    runId = randomUUID();
  const tx = {
    run: { findFirst: async () => ({ taskId: "task" }), updateMany: async () => ({ count: 1 }) },
    attempt: { create: attempt },
    task: { update: vi.fn() },
  };
  const peer = { connectionId: "conn", userId: owner.userId, scope: { orgId: "org" } };
  const deliver = vi.fn();
  const replies = new RuntimeReplies(() => ({ peer, gateway: { deliver } }) as never);
  const prisma = { run: { findFirst: vi.fn(async () => ({ id: runId })) } };
  const execute = vi.fn(async (input: ReadonlyRegistration) => {
    await registerOperation(db as never, input);
    expect(saved[12]).toBe(agentId);
    const load = async (engine: string) =>
      readOperation(
        {
          query: async () => ({
            rows: [
              {
                engine_ref: engine,
                command_id: saved[7],
                binding_id: saved[8],
                binding_revision: saved[9],
                installation_id: saved[10],
                account_ref: saved[11],
                workspace_ref: saved[13],
                session_ref: saved[15],
                checkpoint_ref: saved[16],
              },
            ],
          }),
        } as never,
        input.scope,
        input.dispatch.runId,
      );
    expect((await load(agentId)).profile).toEqual(selected);
    await expect(load("foreign")).rejects.toThrow("invalid authority");
    const f = input.dispatch,
      runId = f.runId;
    const frame = {
      v: 1 as const,
      runId,
      commandId: f.commandId,
      fence: f.lease.fence,
      connectionId: "conn",
      deviceId: "dev",
    };
    const say = { ...frame, kind: "reply_delta" as const, itemId: "msg", text: "本地" };
    expect(() => replies.update({ ...say, commandId: "wrong" })).toThrow();
    replies.update(say);
    for (const subagentId of ["a", "b"]) {
      replies.update({
        ...frame,
        kind: "subagent_spawn",
        subagentId,
        name: "child",
        task: "work",
        canCancel: true,
      });
    }
    await expect(replies.cancel("wrong", owner.spaceId, runId, "a")).rejects.toThrow();
    await replies.cancel(owner.userId, owner.spaceId, runId, "a");
    await expect(replies.cancel(owner.userId, owner.spaceId, runId, "a")).rejects.toThrow();
    replies.update({
      ...frame,
      kind: "subagent_state",
      subagentId: "a",
      status: "stopped",
      canCancel: false,
    });
    replies.update({ ...say, text: "回复" });
    replies.finish(runId, true);
    return true;
  });
  const operations = {
    policy: async () => ({ policyEpoch: "1", policyDigest: "e".repeat(64) }),
    replies,
    execute,
    delivery: { revoke: vi.fn() },
    chatRoute: (_device: string, _bot: string, id: string) =>
      online && id === agentId
        ? {
            peer,
            agent: {
              agentId,
              supportedPermissionModes: ["read_only"],
              models: [{ modelId: "model", supportedReasoningEfforts: ["medium"] }],
            },
            rootRef: "a".repeat(64),
            workId: randomUUID(),
            version: "3.0.7",
          }
        : undefined,
  };
  installChat(
    real?.prisma ?? (prisma as never),
    {
      orgId: "org",
      nativeDb: { connect: async () => db } as never,
      directory: { connect: async () => db } as never,
      operations: operations as never,
      harness: { pool: {} as never, env: { STAGE_A_RUNTIME_LEGACY_READONLY: "1" } },
    },
    new AbortController().signal,
  );
  const events = {
    sendUserMessage: vi.fn(
      async (input: { claim: (tx: unknown, ids: unknown) => Promise<boolean> }) => {
        if (!(await input.claim(tx, { messageId: "message", runId }))) throw Error("not claimed");
        return { taskId: "task", runId, seq: 1 };
      },
    ),
    append: vi.fn(),
    finalizeRun: vi.fn(),
  };
  const send = (session = "web") =>
    localChat(
      { prisma, events } as never,
      actor as never,
      target,
      { text: "hello", clientNonce: "nonce" } as never,
      session,
    );
  return { send, events, attempt, execute, deliver, runId, prisma };
}
it("claims a bound chat, validates the registration, fences deltas and stops one child", async () => {
  const { send, events, attempt, execute, deliver, runId } = setup();
  expect((await send())?.runId).toBe(runId);
  await vi.waitFor(() => expect(events.finalizeRun).toHaveBeenCalled());
  expect(execute).toHaveBeenCalledOnce();
  expect(events.sendUserMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      modelPin: expect.objectContaining({ modelProvider: "local-runtime" }),
    }),
  );
  expect(attempt).toHaveBeenCalledOnce();
  expect(deliver).toHaveBeenCalledOnce();
  expect(deliver).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "cancel_subagent", subagentId: "a", runId }),
  );
  expect(events.append).toHaveBeenCalledWith(
    expect.objectContaining({ type: "thread.progress", payload: { delta: "本地" } }),
  );
  expect(events.finalizeRun).toHaveBeenCalledWith(
    expect.objectContaining({
      outcome: "completed",
      blocks: [
        expect.objectContaining({ kind: "subagent", result: expect.stringContaining("stopped") }),
        { kind: "text", text: "本地回复" },
      ],
    }),
  );
});
it("preserves unbound routing and fails closed with offline, unauthenticated and stale runs", async () => {
  expect(await setup(false).send()).toBeUndefined();
  const offline = setup(true, false);
  await expect(offline.send()).rejects.toThrow();
  expect(offline.events.sendUserMessage).not.toHaveBeenCalled();
  await expect(setup().send("")).rejects.toThrow();
  const stale = setup();
  stale.prisma.run.findFirst.mockResolvedValueOnce(null as never);
  await stale.send();
  expect(stale.execute).not.toHaveBeenCalled();
});
it("requires an exact direct loopback peer on an explicitly enabled development boot", () => {
  const origin = "http://127.0.0.1:53134";
  const env = { WEB_ORIGIN: origin, STAGE_A_RUNTIME_LOOPBACK: "1", API_HOST: "127.0.0.1" };
  const check = (profile = "development", extra = {}) =>
    developmentOrigin({ profile, env: { ...env, ...extra } } as never);
  expect(check()).toBe(origin);
  expect(check("production")).toBeUndefined();
  for (const x of [
    { NODE_ENV: "production" },
    { STAGE_A_RUNTIME_LOOPBACK: "0" },
    { API_HOST: "0.0.0.0" },
    { WEB_ORIGIN: "http://localhost:53134" },
  ])
    expect(check("development", x)).toBeUndefined();
  const valid = (remoteAddress = "127.0.0.1", headers = {}) =>
    loopbackRequest(
      {
        socket: { localAddress: "127.0.0.1", remoteAddress },
        headers: { host: "127.0.0.1:53134", ...headers },
      } as IncomingMessage,
      origin,
    );
  expect(valid()).toBe(true);
  expect(valid("10.0.0.1")).toBe(false);
  expect(valid(undefined, { forwarded: "host=elsewhere" })).toBe(false);
});

it.runIf(process.env.VERIFY_DATABASE === "1" && !!process.env.DATABASE_URL)(
  "routes a real thread send once and persists the final message in PostgreSQL",
  async () => {
    const db = createDb(process.env.DATABASE_URL ?? "");
    const { prisma } = db;
    const system = asSystem(prisma);
    try {
      const { spaceId, userId, botId } = await runAsSystem("runtime test", () =>
        provisionMessagingIdentity(prisma, { provider: "test", address: `local-${randomUUID()}` }),
      );
      const user = { spaceId, userId } as Actor;
      try {
        await runAsTenant({ userId, spaceId }, async () => {
          const thread = await resolveThreadTarget(prisma, user, { botId });
          const { execute } = setup(true, true, {
            prisma,
            actor: user,
            target: { threadId: thread.threadId, botId },
          });
          const events = createThreadEvents(prisma),
            enqueue = vi.fn();
          const deps = { prisma, events, jobs: { enqueue } } as never;
          const input = { botId, clientNonce: randomUUID(), text: "hello" } as never;
          const sent = await sendAsUser(deps, user, input, undefined, undefined, undefined, "web");
          expect(sent.runId).toBeTruthy();
          await vi.waitFor(
            async () => {
              const saved = await prisma.run.findFirst({
                where: { id: sent.runId ?? "", spaceId },
              });
              expect(saved?.status).toBe("completed");
            },
            { timeout: 5000 },
          );
          const rows = await prisma.message.findMany({
            where: { threadId: thread.threadId, role: "bot", runId: sent.runId },
          });
          expect(rows).toHaveLength(1);
          expect(rows[0]?.blocks).toContainEqual({ kind: "text", text: "本地回复" });
          const scope = {
            spaceId,
            userId,
            botId,
            channel: "native" as const,
            orgId: "org",
            threadId: thread.threadId,
          };
          const recent = await authorizedHistory(prisma, scope);
          expect(recent.map((x) => x.fragments[0]?.body)).toEqual(["hello", "本地回复"]);
          await expect(
            authorizedHistory(prisma, { ...scope, threadId: randomUUID() }),
          ).rejects.toThrow("history");
          await sendAsUser(deps, user, input, undefined, undefined, undefined, "web");
          expect(execute).toHaveBeenCalledOnce();
          expect(enqueue).not.toHaveBeenCalled();
        });
      } finally {
        await system.messagingIdentity.deleteMany({ where: { userId } });
        await system.chatGroup.deleteMany({ where: { userId } });
        await system.organization.deleteMany({ where: { id: spaceId } });
        await system.user.deleteMany({ where: { id: userId } });
      }
    } finally {
      await prisma.$disconnect();
      await db.pool.end();
    }
  },
  20000,
);

it.each(["cursor", "xiaomi", "dsh"])(
  "registers and sends only the bound %s profile",
  async (agentId) => {
    const { send, execute } = setup(true, true, undefined, agentId);
    await send();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    expect(execute.mock.calls[0]?.[0].dispatch.profile?.agentId).toBe(agentId);
  },
);

it("does not reroute the last full access profile on loss of the binding pool", async () => {
  const db = {
    query: vi.fn(async () => ({
      rows: [{ unbound: false }] as { unbound: boolean }[],
    })),
    release: vi.fn(),
  };
  const deps = { prisma: {} as PrismaClient, events: {} as never };
  installChat(
    deps.prisma,
    { orgId: "org", profileDb: { connect: async () => db } as never },
    new AbortController().signal,
  );
  const send = () =>
    localChat(deps, actor as Actor, target, { text: "hello", clientNonce: "test" } as never, "sid");
  await expect(send()).rejects.toThrow("无法核实本机绑定");
  expect(db.query.mock.calls.flat().join(" ")).toContain("a_bot_harness_profiles");
  db.query.mockResolvedValue({ rows: [] });
  await expect(send()).rejects.toThrow("无法核实本机绑定");
  db.query.mockResolvedValue({ rows: [{ unbound: true }] });
  expect(await send()).toBeUndefined();
  db.query.mockRejectedValueOnce(Error("unavailable"));
  await expect(send()).rejects.toThrow("无法核实本机绑定");
});
