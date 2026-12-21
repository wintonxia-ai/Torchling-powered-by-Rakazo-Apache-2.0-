import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { db, rows } from "./fixture.test-support.js";

type Send = (
  actor: { userId: string; spaceId: string; sessionId?: string },
  url: string,
  body?: object,
  status?: number,
) => Promise<unknown>;
const path = "/api/v1/torchling/bot-debug?org=org";
const owner = { userId: "owner", spaceId: "private" };
const reason = "Review";

async function asOwner(sql: string) {
  await db.exec("SET SESSION AUTHORIZATION fixture_owner");
  try {
    await db.exec(sql);
  } finally {
    await db.exec("RESET ROLE; SET SESSION AUTHORIZATION rakazo_app");
  }
}

export async function checkDebugAccess(send: Send) {
  const lead = { userId: "lead", spaceId: "lead-home" };
  const member = { userId: "member", spaceId: "member-home" };
  const admin = { userId: "admin", spaceId: "admin-home" };
  await send(member, path, undefined, 403);
  await send(member, path, { action: "view", reason }, 403);
  await send(owner, path.replace("org=org", "org=other-org"), undefined, 403);
  await send({ ...owner, sessionId: "foreign-session" }, path, undefined, 403);
  await send({ ...owner, spaceId: "shared" }, path, undefined, 403);
  expect(await send(admin, path)).toMatchObject({ allowed: true, canExport: false });
  expect(await send(lead, path)).toMatchObject({ allowed: true });
  await asOwner(`UPDATE public."user" SET "emailVerified"=false WHERE id='lead';
    UPDATE torchling_governance.bot_debug_grants SET active=false WHERE uid='admin'`);
  try {
    await send(lead, path, undefined, 403);
    await send(admin, path, undefined, 403);
    expect(
      await rows("SELECT uid FROM torchling_governance.bot_debug_grants WHERE uid='member'"),
    ).toEqual([]);
    await expect(
      rows("UPDATE torchling_governance.bot_debug_grants SET active=true"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(rows("SELECT plan FROM torchling_governance.router_plans")).rejects.toMatchObject({
      code: "42501",
    });
  } finally {
    await asOwner(`UPDATE public."user" SET "emailVerified"=true WHERE id='lead'`);
  }
}

export async function checkDebugCapture(send: Send) {
  const { conversations } = (await send(owner, path)) as { conversations: { id: string }[] };
  expect(conversations).toHaveLength(1);
  const thread = conversations[0]!.id;
  const post = (action: string, options = {}, status = 200) =>
    send(owner, path, { action, reason, thread, ...options }, status);
  await post("view", { thread: "missing" }, 403);
  expect(await post("view")).toMatchObject({
    allowed: true,
    preview: "Hello",
    timeline: [{ kind: "路由判断", data: { intent: "org" } }],
    turns: [{ message: "debug-message" }],
    rows: [],
    delegations: [],
  });
  expect(await post("transcript", { message: "debug-message" })).toMatchObject({
    transcript: [{ text: "Hello" }],
  });
  const { captureId } = (await post("start", { turns: 2 })) as { captureId: string };
  expect(captureId).toBeTruthy();
  expect(await post("view", { mode: "live", captureId })).toMatchObject({ turns: [] });
  expect(await post("stop", { captureId: randomUUID() })).toMatchObject({
    captureUntil: expect.any(String),
  });
  expect(await post("stop", { captureId })).toMatchObject({ captureUntil: null });
  const attempt = randomUUID();
  await post("detail", { attempt }, 410);
  await post("export", { attempt }, 403);
  expect(
    await rows(`SELECT operation,result FROM torchling_governance.bot_debug_accesses
    WHERE operation IN ('detail','export') ORDER BY operation`),
  ).toEqual([
    ["detail", "unavailable"],
    ["export", "denied"],
  ]);
}
