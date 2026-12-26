import { randomUUID } from "node:crypto";
import { createDb, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import { mountTorchlingGroups } from "./index.js";

// Same disposable 53 -> 55 fixture as vault-ai-org-shared.postgres.test.ts.
const url = process.env.TORCHLING_P1A_TEST_URL;
const actor = {
  userId: "alice",
  spaceId: "shared",
  email: "alice@example.test",
  isDeploymentOwner: false,
};
const origin = "https://example.test";
const root = "/api/torchling/groups";
describe.runIf(url)("PG15 group bot allowlist", () => {
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1" || new URL(url).username !== "rakazo_app")
      throw Error("Disposable local rakazo_app required");
    db = createDb(url, { encryptContent: false });
    expect(
      (
        await db.pool.query(
          "SELECT current_user AS login,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
        )
      ).rows,
    ).toEqual([{ login: "rakazo_app", rolsuper: false, rolbypassrls: false }]);
  });
  beforeEach(() => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "p1a");
  });
  afterAll(async () => {
    if (!db) return;
    await db.prisma.$disconnect();
    await db.pool.end();
  });
  it("withdraws pre-upgrade private sub-bot shares and closes their participant periods", () =>
    runAsTenant(actor, async () => {
      const tx = await db.pool.connect();
      try {
        await tx.query("BEGIN");
        await tx.query("SET LOCAL app.org_id='p1a'");
        expect(
          (
            await tx.query(`SELECT s.revoked_at IS NOT NULL AS revoked,p.left_at IS NOT NULL AS closed,p.end_kind
     FROM torchling_governance.group_bot_shares s JOIN torchling_governance.group_participants p USING(group_id,share_id)
     WHERE s.group_id='tlg_fixture' AND s.bot_id='sub'`)
          ).rows,
        ).toEqual([{ revoked: true, closed: true, end_kind: "share_revoked" }]);
        const { rows } = await tx.query(
          "SELECT id,own_private,can_invite FROM torchling_governance.group_bots('p1a','shared','tlg_fixture')",
        );
        expect(rows.filter((b) => b.own_private)).toEqual([
          { id: "main", own_private: true, can_invite: false },
        ]);
        expect(rows.some((b) => b.id === "public-space-bot")).toBe(true);
        await expect(
          tx.query(`INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,owner_id,owner_key,bot_id)
    VALUES('p1a','shared','tlg_fixture','alice','sm-shared','sub')`),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await tx.query("ROLLBACK");
        tx.release();
      }
    }));
  it("accepts only the owner's main bot over POST /shares", async () => {
    const app = new Hono();
    mountTorchlingGroups(
      app,
      db.pool,
      origin,
      db.prisma,
      async () => ({ actor }),
      {} as RouterDeps["events"],
    );
    const post = (path: string, body: unknown) =>
      app.request(root + path, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const group = await post("", { name: "test", requestId: randomUUID() });
    expect(group.status).toBe(200);
    const { groupId } = (await group.json()) as { groupId: string };
    const path = `/${groupId}/shares`;
    for (const botId of ["sub", "seat", "bob-main", "project-bot", "public-space-bot"]) {
      const res = await post(path, { botId });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({
        error: expect.stringContaining("仅个人对外身份 Bot"),
      });
    }
    const accepted = await post(path, { botId: "main" });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ groupId, botId: "main" });
  });
});
