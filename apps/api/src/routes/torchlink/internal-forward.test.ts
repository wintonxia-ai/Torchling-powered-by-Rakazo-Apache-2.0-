import { randomBytes } from "node:crypto";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountTorchLink } from "./index.js";
import { handleInternalForwardToBot } from "./internal-forward.js";

const secret = randomBytes(32).toString("hex");
const origin = "https://work.invalid";
const sessionCookie = { cookie: "test=browser" };

const sourceMailThread = {
  id: "mail-thread-1",
  folder: "inbox",
  unread: false,
  pending: false,
  starred: false,
  labels: [],
  fromName: "外部供应商",
  fromEmail: "vendor@example.invalid",
  participants: ["me@example.invalid", "vendor@example.invalid"],
  timeLabel: "09:30",
  subject: "年度报价单确认",
  snippet: "请查收附件中的 2027 年度报价单。",
  verificationLevel: "E2",
  verifyLabel: "外部",
  botHandling: false,
  botQueuedAutoReplies: 0,
  humanTakenOver: true,
  noticeType: "none",
  noticeText: "",
  messages: [
    {
      id: "m1",
      outgoing: false,
      senderDisplay: "外部供应商",
      senderEmail: "vendor@example.invalid",
      timeLabel: "09:30",
      sentAtIso: "2026-12-25T01:30:00Z",
      bodyText: "请核对 24 个月质保条款与交付周期。",
      attachments: [],
    },
  ],
  securityDetails: {
    atSendTime: "now",
    currentStatus: "ok",
    coverageGap: "",
    inboundDomainCheck: {
      level: "E2",
      spf: "pass",
      dkim: "pass",
      dmarc: "pass",
      summary: "ok",
    },
  },
};

function makePool(
  botRow: { id: string; name: string; threadId: string | null; hasExternalBinding: boolean } | null,
  role: string | null = "member",
) {
  const tx = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM public.bots b")) {
        expect(params).toEqual(["org-a", "space-home", expect.any(String), "user-1"]);
        return { rows: botRow ? [botRow] : [] };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn(async () => tx),
    query: vi.fn(async (sql: string) => {
      if (sql.includes("SELECT m.role, u.email")) {
        return { rows: role ? [{ role, email: "member@example.invalid" }] : [] };
      }
      return { rows: [] };
    }),
  };
  return { pool: pool as unknown as Pool, tx };
}

beforeEach(() => {
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://bff.invalid/");
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", secret);
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("PECR-LOG-001 delivers internal forward to an authorized deputy bot without external mail domain and returns 200", async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    // Must never call any external mail send endpoint.
    expect(url).not.toContain("/mail/actions/send");
    expect(url).not.toContain("/mail/actions/internal-forward");
    expect(url).toBe("https://bff.invalid/api/v1/mail/threads/mail-thread-1");
    expect(init?.method).toBe("GET");
    return Response.json(sourceMailThread);
  });
  vi.stubGlobal("fetch", fetchMock);

  const { pool } = makePool({
    id: "deputy-bot-1",
    name: "财务复核副 Bot",
    threadId: "internal-thread-9",
    hasExternalBinding: false,
  });
  const deliver = vi.fn(async () => ({ threadId: "internal-thread-9", messageId: "msg-1" }));
  const audit = vi.fn(async () => undefined);

  const result = await handleInternalForwardToBot({
    req: new Request(`${origin}/api/v1/torchlink/mail/actions/internal-forward`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        sourceThreadId: "mail-thread-1",
        targetBotId: "deputy-bot-1",
        internalNote: "请协助核对报价条款",
      }),
    }),
    scope: {
      org: "org-a",
      spaceId: "space-home",
      userId: "user-1",
      role: "member",
      email: "member@example.invalid",
    },
    pool,
    deliverInternalThread: deliver,
    recordAudit: audit,
  });

  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({
    hopCount: 1,
    maxHops: 3,
    visitedBotIds: ["deputy-bot-1"],
    externalRecipientsIsolated: true,
    thread: {
      id: "mail-thread-1",
      botId: "deputy-bot-1",
      botName: "财务复核副 Bot",
      internalForwardMeta: {
        isInternalOnly: true,
        sourceThreadId: "mail-thread-1",
        targetBotId: "deputy-bot-1",
        targetBotName: "财务复核副 Bot",
        externalRecipientsStripped: true,
      },
    },
  });
  expect(String(result.body.message)).toContain("财务复核副 Bot");
  expect(deliver).toHaveBeenCalledOnce();
  const deliveredBlocks = (deliver.mock.calls[0] as unknown as [{ blocks: { text: string }[] }])[0]
    .blocks;
  expect(deliveredBlocks[0]?.text).toContain("年度报价单确认");
  expect(deliveredBlocks[0]?.text).toContain("请协助核对报价条款");
  expect(deliveredBlocks[0]?.text).toContain("外部收件人已隔离");
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "mail.internal_forward_bot",
      organizationId: "org-a",
      spaceId: "space-home",
      outcome: "success",
      threadId: "internal-thread-9",
      metadata: expect.objectContaining({
        externalRecipientsIsolated: true,
        delivery: "host_internal_thread",
        externalDomainRequired: false,
      }),
    }),
  );
});

