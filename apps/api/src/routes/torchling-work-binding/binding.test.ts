import { randomUUID } from "node:crypto";
import { os } from "@orpc/server";
import { workBindingOrg } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { Pool, Prisma, PrismaClient } from "@rakazo/db";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { mountRpcRoute } from "../../http/rpc-route.js";
import type { ThreadTarget } from "../../threads/thread-target.js";
import { sendThreadMessage } from "../../threads/thread-target.js";
import { hash } from "../torchling-work/model.js";
import { lockWorkSend } from "./consume.js";
import { mountTorchlingWorkBinding, torchlingWorkCompletion } from "./index.js";
import { botWorkDeliveryEnabled } from "./switch.js";
import { manualSend, sessionDigest, takeTicket, ticketHeader } from "./ticket.js";

const origin = "https://app.example.test";
const org = "org-a";
const sessionId = "session-a";
const actor = {
  spaceId: "space-a",
  userId: "member-a",
  email: "a@example.test",
  isDeploymentOwner: false,
} satisfies Actor;
const workId = randomUUID();
const ticketPath = `/api/torchling/work/${workId}/binding-ticket`;
const target = { kind: "bot", threadId: "thread-a", botId: "bot-a" } as ThreadTarget;
const send = { clientNonce: randomUUID(), text: "Review this draft" };
const confirm = {
  ...send,
  expectedRevision: 4,
  confirm: true,
  leadBotId: "bot-a",
  threadId: target.threadId,
  groupId: null,
};
const headers = {
  cookie: "test=offline",
  origin,
  "content-type": "application/json",
  "x-rakazo-space-id": actor.spaceId,
};

function enable() {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "1");
  vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "1");
}

function issuer(loggedIn = true, allowed = true) {
  const app = new Hono();
  const query = vi.fn(async (_sql: string, _values: unknown[]) => {
    expect(currentDbContext()).toEqual({
      kind: "tenant",
      spaceId: actor.spaceId,
      userId: actor.userId,
    });
    return { rows: allowed ? [{ expires_at: new Date(300000) }] : [] };
  });
  const login = vi.fn(async () => (loggedIn ? { actor, sessionId } : null));
  mountTorchlingWorkBinding(app, { query } as unknown as Pool, origin, {} as PrismaClient, login);
  const issue = (body: unknown = confirm, extra: Record<string, string> = {}) =>
    app.request(ticketPath, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    });
  return { query, issue, login };
}

function request(ticket: string, path = "/rpc/threads/send") {
  return new Request(origin + path, {
    method: "POST",
    headers: { ...headers, [ticketHeader]: ticket },
  });
}

