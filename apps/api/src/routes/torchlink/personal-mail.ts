import type { NativeRequest } from "@rakazo/adapters/stage-a";
import { nativeInputs } from "@rakazo/adapters/stage-a";
import { firstAccountEmailSchema } from "@rakazo/contracts";
import { redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { z } from "zod";
import { check, parse } from "../torchling-work/model.js";
import { configuration, issueAssertion } from "./assertion.js";

const owner = z.object({
  ownerUserId: z.string().optional(),
  userId: z.string().optional(),
  tenantId: z.string().optional(),
  mailboxId: z.string().optional(),
});
const inbox = z.array(
  owner.extend({
    folder: z.string(),
    unread: z.boolean(),
    fromName: z.string(),
    fromEmail: z.string(),
    subject: z.string(),
    snippet: z.string(),
    timeLabel: z.string(),
    messages: z.array(z.object({ sentAtIso: z.string().optional() })).optional(),
  }),
);

// No user-controlled mailbox, sender, method, host or path. The BFF authorizes
// the inbox against the server-issued employee assertion, just as in /w/mail.
export async function personalMail(
  prisma: PrismaClient,
  x: NativeRequest,
  requestId: string | undefined,
  parent: AbortSignal,
) {
  const { userId, spaceId, orgId: org } = x.scope;
  const member = await prisma.member.findFirst({
    where: { organizationId: org, userId, user: { deactivatedAt: null } },
    select: { role: true, user: { select: { id: true, email: true } } },
  });
  check(member?.user.id === userId, 403);
  const role = z.enum(["owner", "admin", "member"]).safeParse(member.role);
  const email = firstAccountEmailSchema.safeParse(member.user.email);
  check(role.success && email.success, 403);
  const config = configuration();
  const pending = { ok: true, kind: "mail_draft", sent: false, requiresHumanSend: true };
  if (typeof config === "string") {
    if (x.name === "torchling_mail_draft" && requestId)
      return { ...pending, saved: false, draft: parse(nativeInputs[x.name], x.args) };
    throw Error("MAIL_UNAVAILABLE");
  }
  const signal = deadlineSignal(15000, parent);
  const actor = { org, userId, spaceId, role: role.data, email: email.data };
  const options = { redirect: "error", cache: "no-store", signal } as const;
  const sessionUrl = new URL(config.base);
  sessionUrl.pathname += "/session/me";
  const session = await fetch(sessionUrl, {
    ...options,
    method: "GET",
    headers: { "X-TorchLink-Host-Assertion": issueAssertion(config, actor) },
  });
  if (!session.ok) {
    await session.body?.cancel();
    throwMailError(session.status);
  }
  const account = z
    .object({
      auth_mode: z.literal("host_assertion"),
      userId: z.literal(userId),
      tenant_id: z.literal(org),
      authorized_project_ids: z.array(z.string()),
      mailboxId: z.string().trim().min(1),
      csrfToken: z.string().trim().min(1).optional(),
    })
    .safeParse(await readBoundedJsonResponse(session, 65536, signal));
  check(account.success && account.data.authorized_project_ids.includes("space:" + spaceId), 403);
  const assertOwner = (row: z.infer<typeof owner>) => {
    check(
      (row.ownerUserId ?? userId) === userId &&
        (row.userId ?? userId) === userId &&
        (row.tenantId ?? org) === org &&
        (!row.mailboxId || row.mailboxId === account.data.mailboxId),
      403,
    );
  };
  const headers = new Headers({
    accept: "application/json",
    "X-TorchLink-Host-Assertion": issueAssertion(config, actor),
  });
  if (x.name === "torchling_mail_draft") {
    check(requestId, 403);
    const draft = parse(nativeInputs[x.name], x.args);
    const csrf = account.data.csrfToken ?? session.headers.get("x-csrf-token");
    if (csrf) headers.set("X-CSRF-Token", csrf);
    headers.set("Idempotency-Key", requestId);
    const url = new URL(config.base);
    url.pathname += "/mail/drafts";
    const id = "draft_" + requestId;
    headers.set("Content-Type", "application/json");
    const response = await fetch(url, {
      ...options,
      headers,
      method: "POST",
      body: JSON.stringify({
        id,
        mode: "new",
        senderMode: "human",
        ...draft,
        attachments: [],
        botOriginated: true,
        approvedByHuman: false,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([404, 405, 501].includes(response.status)) return { ...pending, saved: false, draft };
      throwMailError(response.status);
    }
    const receipt = owner
      .extend({
        id: z.string().trim().min(1).max(200),
        mode: z.literal("new"),
        senderMode: z.literal("human"),
        approvedByHuman: z.literal(false).optional(),
      })
      .parse(await readBoundedJsonResponse(response, 131072, signal));
    assertOwner(receipt);
    return { ...pending, saved: true, id: receipt.id };
  }
  check(x.name === "torchling_mail_list" && !requestId, 403);
  const query = parse(nativeInputs[x.name], x.args);
  const url = new URL(config.base);
  url.pathname += "/mail/threads";
  url.searchParams.set("folder", "inbox");
  if (query.keyword) url.searchParams.set("search", query.keyword);
  const response = await fetch(url, { ...options, headers, method: "GET" });
  if (!response.ok) {
    await response.body?.cancel();
    throwMailError(response.status);
  }
  const rows = inbox.parse(await readBoundedJsonResponse(response, 4 * 1024 * 1024, signal));
  for (const row of rows) assertOwner(row);
  const items = rows
    .filter(
      (row) =>
        row.folder === "inbox" && (query.unread === undefined || row.unread === query.unread),
    )
    .slice(0, query.limit)
    .map((row) => ({
      subject: redactOutput(row.subject).slice(0, 200),
      sender: redactOutput(row.fromName).slice(0, 100),
      fromEmail: firstAccountEmailSchema.safeParse(row.fromEmail).data,
      time: (row.messages?.at(-1)?.sentAtIso || row.timeLabel).slice(0, 64),
      unread: row.unread,
      summary: redactOutput(row.snippet).slice(0, 300),
    }));
  return { ok: true, source: "external_mail", tainted: true, items };
}

function throwMailError(status: number): never {
  check(status !== 401 && status !== 403, 403);
  throw Error("MAIL_UNAVAILABLE");
}
