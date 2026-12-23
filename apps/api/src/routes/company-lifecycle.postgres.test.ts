import { randomUUID } from "node:crypto";
import { createAuth } from "@rakazo/auth";
import { createDb, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { memberLifecycle } from "./company-member-lifecycle.js";
import { mountTorchlingGroups } from "./torchling-groups/index.js";
import { newTopic } from "./torchling-workbench/topic-boundaries.js";

// Explicitly opt in with a loopback-only disposable database seeded with the enterprise fixtures.
const connection = process.env.TORCHLING_LIFECYCLE_TEST_URL;
const origin = "https://lifecycle.example.test";
function disposable() {
  if (!connection) throw Error("Missing test database");
  const url = new URL(connection);
  if (
    url.hostname !== "127.0.0.1" ||
    url.search ||
    !/^59\d{3}$/.test(url.port) ||
    !/^\/test797a(526|530)$/.test(url.pathname) ||
    url.username !== "rakazo_app"
  )
    throw Error("Isolated fixture required");
  return createDb(connection, { encryptContent: false, poolMax: 8 });
}
const actor = (userId: string, spaceId: string) => ({
  spaceId,
  userId,
  email: userId + "@example.invalid",
  isDeploymentOwner: false,
});
const req = (space: string, body: object) => ({
  method: "POST",
  headers: { origin, "x-rakazo-space-id": space, "content-type": "application/json" },
  body: JSON.stringify(body),
});
it.runIf(connection)(
  "serializes an owner handoff, rejects stale replays and seals a shared group",
  async () => {
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    const { prisma, pool } = disposable();
    try {
      const app = new Hono();
      let who = "ding";
      mountTorchlingGroups(
        app,
        pool,
        origin,
        prisma,
        async () => ({ actor: actor(who, "shared"), sessionId: who }),
        {} as RouterDeps["events"],
      );
      const path = "/api/torchling/groups";
      const post = (route: string, body: object) => app.request(path + route, req("shared", body));
      expect(
        (await post("", { requestId: randomUUID(), createSpaceId: "home", name: "wrong" })).status,
      ).toBe(403);
      const out = await post("", {
        requestId: randomUUID(),
        createSpaceId: "shared",
        name: "Team",
      });
      expect(out.status).toBe(200);
      const id = "/" + (await out.json()).groupId;
      const invite = await post(id + "/invites", { kind: "human", targetId: "other" });
      expect(invite.status).toBe(200);
      who = "other";
      expect(
        (await post("/invites/" + (await invite.json()).inviteId + "/accept", {})).status,
      ).toBe(200);
      who = "ding";
      const detail = await (await app.request(path + id)).json();
      const transfer = {
        action: "transfer",
        period: detail.group.myPeriod,
        target: detail.members.find((m: { id: string }) => m.id === "other").participantId,
        requestId: randomUUID(),
        expectedVersion: detail.group.version,
        confirmed: true,
      };
      const change = (body: object) => post(id + "/lifecycle", body);
      const race = await Promise.all([
        change(transfer),
        change({ ...transfer, requestId: randomUUID() }),
      ]);
      expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
      if (race[0]?.ok) expect((await change(transfer)).status).toBe(200);
      who = "other";
      const latest = await (await app.request(path + id)).json();
      expect(latest.group.role).toBe("owner");
      const dissolve = {
        action: "dissolve",
        period: latest.group.myPeriod,
        expectedVersion: latest.group.version,
        requestId: randomUUID(),
        confirmed: true,
        confirmation: "Team",
      };
      expect((await change({ ...dissolve, confirmation: "mismatch" })).status).toBe(409);
      expect((await change(dissolve)).status).toBe(200);
      expect((await change(dissolve)).status).toBe(200);
      expect(
        (await post(id + "/messages", { requestId: randomUUID(), body: "closed" })).status,
      ).toBe(403);
      expect((await post(id + "/invites", { kind: "human", targetId: "four" })).status).toBe(403);
      expect((await (await app.request(path + id)).json()).permissions.canSend).toBe(false);
    } finally {
      await pool.end();
    }
  },
);
it.runIf(connection)(
  "keeps the native thread, rejects foreign topics and changes the generation once",
  async () => {
    const { pool } = disposable();
    try {
      const app = new Hono();
      let user = "other";
      app.post("/:threadId", (c) =>
        newTopic(c, pool, "org", { actor: actor(user, "home"), sessionId: user }),
      );
      const cmd = {
        requestId: randomUUID(),
        botId: "new-bot",
        expectedVersion: 0,
        nextMessageSeq: 8,
      };
      const send = () => app.request("/one-thread", req("home", cmd));
      expect((await send()).status).toBe(403);
      user = "ding";
      const res = await send();
      expect(await res.json()).toEqual({ generation: 1, startSeq: 8 });
      expect(await (await send()).json()).toEqual({ generation: 1, startSeq: 8 });
      const row = await runAsTenant(actor("ding", "home"), () =>
        pool.query(
          'SELECT "historyCompactionSummary","historyCompactedUpToSeq","nextMessageSeq" FROM public.threads WHERE id=$1',
          ["one-thread"],
        ),
      );
      expect(row.rows).toEqual([
        { historyCompactionSummary: null, historyCompactedUpToSeq: null, nextMessageSeq: 8 },
      ]);
    } finally {
      await pool.end();
    }
  },
);
it.runIf(connection)(
  "locks the project, removes only one membership and rejects writes until restoration",
  async () => {
    const { pool } = disposable();
    try {
      await runAsTenant(actor("ding", "home"), async () => {
        const tx = await pool.connect();
        try {
          await tx.query("BEGIN");
          const op = (action: string, v: number, uid?: string) =>
            tx.query(
              "SELECT torchling_governance.project_command('org','project','ding',$1,$2,$3,$4,$5,'fixture','{alpha}','{}','{}') AS result",
              [action, randomUUID(), v, uid, uid ? "project-" + uid : null],
            );
          expect((await op("removeMember", 1, "other")).rows[0].result.version).toBe(2);
          expect((await op("inspect", 0)).rows[0].result.members).toHaveLength(1);
          await op("archive", 2);
          expect((await op("inspect", 0)).rows[0].result.state).toBe("archived");
          await tx.query("SAVEPOINT restricted");
          await tx.query("SELECT set_config('app.space_id','project',true)");
          await expect(
            tx.query("UPDATE public.bots SET name='denied' WHERE id='alpha'"),
          ).rejects.toMatchObject({ code: "P0409" });
          await tx.query("ROLLBACK TO SAVEPOINT restricted");
          await op("restore", 3);
          expect((await op("inspect", 0)).rows[0].result.state).toBe("active");
        } finally {
          await tx.query("ROLLBACK");
          tx.release();
        }
      });
    } finally {
      await pool.end();
    }
  },
);
it.runIf(connection)(
  "isolates managed accounts and mails a single short-lived reset without disclosing the link",
  async () => {
    const { prisma, pool } = disposable();
    try {
      let messages = 0;
      const auth = createAuth(prisma, {
        baseURL: origin,
        webOrigin: origin,
        secret: randomUUID() + randomUUID(),
        signupsEnabled: "false",
        signupAllowlist: "",
        logger: { level: "error", log: vi.fn() },
        email: {
          describe: () => ({
            id: "offline",
            contractVersion: "1",
            adapterVersion: "1",
            capabilities: { transactional: true },
          }),
          send: async () => {
            messages++;
          },
        },
      });
      const app = new Hono();
      const deps = {
        prisma,
        auth,
        env: { webOrigin: origin },
        events: { notify: vi.fn() },
        jobs: {},
        sandbox: {},
        pushTokens: { remove: vi.fn() },
      } as unknown as RouterDeps;
      const manager = actor("xwt", "shared");
      app.post("/", (c) =>
        runAsTenant(manager, () =>
          memberLifecycle(c, "org", deps, { actor: manager, sessionId: "xwt" }),
        ),
      );
      const send = (body: object) => app.request("/", req("shared", body));
      const status = async () =>
        (await (await send({ action: "status" })).json()).members as {
          userId: string;
          version: string;
          active: boolean;
          allowed: boolean;
        }[];
      const list = await status();
      expect(list.find((p) => p.userId === "four")).toMatchObject({
        allowed: true,
        hasPassword: true,
        canReset: true,
      });
      expect(list.find((p) => p.userId === "other")).toMatchObject({ canReset: false });
      expect(list.find((p) => p.userId === "other")?.allowed).toBe(false);
      expect(list.find((p) => p.userId === "three")?.allowed).toBe(false);
      expect(list.find((p) => p.userId === "xwt")?.allowed).toBe(false);
      const cmd = {
        action: "sendReset",
        userId: "four",
        requestId: randomUUID(),
        reason: "test",
        expectedVersion: list.find((p) => p.userId === "four")?.version,
      };
      expect((await send({ ...cmd, userId: "other" })).status).toBe(403);
      expect(await (await send(cmd)).json()).toEqual({ status: "accepted" });
      expect(await (await send(cmd)).json()).toEqual({ status: "accepted" });
      expect(messages).toBe(1);
      const expiry = await runAsTenant(manager, () =>
        prisma.verification.findMany({ where: { value: "four" }, select: { expiresAt: true } }),
      );
      expect(expiry).toHaveLength(1);
      expect(Math.round((Number(expiry[0]?.expiresAt) - Date.now()) / 60000)).toBe(15);
      expect(await (await send({ ...cmd, requestId: randomUUID() })).json()).toEqual({
        status: "accepted",
      });
      expect(
        await runAsTenant(manager, () => prisma.verification.count({ where: { value: "four" } })),
      ).toBe(1);
      const stop = { ...cmd, requestId: randomUUID(), action: "deactivate" };
      expect(await (await send(stop)).json()).toEqual({ status: "deactivated" });
      const updated = (await status()).find((p) => p.userId === "four");
      expect(updated?.active).toBe(false);
      expect(
        await (
          await send({
            ...cmd,
            requestId: randomUUID(),
            action: "reactivate",
            expectedVersion: updated?.version,
          })
        ).json(),
      ).toEqual({ status: "reactivated" });
      expect(
        await runAsTenant(manager, () => prisma.session.count({ where: { userId: "four" } })),
      ).toBe(0);
    } finally {
      await pool.end();
    }
  },
  60000,
);