describe("human work binding", () => {
  it("reads the master switch as off unless the deployment sets exactly one", () => {
    expect(botWorkDeliveryEnabled({})).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "" })).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "0" })).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "true" })).toBe(false);
    expect(botWorkDeliveryEnabled({ TORCHLING_BOT_WORK_DELIVERY: "1" })).toBe(true);
  });
  it("refuses the ticket, its consumption and the callback while the master switch is off", async () => {
    enable();
    vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", undefined);
    const { issue, query, login } = issuer();
    expect((await issue()).status).toBe(403);
    expect(login).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    const completion = torchlingWorkCompletion({} as Pool, {} as PrismaClient);
    expect(completion).toBeTypeOf("function");
    await expect(
      completion!({
        runId: "run-a",
        taskId: "task-a",
        spaceId: actor.spaceId,
        threadId: "thread-a",
        botId: "bot-a",
        attemptId: "attempt-a",
        leaseFence: 1,
      }),
    ).rejects.toMatchObject({ code: "BOT_WORK_DELIVERY_DISABLED" });
    expect(takeTicket(request("a".repeat(43)), origin)).toBeNull();
    const bind = vi.fn();
    await expect(
      runAsTenant(actor, () =>
        lockWorkSend(
          { $queryRaw: bind } as unknown as Prisma.TransactionClient,
          actor,
          target,
          send,
          "digest",
          ["bot-a"],
          0,
        ),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(bind).not.toHaveBeenCalled();
  });
  it("keeps both switches and the company mandatory and does no work when off", async () => {
    enable();
    vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", undefined);
    const { issue, query, login } = issuer();
    expect((await issue()).status).toBe(404);
    expect(login).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(torchlingWorkCompletion({} as Pool, {} as PrismaClient)).toBeUndefined();
    expect(takeTicket(new Request(origin), origin)).toBeUndefined();
    expect(takeTicket(request("a".repeat(43)), origin)).toBeNull();
    enable();
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "");
    expect(workBindingOrg()).toBeUndefined();
    enable();
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
    expect(workBindingOrg()).toBeUndefined();
    enable();
    vi.stubEnv("NODE_ENV", "production");
    expect(workBindingOrg()).toBeUndefined();
  });
  it("issues a no-store ticket only as a session-bound digest with the exact confirmation", async () => {
    enable();
    const { issue, query } = issuer();
    const response = await issue();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { ticket, expiresAt } = await response.json();
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt).toBe(new Date(300000).toISOString());
    const incoming = request(ticket);
    const digest = takeTicket(incoming, origin)!;
    expect(incoming.headers.has(ticketHeader)).toBe(false);
    const values = query.mock.calls[0]![1];
    expect(values.slice(1, 12)).toEqual([
      sessionDigest(digest, sessionId),
      org,
      actor.spaceId,
      actor.userId,
      workId,
      4,
      "bot-a",
      target.threadId,
      null,
      send.clientNonce,
      hash(send.text),
    ]);
    expect(sessionDigest(digest, "different-session")).not.toBe(values[1]);
    for (const secret of [ticket, send.text, sessionId])
      expect(JSON.stringify(query.mock.calls)).not.toContain(secret);
  });
  it("passes a session-bound digest through the real RPC entry point without passing the credential to auth", async () => {
    enable();
    const app = new Hono();
    const received = vi.fn();
    const sendProcedure = os
      .$context<{ workTicketDigest?: string }>()
      .handler(({ context, input }) => {
        received(context.workTicketDigest, input);
        return { ok: true };
      });
    const session = vi.fn(async (req: Request) => {
      expect(req.headers.has(ticketHeader)).toBe(false);
      return { actor, sessionId };
    });
    mountRpcRoute(app, { threads: { send: sendProcedure } } as never, session, {
      webOrigin: origin,
      apiUrl: origin,
      authUrl: origin,
      maxUploadSizeBytes: 1024,
    });
    const call = (extra: Record<string, string>) =>
      app.request("/rpc/threads/send", {
        method: "POST",
        headers: { ...headers, ...extra },
        body: JSON.stringify({ json: send }),
      });
    const ticket = "x".repeat(43);
    const authorized = await call({ [ticketHeader]: ticket });
    expect(authorized.status).toBe(200);
    expect(received).toHaveBeenCalledExactlyOnceWith(sessionDigest(hash(ticket), sessionId), send);
    expect((await call({ [ticketHeader]: ticket, "x-rakazo-space-id": "wrong" })).status).toBe(403);
    vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "0");
    expect((await call({ [ticketHeader]: ticket })).status).toBe(403);
    expect(received).toHaveBeenCalledTimes(1);
    expect((await call({})).status).toBe(200);
    expect(received).toHaveBeenLastCalledWith(undefined, send);
  });
  it("requires trusted interactive login and origin before any ticket write", async () => {
    enable();
    const { issue, query } = issuer();
    expect((await issuer(false).issue()).status).toBe(401);
    const attempts: Record<string, string>[] = [
      { origin: "https://other.example.test" },
      { "x-api-key": "fake" },
      { "x-bot-token": "fake" },
      { authorization: "Bearer fake" },
      { "x-rakazo-space-id": "another" },
    ];
    for (const extra of attempts) {
      expect((await issue(confirm, extra)).status).toBe(403);
    }
    expect(query).not.toHaveBeenCalled();
  });
  it("rejects managed sources, identity injection and missing confirmation", async () => {
    enable();
    const { issue, query } = issuer();
    for (const override of [
      { confirm: false },
      { threadId: "tlt_1" },
      { groupId: "tlg_2" },
      { runId: "old" },
      { userId: "different" },
    ]) {
      expect((await issue({ ...confirm, ...override })).status).toBe(400);
    }
    expect(query).not.toHaveBeenCalled();
  });
  it("does not return a credential for a missing current assignment or a reused nonce", async () => {
    enable();
    const response = await issuer(true, false).issue();
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty("ticket");
  });
  it("accepts only a standalone text send to a single recipient through the ordinary RPC", () => {
    enable();
    expect(takeTicket(request("a".repeat(43), "/rpc/threads/sendWithRoutines"), origin)).toBeNull();
    expect(takeTicket(request("a".repeat(43), "/rpc/threads/send?q=1"), origin)).toBeNull();
    expect(takeTicket(request("invalid"), origin)).toBeNull();
    expect(manualSend.safeParse({ ...send, groupId: "group", mentions: ["bot-a"] }).success).toBe(
      true,
    );
    expect(
      manualSend.safeParse({ ...send, groupId: "group", mentions: ["bot-a", "bot-b"] }).success,
    ).toBe(false);
    expect(manualSend.safeParse({ ...send, botId: "bot-a", artifactIds: ["x"] }).success).toBe(
      false,
    );
    expect(manualSend.safeParse({ ...send, botId: "bot-a", text: "stop" }).success).toBe(false);
  });
});