it("PECR-LOG-001 strictly denies cross-enterprise, cross-space, or unauthorized bots with 403 and audit log", async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);

  const { pool } = makePool(null);
  const deliver = vi.fn();
  const audit = vi.fn(async () => undefined);

  const result = await handleInternalForwardToBot({
    req: new Request(`${origin}/api/v1/torchlink/mail/actions/internal-forward`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        sourceThreadId: "mail-thread-1",
        targetBotId: "foreign-org-bot",
        internalNote: "越权转发测试",
      }),
    }),
    scope: {
      org: "org-a",
      spaceId: "space-home",
      userId: "user-1",
      role: "member",
    },
    pool,
    deliverInternalThread: deliver,
    recordAudit: audit,
  });

  expect(result.status).toBe(403);
  expect(result.body.error).toBe("BOT_INTERNAL_FORWARD_FORBIDDEN");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(deliver).not.toHaveBeenCalled();
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "mail.internal_forward_bot",
      outcome: "denied",
      metadata: expect.objectContaining({ reason: "BOT_INTERNAL_FORWARD_FORBIDDEN" }),
    }),
  );
});

it("PECR-LOG-001 strictly rejects smuggled externalRecipients, hop limit overflow, loops, and unauthorized source mail", async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetchMock);
  const { pool } = makePool({
    id: "deputy-bot-1",
    name: "副 Bot",
    threadId: "t-1",
    hasExternalBinding: false,
  });
  const deliver = vi.fn();
  const audit = vi.fn(async () => undefined);
  const scope = { org: "org-a", spaceId: "space-home", userId: "user-1", role: "member" as const };

  // 1. Smuggled external recipient -> 403
  const smuggled = await handleInternalForwardToBot({
    req: new Request(`${origin}/api/v1/torchlink/mail/actions/internal-forward`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        sourceThreadId: "mail-thread-1",
        targetBotId: "deputy-bot-1",
        externalRecipients: ["leak@external.invalid"],
      }),
    }),
    scope,
    pool,
    deliverInternalThread: deliver,
    recordAudit: audit,
  });
  expect(smuggled.status).toBe(403);
  expect(smuggled.body.error).toBe("EXTERNAL_RECIPIENTS_FORBIDDEN");

  // 2. Exceeding 3 hops -> 403
  const overHop = await handleInternalForwardToBot({
    req: new Request(`${origin}/api/v1/torchlink/mail/actions/internal-forward`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        sourceThreadId: "mail-thread-1",
        targetBotId: "deputy-bot-1",
        hopCount: 3,
      }),
    }),
    scope,
    pool,
    deliverInternalThread: deliver,
    recordAudit: audit,
  });
  expect(overHop.status).toBe(403);
  expect(overHop.body.error).toBe("MAX_INTERNAL_HOPS_EXCEEDED");

  // 3. Loop -> 403
  const loop = await handleInternalForwardToBot({
    req: new Request(`${origin}/api/v1/torchlink/mail/actions/internal-forward`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        sourceThreadId: "mail-thread-1",
        targetBotId: "deputy-bot-1",
        visitedBotIds: ["deputy-bot-1"],
      }),
    }),
    scope,
    pool,
    deliverInternalThread: deliver,
    recordAudit: audit,
  });
  expect(loop.status).toBe(403);
  expect(loop.body.error).toBe("INTERNAL_FORWARD_LOOP_DETECTED");

  // 4. Unreadable source mail thread -> 403
  const badSource = await handleInternalForwardToBot({
    req: new Request(`${origin}/api/v1/torchlink/mail/actions/internal-forward`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        sourceThreadId: "mail-thread-secret",
        targetBotId: "deputy-bot-1",
      }),
    }),
    scope,
    pool,
    deliverInternalThread: deliver,
    recordAudit: audit,
  });
  expect(badSource.status).toBe(403);
  expect(badSource.body.error).toBe("SOURCE_MAIL_FORBIDDEN");
  expect(deliver).not.toHaveBeenCalled();
});

it("PECR-LOG-001 wires POST /api/v1/torchlink/mail/actions/internal-forward through mountTorchLink with session/origin checks", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(sourceMailThread)),
  );
  const app = new Hono();
  const { pool } = makePool(null);
  const sessions = {
    requestSession: vi.fn(async (req: Request) =>
      req.headers.get("cookie") === sessionCookie.cookie
        ? {
            sessionId: "s1",
            actor: {
              userId: "user-1",
              spaceId: "space-home",
              email: "member@example.invalid",
              isDeploymentOwner: false,
            },
          }
        : null,
    ),
    readSession: vi.fn(async () => null),
  };
  mountTorchLink(app, sessions as never, pool, "org-a", origin, {} as PrismaClient);

  // Missing cookie -> 401
  const unauth = await app.request("/api/v1/torchlink/mail/actions/internal-forward", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ sourceThreadId: "mail-thread-1", targetBotId: "bot-x" }),
  });
  expect(unauth.status).toBe(401);

  // Wrong origin -> 403
  const badOrigin = await app.request("/api/v1/torchlink/mail/actions/internal-forward", {
    method: "POST",
    headers: {
      ...sessionCookie,
      "content-type": "application/json",
      origin: "https://evil.invalid",
    },
    body: JSON.stringify({ sourceThreadId: "mail-thread-1", targetBotId: "bot-x" }),
  });
  expect(badOrigin.status).toBe(403);

  // Authorized session + origin, unauthorized target bot -> 403 BOT_INTERNAL_FORWARD_FORBIDDEN
  const deniedBot = await app.request("/api/v1/torchlink/mail/actions/internal-forward", {
    method: "POST",
    headers: { ...sessionCookie, "content-type": "application/json", origin },
    body: JSON.stringify({ sourceThreadId: "mail-thread-1", targetBotId: "foreign-bot" }),
  });
  expect(deniedBot.status).toBe(403);
  expect(await deniedBot.json()).toMatchObject({ error: "BOT_INTERNAL_FORWARD_FORBIDDEN" });
});
