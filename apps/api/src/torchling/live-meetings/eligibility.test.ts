import { readFileSync } from "node:fs";
import {
  BotExternalIdentitySchema,
  JoinLiveMeetingResponseSchema,
} from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { emulatedRoom } from "./sfu/livekit-emulator.js";

const identity = readFileSync(
  new URL("../../../../../packages/db/src/live-meetings/external-identity.ts", import.meta.url),
  "utf8",
);
it("VETO-5 enterprise admission pins the tenant, active certificate and fencing epoch", () => {
  const predicate = identity
    .split("FROM torchling_governance.a_bot_torchlink_bindings")[1]
    ?.split("FROM public.bot_email_addresses")[0];
  for (const part of [
    "l.org_id=$1",
    "l.space_id=$2",
    "l.sync_state='active'",
    "l.mailbox_address IS NOT NULL",
    "l.certificate_fingerprint IS NOT NULL",
    "l.certificate_serial IS NOT NULL",
    'b."archivedAt" IS NULL',
    "l.fencing_epoch>=0",
  ])
    expect(predicate).toContain(part);
  expect(identity).toContain('settings.signingKey.alg === "EdDSA"');
  expect(identity.match(/FROM public.bot_email_addresses/g)).toHaveLength(1);
  expect(identity).toContain("m.role IN ('owner','admin','member')");
});
it("self-hosted addresses are joined to a live owned bot and require a domain", () => {
  expect(identity).toContain("INBOUND_EMAIL_DOMAIN?.trim()");
  expect(identity).toMatch(
    /FROM public.bot_email_addresses bea JOIN public.bots b ON b.id=bea."botId"[\s\S]*b."spaceId"=\$2 AND b."userId"=\$3 AND b.id=\$4 AND b."archivedAt" IS NULL/,
  );
  expect(identity).toContain("projection.active.some");
});
it("VETO-5 denial cannot contain a mailbox address or epoch", () => {
  const denied = {
    eligible: false,
    source: "torchlink",
    reasonCode: "NO_EXTERNAL_MAILBOX",
    humanReasonZh: "未开通对外邮箱身份",
    mailboxAddress: null,
    fencingEpoch: null,
  };
  expect(BotExternalIdentitySchema.parse(denied)).toEqual(denied);
  expect(
    BotExternalIdentitySchema.safeParse({ ...denied, mailboxAddress: "bot@example.test" }).success,
  ).toBe(false);
});
it.each([
  "NO_EXTERNAL_MAILBOX",
  "BOT_ARCHIVED",
  "MISSING_LIVE_MEETING_SKILL",
  "SPACE_ACCESS_REVOKED",
])("VETO-5 %s blocks direct join and renewal without emitting a credential", async (code) => {
  const h = emulatedRoom(new Hono());
  const gate = vi
    .spyOn(h.store, "recheck")
    .mockRejectedValue(new ClientError("FORBIDDEN", "资格已失效", code));
  const before = await h.post("a", "m/join", { botId: "b-a" });
  expect(before.status).toBe(403);
  expect(await before.json()).toEqual({ code, humanReasonZh: "资格已失效" });
  expect(h.log).toEqual([]);
  gate.mockRestore();
  const joined = JoinLiveMeetingResponseSchema.parse(
    await (await h.post("a", "m/join", { botId: "b-a" })).json(),
  );
  expect(joined.seats).toHaveLength(2);
  vi.spyOn(h.store, "recheck").mockRejectedValue(new ClientError("FORBIDDEN", "资格已失效", code));
  const after = await h.post("a", "m/token/renew");
  expect(after.status).toBe(403);
  expect(await after.text()).not.toMatch(/token|@|epoch/i);
});
it("rejects foreign bots, wrong spaces, malformed input and missing browser guards before signing", async () => {
  const h = emulatedRoom(new Hono());
  expect((await h.post("a", "m/join", { botId: "b-b" })).status).toBe(403);
  const cases: Record<string, string>[] = [
    { origin: "https://other.example.test" },
    { "x-rakazo-space-id": "elsewhere" },
    { cookie: "" },
  ];
  for (const headers of cases) {
    const response = await h.post("a", "m/join", {}, headers);
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
  expect((await h.post("a", "m/join", { broughtByUserId: "b" })).status).toBe(400);
  expect((await h.post("a", "m/join", {}, { "content-type": "text/plain" })).status).toBe(400);
  expect((await h.post("a", "m/join", {}, { "Idempotency-Key": "" })).status).toBe(400);
  expect(h.log).toEqual([]);
});