// In-memory transaction boundary. No database, job publisher or model is started.
function nativeSend(
  opts: {
    group?: boolean;
    busy?: boolean;
    eventFailure?: boolean;
    unavailable?: boolean;
    expiredAtWrite?: boolean;
  } = {},
) {
  enable();
  const digest = hash("ticket-digest");
  const id = randomUUID();
  const group = {
    kind: "group",
    groupId: "group-a",
    threadId: "thread-a",
    memberBotIds: ["bot-a", "bot-b"],
    members: [],
    groupName: "Group",
  } satisfies ThreadTarget;
  const actual = opts.group ? group : target;
  const input = opts.group ? { ...send, mentions: ["bot-a"] } : send;
  let committed = false;
  let pending = false;
  const tx = {
    $queryRaw: vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (!Array.isArray(sql) || !sql.join("").includes("work_binding_tickets"))
        return [{ id: "group-a" }];
      expect(values.slice(1)).toEqual([
        digest,
        org,
        actor.spaceId,
        actor.userId,
        "bot-a",
        target.threadId,
        opts.group ? group.groupId : null,
        send.clientNonce,
        hash(send.text),
      ]);
      return opts.unavailable || committed ? [] : [{ id }];
    }),
    $executeRaw: vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (!Array.isArray(sql) || !sql.join("").includes("work_run_bindings")) return 0;
      expect(values).toEqual(["run-new", "task-new", "message-new", id, digest, id, "message-new"]);
      if (opts.expiredAtWrite) return 0;
      pending = true;
      return 1;
    }),
    space: { findUnique: vi.fn().mockResolvedValue(null) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    spaceMember: { count: vi.fn().mockResolvedValue(1) },
    thread: { update: vi.fn().mockResolvedValue({ nextMessageSeq: 1, nextEventSeq: 1 }) },
    message: {
      create: vi.fn().mockResolvedValue({ id: "message-new", seq: 1, blocks: [] }),
      update: vi.fn(),
    },
    task: { create: vi.fn().mockResolvedValue({ id: "task-new" }) },
    run: {
      findMany: vi
        .fn()
        .mockResolvedValue(opts.busy ? [{ id: "old", status: "waiting_input" }] : []),
      findUnique: vi.fn().mockResolvedValue({ status: "queued", startedAt: null }),
      create: vi.fn().mockResolvedValue({
        id: "run-new",
        taskId: "task-new",
        botId: "bot-a",
        userId: actor.userId,
        status: "queued",
      }),
    },
    chatGroup: {
      findFirst: vi.fn().mockResolvedValue({
        members: group.memberBotIds.map((id) => ({ bot: { id, name: id } })),
      }),
      update: vi.fn(),
    },
    event: {
      create: vi.fn(async () => {
        expect(pending).toBe(true);
        if (opts.eventFailure) throw new Error("event unavailable");
        return { id: "event", seq: 1, createdAt: new Date() };
      }),
    },
  };
  const replay = vi.fn();
  const prisma = {
    message: { findUnique: replay },
    $transaction: async (work: (value: typeof tx) => Promise<unknown>) => {
      try {
        const result = await work(tx);
        committed = pending;
        return result;
      } finally {
        pending = false;
      }
    },
  } as unknown as PrismaClient;
  const enqueue = vi.fn();
  const run = () =>
    runAsTenant(actor, () =>
      sendThreadMessage(
        {
          prisma,
          events: { notify: vi.fn() } as never,
          jobs: { enqueue } as never,
          sandbox: {} as never,
        },
        actor,
        actual,
        input,
        undefined,
        undefined,
        digest,
      ),
    );
  return { tx, replay, run, enqueue, committed: () => committed, digest };
}

