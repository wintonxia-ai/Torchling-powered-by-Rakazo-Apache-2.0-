import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createDb, enqueueBotTorchLinkLifecycleOnClient, runAsTenant } from "@rakazo/db";
import { checkAdmission, resolveBotExternalIdentity } from "@rakazo/db/live-meetings";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { claimBotEmailAddress } from "../../email/bot-email-address.js";
import type { RouterDeps } from "../../router.js";
import { handleRpcError } from "../../rpc-errors.js";
import { emulatedRoom } from "../../torchling/live-meetings/sfu/livekit-emulator.js";
import { mountCompanyWorkspaces } from "../company-workspaces.js";
import { mountTorchlingGroups } from "../torchling-groups/index.js";
import { mountTorchLink } from "../torchlink/index.js";

const url = process.env.TORCHLING_P2A_TEST_URL;
const actor = {
  spaceId: "home",
  userId: "alice",
  email: "alice@example.test",
  isDeploymentOwner: false,
};
const sessionId = "p1a-session";
const origin = "https://example.test";
const path = "/api/v1/torchling/workspaces";
const meeting = { ...actor, sessionId, orgId: "p1a" };

// Isolated local fixture after 54, 55 and 56. No owner credentials in the test.
// The old private address predates 56 and must not confer admission.
describe.runIf(url)("company bot identity baseline", () => {
  let db: ReturnType<typeof createDb>;
  const app = new Hono();
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1" || new URL(url).username !== "rakazo_app")
      throw new Error("Disposable local rakazo_app required");
    db = createDb(url, { encryptContent: false });
    expect(
      (
        await db.pool.query(
          "SELECT current_user AS login,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
        )
      ).rows,
    ).toEqual([{ login: "rakazo_app", rolsuper: false, rolbypassrls: false }]);
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "p1a");
    mountCompanyWorkspaces(app, db.pool, origin, db.prisma, async () => ({ actor, sessionId }));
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
  const post = (action: string, bot: string) =>
    runAsTenant(actor, () =>
      app.request(path, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ action, bot }),
      }),
    );
  it("denies runtime table writes, foreign sessions and forged direct email grants", () =>
    runAsTenant(actor, async () => {
      await expect(
        db.pool.query("SELECT * FROM torchling_governance.a_bot_identities"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        db.pool.query("UPDATE torchling_governance.a_bot_identities SET status='revoked'"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        db.pool.query(
          "SELECT torchling_governance.bind_personal_external_bot('p1a','forged','main','unbind')",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        db.pool.query(
          `INSERT INTO public.bot_email_addresses(name,"botId") VALUES ('blocked','sub')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    }));
  it("blocks private addresses, TorchLink provisioning and meeting admission despite a legacy mailbox", () =>
    runAsTenant(actor, async () => {
      await expect(
        claimBotEmailAddress(db.prisma, "example.test", "sub", "oldprivate", actor),
      ).rejects.toMatchObject({ kind: "FORBIDDEN", code: "PRIVATE_BOT_EXTERNAL_DISABLED" });
      const tx = await db.pool.connect();
      try {
        await tx.query("BEGIN");
        await tx.query("SET LOCAL app.org_id='p1a'");
        await expect(
          enqueueBotTorchLinkLifecycleOnClient(tx, {
            ...meeting,
            botId: "sub",
            action: "ensure_or_retry",
          }),
        ).rejects.toMatchObject({ kind: "FORBIDDEN", code: "PRIVATE_BOT_EXTERNAL_DISABLED" });
        await expect(checkAdmission(tx, meeting, "sub")).rejects.toMatchObject({
          kind: "FORBIDDEN",
          code: "PRIVATE_BOT_NOT_ELIGIBLE",
        });
        expect(
          await resolveBotExternalIdentity(tx, meeting, "main", {
            INBOUND_EMAIL_DOMAIN: "example.test",
          }),
        ).toMatchObject({ eligible: true, mailboxAddress: "oldmain@example.test" });
        expect(
          (
            await tx.query(
              "SELECT FROM torchling_governance.a_bot_external_outbox WHERE host_bot_id='sub'",
            )
          ).rowCount,
        ).toBe(0);
      } finally {
        await tx.query("ROLLBACK");
        tx.release();
      }
    }));
  it("translates the email and meeting gates to 403 and never starts a media room", () =>
    runAsTenant(actor, async () => {
      const claim = claimBotEmailAddress(
        db.prisma,
        "example.test",
        "sub",
        "oldprivate",
        actor,
      ).catch((error) => handleRpcError(error, ["bots", "claimEmailAddress"]));
      await expect(claim).rejects.toMatchObject({
        status: 403,
        code: "PRIVATE_BOT_EXTERNAL_DISABLED",
      });
      const room = emulatedRoom(new Hono());
      const tx = await db.pool.connect();
      try {
        await tx.query("BEGIN");
        await tx.query("SET LOCAL app.org_id='p1a'");
        vi.spyOn(room.store, "recheck").mockImplementation(async (_actor, _room, botId) => {
          await checkAdmission(tx, meeting, botId);
        });
        const response = await room.post("alice", "m/join", { botId: "sub" });
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ code: "PRIVATE_BOT_NOT_ELIGIBLE" });
        expect(room.log).toEqual([]);
      } finally {
        await tx.query("ROLLBACK");
        tx.release();
      }
    }));
  it("returns HTTP 403 on the real TorchLink provision endpoint for a private bot", async () => {
    const server = new Hono();
    vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://bff.invalid/");
    vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv(
      "TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM",
      generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    );
    const sessions = {
      requestSession: async () => ({ actor, sessionId }),
      readSession: async () => null,
    };
    mountTorchLink(
      server,
      sessions as unknown as Parameters<typeof mountTorchLink>[1],
      db.pool,
      "p1a",
      origin,
    );
    const result = await server.request("/api/v1/torchling/torchlink/bots/sub/provision", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: "test=browser",
        "x-rakazo-space-id": "home",
      },
      body: "{}",
    });
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: "MANAGER_REQUIRED" });
  });
  it("rejects a direct swap, serializes concurrent binds and exposes only the new personal handle", () =>
    runAsTenant(actor, async () => {
      expect((await post("bindExternalBot", "sub")).status).toBe(409);
      expect((await post("unbindExternalBot", "sub")).status).toBe(409);
      expect((await post("unbindExternalBot", "main")).status).toBe(200);
      try {
        for (const id of ["public", "project-bot", "seat", "bob-main"])
          expect((await post("bindExternalBot", id)).status).toBe(403);
        const both = await Promise.all([
          post("bindExternalBot", "sub"),
          post("bindExternalBot", "sub"),
        ]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        const view = await app.request(path);
        expect(view.status).toBe(200);
        const data = await view.json();
        expect(data.people).toContainEqual(
          expect.objectContaining({
            id: "alice",
            externalBot: { id: "sub", name: "sub", identityClass: "personal_external" },
          }),
        );
        expect(data.people).toContainEqual(
          expect.objectContaining({
            id: "bob",
            externalBot: expect.objectContaining({ id: "bob-main" }),
          }),
        );
        expect(
          await claimBotEmailAddress(db.prisma, "example.test", "sub", "oldprivate", actor),
        ).toEqual({ address: "oldprivate@example.test" });
        await expect(
          claimBotEmailAddress(db.prisma, "example.test", "main", "oldmain", actor),
        ).rejects.toMatchObject({ kind: "FORBIDDEN" });
        await runAsTenant({ ...actor, spaceId: "shared" }, async () => {
          const tx = await db.pool.connect();
          try {
            await tx.query("BEGIN");
            await tx.query("SET LOCAL app.org_id='p1a'");
            const bots = await tx.query(
              "SELECT id FROM torchling_governance.group_bots('p1a','shared','tlg_fixture') WHERE own_private",
            );
            expect(bots.rows).toEqual([{ id: "sub" }]);
            const shares = await tx.query(
              "SELECT FROM torchling_governance.group_bot_shares WHERE bot_id='main' AND revoked_at IS NULL",
            );
            expect(shares.rowCount).toBe(0);
            await tx.query(
              "INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,owner_id,owner_key,bot_id) VALUES('p1a','shared','tlg_fixture','alice','sm-shared','sub')",
            );
          } finally {
            await tx.query("ROLLBACK");
            tx.release();
          }
        });
      } finally {
        await post("unbindExternalBot", "sub");
        expect((await post("bindExternalBot", "main")).status).toBe(200);
      }
    }));
  it("protects the replacement from archive and transfer, and shares it through HTTP while the former main stays private", async () => {
    const server = new Hono();
    const shared = { ...actor, spaceId: "shared" };
    mountTorchlingGroups(
      server,
      db.pool,
      origin,
      db.prisma,
      async () => ({ actor: shared }),
      {} as RouterDeps["events"],
    );
    const request = (tail: string, body: object) =>
      server.request(`/api/torchling/groups${tail}`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const group = await request("", { name: "bound external", requestId: randomUUID() });
    expect(group.status).toBe(200);
    const { groupId } = (await group.json()) as { groupId: string };
    const share = (botId: string) => request(`/${groupId}/shares`, { botId });
    const forbidden = async (botId: string) => {
      const res = await share(botId);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({
        error: "仅个人对外身份 Bot 可加入多人协作群，普通私人 Bot 仅限工作台内部使用",
      });
    };
    await forbidden("sub");
    expect((await post("unbindExternalBot", "main")).status).toBe(200);
    try {
      expect((await post("bindExternalBot", "sub")).status).toBe(200);
      await runAsTenant(actor, async () => {
        for (const sql of [
          `UPDATE public.bots SET "archivedAt"=now() WHERE id='sub'`,
          `UPDATE public.bots SET "userId"='bob' WHERE id='sub'`,
          `UPDATE public.bots SET "spaceId"='team' WHERE id='sub'`,
        ])
          await expect(db.pool.query(sql)).rejects.toMatchObject({
            code: "P0409",
            message: "请先解绑当前对外身份 Bot",
          });
      });
      await forbidden("main");
      await forbidden("seat2");
      const accepted = await share("sub");
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toMatchObject({
        groupId,
        botId: "sub",
        shareId: expect.any(String),
      });
      expect((await post("unbindExternalBot", "sub")).status).toBe(200);
      await forbidden("sub");
      await runAsTenant(actor, async () => {
        const tx = await db.pool.connect();
        try {
          await tx.query("BEGIN");
          expect(
            (await tx.query(`UPDATE public.bots SET "archivedAt"=now() WHERE id='sub'`)).rowCount,
          ).toBe(1);
        } finally {
          await tx.query("ROLLBACK");
          tx.release();
        }
      });
    } finally {
      await post("unbindExternalBot", "sub");
      expect((await post("bindExternalBot", "main")).status).toBe(200);
    }
  });
});
