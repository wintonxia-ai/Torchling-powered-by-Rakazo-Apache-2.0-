import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountPublicLedgers } from "./public-ledgers.js";

const origin = "https://fixture.invalid",
  base = "/api/v1/torchling/",
  ledger = `${base}public-bots/buy/ledger`,
  links = `${base}ai-orgs/${randomUUID()}/linked-public-bots`;
function fixture(signed = true, recent = true) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("linked_public_bots") || sql.includes("post_ledger_write"))
      return { rows: [{ data: { version: 1 } }] };
    return { rows: [] };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const app = new Hono();
  mountPublicLedgers(
    app,
    pool,
    "tenant",
    origin,
    async () =>
      signed
        ? { actor: { userId: "owner", spaceId: "desk" } as Actor, sessionId: "session" }
        : null,
    { hasRecentIdentityConfirmation: async () => recent },
  );
  return {
    query,
    app,
    post: (path: string, body: object, from = origin) =>
      app.request(path, {
        method: "POST",
        headers: { origin: from, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
  };
}
it("requires an active login, same origin and recent identity for policy changes", async () => {
  const config = { action: "configure", version: 0, writeMode: "scoped_ledger_write" };
  expect((await fixture(false).post(ledger, config)).status).toBe(401);
  expect((await fixture(true, false).post(ledger, config)).status).toBe(403);
  const f = fixture();
  expect((await f.post(ledger, config, "https://other.invalid")).status).toBe(403);
  expect((await f.post(ledger, { ...config, allowedFolders: ["../private"] })).status).toBe(400);
  expect(f.query).not.toHaveBeenCalled();
  expect((await f.post(ledger, config)).status).toBe(200);
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining("set_config"), [
    "tenant",
    "owner",
    "desk",
  ]);
});
it("uses the pinned owner and binds replacement to the prior version", async () => {
  const f = fixture();
  expect((await f.app.request(`${links}?action=candidates`)).status).toBe(200);
  expect(
    (await f.post(links, { action: "link", publicBotId: "buy", space_id: "other" })).status,
  ).toBe(400);
  expect(
    (
      await f.post(links, {
        action: "replace",
        publicBotId: "buy",
        replacementId: "replacement",
        version: 2,
      })
    ).status,
  ).toBe(200);
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining("linked_public_bots"), [
    "tenant",
    "session",
    expect.any(String),
    "replace",
    expect.stringContaining("replacement"),
  ]);
});
it("maps denial to 403 without returning database messages", async () => {
  const f = fixture();
  f.query.mockImplementation(async (sql: string) => {
    if (sql.includes("linked_public_bots")) throw Object.assign(Error("detail"), { code: "42501" });
    return { rows: [] };
  });
  const res = await f.post(links, { action: "link", publicBotId: "buy" });
  expect(res.status).toBe(403);
  expect(await res.text()).not.toContain("detail");
  expect(f.query).toHaveBeenCalledWith("ROLLBACK");
});
it("requires explicit approval and only accepts cleaned import rows", async () => {
  const f = fixture();
  expect((await f.post(ledger, { action: "import", rows: [{ phone: "private" }] })).status).toBe(
    400,
  );
  expect(
    (
      await f.post(ledger, {
        action: "finalize_draft",
        type: "sale",
        draftId: randomUUID(),
        idempotencyKey: randomUUID(),
        contractNo: "C1",
        counterparty: "供货商",
        amount: "100.00",
        subject: "采购",
        payment: "交货支付",
      })
    ).status,
  ).toBe(200);
});