describe("ticket in the native transaction", () => {
  it("binds only the newly created run, never a cached receipt, and leaves no credential in side effects", async () => {
    const f = nativeSend();
    expect(await f.run()).toMatchObject({ runIds: ["run-new"] });
    expect(f.committed()).toBe(true);
    await expect(f.run()).rejects.toMatchObject({ status: 409 });
    expect(f.replay).not.toHaveBeenCalled();
    expect(f.tx.run.create).toHaveBeenCalledTimes(1);
    for (const op of [
      f.tx.message.create,
      f.tx.task.create,
      f.tx.run.create,
      f.tx.event.create,
      f.enqueue,
    ])
      expect(JSON.stringify(op.mock.calls)).not.toContain(f.digest);
  });
  it("matches the single named native group member", async () => {
    const f = nativeSend({ group: true });
    expect(await f.run()).toMatchObject({ runId: "run-new" });
    expect(f.committed()).toBe(true);
  });
  it("rolls back a binding alongside the message on event failure without replay or wake", async () => {
    const f = nativeSend({ eventFailure: true });
    await expect(f.run()).rejects.toThrow("event unavailable");
    expect(f.committed()).toBe(false);
    expect(f.replay).not.toHaveBeenCalled();
    expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("rejects an expired or concurrently consumed ticket even if the read was valid", async () => {
    const f = nativeSend({ expiredAtWrite: true });
    await expect(f.run()).rejects.toMatchObject({ status: 409 });
    expect(f.tx.event.create).not.toHaveBeenCalled();
    expect(f.committed()).toBe(false);
    expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("never steers a waiting run or sends after an eligibility miss", async () => {
    for (const f of [nativeSend({ busy: true }), nativeSend({ unavailable: true })]) {
      await expect(f.run()).rejects.toMatchObject({ status: 409 });
      expect(f.tx.message.create).not.toHaveBeenCalled();
      expect(f.replay).not.toHaveBeenCalled();
    }
  });
  it("refuses cross-tenant calls and extra recipients before any binding query", async () => {
    enable();
    const query = vi.fn();
    const attempt = (targets: string[]) =>
      lockWorkSend(
        { $queryRaw: query } as unknown as Prisma.TransactionClient,
        actor,
        target,
        send,
        "x",
        targets,
        0,
      );
    await expect(
      runAsTenant({ ...actor, spaceId: "other" }, () => attempt(["bot-a"])),
    ).rejects.toMatchObject({ status: 403 });
    await expect(runAsTenant(actor, () => attempt(["bot-a", "bot-b"]))).rejects.toMatchObject({
      status: 409,
    });
    expect(query).not.toHaveBeenCalled();
  });
  it("binds the session, target, nonce and exact text and rejects concurrent double consumption", async () => {
    enable();
    const issuerApp = issuer();
    const { ticket } = await (await issuerApp.issue()).json();
    const params = issuerApp.query.mock.calls[0]![1];
    const digest = takeTicket(request(ticket), origin)!;
    let consumed = false;
    const tx = {
      $queryRaw: async (_sql: TemplateStringsArray, ...args: unknown[]) => {
        const same = args
          .slice(1)
          .every((value, i) => value === params[[1, 2, 3, 4, 7, 8, 9, 10, 11][i]!]);
        return same && !consumed ? [{ id: params[0] }] : [];
      },
      $executeRaw: async () => {
        if (consumed) return 0;
        consumed = true;
        return 1;
      },
    } as unknown as Prisma.TransactionClient;
    const prepare = (data = send, session = sessionId, botId = "bot-a") =>
      runAsTenant(actor, () =>
        lockWorkSend(
          tx,
          actor,
          { kind: "bot", botId, threadId: "thread-a" },
          data,
          sessionDigest(digest, session),
          [botId],
          0,
        ),
      );
    await expect(prepare({ ...send, text: `${send.text}!` })).rejects.toMatchObject({
      status: 409,
    });
    await expect(prepare({ ...send, clientNonce: randomUUID() })).rejects.toMatchObject({
      status: 409,
    });
    await expect(prepare(send, "different-session")).rejects.toMatchObject({ status: 409 });
    await expect(prepare(send, sessionId, "other-bot")).rejects.toMatchObject({ status: 409 });
    const [a, b] = await Promise.all([prepare(), prepare()]);
    const results = await Promise.allSettled([
      a("m1", { id: "r1", taskId: "k1" }),
      b("m2", { id: "r2", taskId: "k2" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});
