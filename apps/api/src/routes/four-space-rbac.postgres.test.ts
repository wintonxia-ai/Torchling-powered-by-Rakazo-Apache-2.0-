import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { governanceSkillCatalog, PresetNameSchema } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { commitBotUpdate, createDb, createPool, createRepos, runAsTenant } from "@rakazo/db";
import { evolutionTeam } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mount } from "../torchling/stage-a-composition/status.js";
import { transact } from "../torchling/stage-a-composition/status.js";
import { mountViews } from "../torchling/stage-a-composition/views.js";
import { botScope, ownedBots } from "../torchling/stage-a-gateway/catalog.js";
import { checkCompanyRpc } from "./company-workspace-policy.js";

// Disposable PG15 only. Use the synthetic phase-0 owner-check data, the four-space
// fixture and online SQL through 47. Never inherit a configured application's URL.
const port = process.env.FOUR_SPACE_TEST_PORT;
const org = "pgpa-org",
  member = "pgpa-member",
  admin = "pgpa-admin";
type Entry = {
  id: string;
  edit: boolean;
  team: string;
  roles: string[];
  roleNames: string[];
  subject: string | null;
};
describe.runIf(port)("four-space PG15 authorization", () => {
  for (const steps of [526, 530]) {
    describe(String(steps), () => {
      if (port && !/^62\d{3}$/.test(port)) throw Error("Expected an isolated PG15 port");
      const url = (role: string) =>
        "postgresql://" + role + "@127.0.0.1:" + port + "/test815b" + steps;
      let app: ReturnType<typeof createDb>, fixture: ReturnType<typeof createPool>;
      beforeEach(() => {
        vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
        vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
      });
      beforeAll(async () => {
        app = createDb(url("rakazo_app"), { encryptContent: false });
        fixture = createPool(url("pgp_fixture"));
        const target = await fixture.query(
          "SELECT max(step) step FROM torchling_install.migrations",
        );
        expect(Number(target.rows[0].step)).toBe(steps);
      });
      afterAll(async () => {
        await Promise.all([fixture.end(), app.pool.end()]);
        vi.unstubAllEnvs();
      });
      const actor = (spaceId: string, userId = member) => ({ spaceId, userId }) as Actor;
      const scope = (spaceId: string, botId: string, userId = member, orgId = org) => ({
        orgId,
        userId,
        spaceId,
        botId,
        channel: "native" as const,
        threadId: spaceId + "-thread",
      });
      const rpc = (space: string, op: string, input: object, uid = member) =>
        runAsTenant(actor(space, uid), () =>
          checkCompanyRpc(app.prisma, actor(space, uid), op.split("."), input),
        );
      const studio = async (uid: string, action: object, space = uid + "-home", company = org) =>
        transact(
          app.pool,
          scope(space, "read", uid, company),
          async (db) =>
            (
              await db.query("SELECT torchling_governance.org_studio($1,$2,$3::jsonb) AS data", [
                company,
                uid,
                JSON.stringify(action),
              ])
            ).rows[0].data,
        );
      const roster = async (uid = member): Promise<Entry[]> =>
        (await studio(uid, { action: "roster" })).bots;
      const entry = async (bot: string, user = member) =>
        (await roster(user)).find((x) => x.id === bot)!;
      const denied = { code: "FORBIDDEN", status: 403 };
      const modes = (spaceId: string, userId: string, bot: string, previous = "0") => {
        const router = new Hono();
        const dims = ex.snapshot.personality,
          source = { id: "fixture", rev: "1", digest: "a".repeat(64) };
        const presets = PresetNameSchema.options.map((name) => ({ name, dims, source }));
        mountViews(router, {
          pool: app.pool,
          org,
          session: async () => ({ sessionId: userId, actor: actor(spaceId, userId) }),
          live: {
            policies: { org, configuration: { v: 1, policy: source, presets } },
            key: "fixture",
            signal: new AbortController().signal,
          },
        } as unknown as Mount);
        return router.request("/api/v1/torchling/stage-a/modes/" + bot, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ previous, dims, source: null }),
        });
      };
      it("G1 blocks forbidden fields, MCP, vault, computer, creation and memory", async () => {
        for (const key of [
          "crossSpaceCommunication",
          "fleetManagement",
          "thinkingLevel",
          "disabledBuiltinTools",
          "modelId",
        ])
          await expect(
            rpc("alpha", "bots.update", { botId: "alpha-bot", name: "x", [key]: true }),
          ).rejects.toMatchObject(denied);
        for (const op of [
          "mcp.add",
          "mcp.servers.list",
          "vault.write",
          "vault.list",
          "bots.setComputer",
          "bots.create",
          "memory.write",
          "memory.create",
          "memory.update",
          "memory.remove",
        ])
          await expect(rpc("alpha", op, { botId: "alpha-bot" })).rejects.toMatchObject(denied);
      });
      it("G2 denies a manager targeting another project", async () => {
        await expect(
          rpc("alpha", "bots.update", { botId: "beta-bot", name: "x" }),
        ).rejects.toMatchObject(denied);
        expect((await modes("alpha", member, "beta-bot")).status).toBe(403);
      });
      it("G3 returns the real appointment to a non-manager without edit rights", async () => {
        expect(await entry("beta-bot")).toMatchObject({
          edit: false,
          roleNames: ["Project coordinator"],
          subject: null,
        });
        await expect(
          rpc("beta", "bots.update", { botId: "beta-bot", name: "x" }),
        ).rejects.toMatchObject(denied);
        expect((await modes("beta", member, "beta-bot")).status).toBe(403);
      });
      it("G4 keeps corporate profiles, mail and standards out of project authority", async () => {
        expect(await entry("service")).toMatchObject({
          edit: false,
          roleNames: ["Service desk"],
          subject: null,
        });
        await expect(
          rpc("alpha", "bots.update", { botId: "service", name: "x" }),
        ).rejects.toMatchObject(denied);
        const catalog = await fixture.query(
          "SELECT shared FROM torchling_governance.company_workspaces WHERE org=$1",
          [org],
        );
        await transact(app.pool, scope(catalog.rows[0].shared, "service"), async (db) => {
          const response = await db.query(
            "SELECT torchling_governance.enterprise_bot_profile($1,$2,$3::jsonb) AS data",
            [
              member,
              "service",
              JSON.stringify({ action: "card", name: "Changed", description: "" }),
            ],
          );
          expect(response.rows[0].data).toBeNull();
        });
        for (const key of ["enterprise_standard", "enterpriseProfile", "passport"])
          await expect(
            rpc("alpha", "bots.update", { botId: "alpha-bot", [key]: "x" }),
          ).rejects.toMatchObject(denied);
      });
      it.each([member, admin])(
        "G5 allows the sole owner %s to dissolve their default evolution team",
        async (uid) => {
          const space = uid + "-default",
            leader = space + "-bot",
            team = (await entry(leader, uid)).team;
          await transact(app.pool, scope(space, leader, uid), async (db) => {
            await db.query("SAVEPOINT archive_default");
            const result = await db.query(
              "SELECT torchling_governance.archive_ai_organization($1,$2,$3,1,1,$4) AS result",
              [org, uid, team, space],
            );
            expect(result.rows[0].result).toMatchObject({
              teamId: team,
              archived: true,
              evolutionInitState: "dissolved",
            });
            await db.query("ROLLBACK TO SAVEPOINT archive_default");
          });
        },
      );
      it.each(["-default", "-team"])(
        "G6 requires leader replacement before removal in %s",
        async (suffix) => {
          const space = member + suffix,
            leader = space + "-bot",
            team = (await entry(leader)).team;
          await transact(app.pool, scope(space, leader), async (db) => {
            const call = async (op: string, input: object) =>
              (
                await db.query("SELECT torchling_governance.team_members($1,$2,$3,$4) AS data", [
                  member,
                  team,
                  op,
                  JSON.stringify(input),
                ])
              ).rows[0].data;
            expect(await call("capability", {})).toEqual({ canManageMembers: true });
            expect(
              await call("propose", {
                revision: 1,
                memberRevision: 1,
                change: { op: "remove", bot: leader, name: space },
              }),
            ).toEqual({ code: "FORBIDDEN" });
          });
        },
      );
      it("G7 denies changing or removing all seven platform skills in an owned space", async () => {
        expect(governanceSkillCatalog).toHaveLength(7);
        for (const { skill } of governanceSkillCatalog)
          for (const op of ["agentSkills.update", "agentSkills.remove"])
            await expect(rpc(member + "-default", op, { skillId: skill })).rejects.toMatchObject(
              denied,
            );
      });
      it("G7 a second space member disables private privileges without concealing roles", async () => {
        const spaces = [member + "-home", member + "-default"],
          ids = spaces.map(() => randomUUID());
        try {
          for (const [i, space] of spaces.entries())
            await fixture.query(
              'INSERT INTO public.space_members(id,"organizationId","userId","spaceId",role,"createdAt") VALUES($1,$2,$3,$4,\'member\',now())',
              [ids[i], org, admin, space],
            );
          const rows = await roster();
          for (const [id, role] of [
            [member + "-home-bot", "ROLE-001"],
            [member + "-default-bot", "ROLE-011"],
            [member + "-default-eval", "ROLE-012"],
          ] as const)
            expect(rows.find((x) => x.id === id)).toMatchObject({ edit: false, roles: [role] });
          for (const space of spaces) {
            const bot = space + "-bot",
              s = scope(space, bot);
            await expect(
              rpc(space, "bots.update", { botId: bot, name: "x" }),
            ).rejects.toMatchObject(denied);
            expect((await modes(space, member, bot)).status).toBe(403);
            await transact(app.pool, s, async (db) => {
              expect(await ownedBots(db, s)).toEqual([]);
              if (space.endsWith("-home"))
                await expect(botScope(db, s, bot)).rejects.toMatchObject({ code: "FORBIDDEN" });
              else
                await expect(evolutionTeam(db, s, { sessionId: member })).rejects.toMatchObject({
                  status: 403,
                });
              expect(
                (
                  await db.query(
                    'SELECT torchling_governance.profile_workflow($1,$2,\'{"action":"read"}\') AS data',
                    [member, bot],
                  )
                ).rows[0].data,
              ).toBeNull();
            });
          }
        } finally {
          await fixture.query("DELETE FROM public.space_members WHERE id=ANY($1::text[])", [ids]);
        }
      });
      it.each([admin, "pgpa-away"])(
        "G8 denies non-owner or other tenant %s across all projections",
        async (uid) => {
          const space = member + "-default",
            bot = space + "-bot";
          expect(await studio(uid, { action: "detail", bot })).toEqual({ code: "FORBIDDEN" });
          expect((await roster(uid))?.some((x) => x.id === bot) ?? false).toBe(false);
          await expect(
            rpc(space, "bots.update", { botId: bot, name: "x" }, uid),
          ).rejects.toMatchObject(denied);
          const s = scope(space, bot, uid);
          await transact(app.pool, s, async (db) => {
            expect(await ownedBots(db, s)).toEqual([]);
            for (const op of ["read", "set"])
              expect(
                (
                  await db.query(
                    "SELECT torchling_governance.profile_workflow($1,$2,$3::jsonb) AS data",
                    [uid, bot, JSON.stringify({ action: op, stamp: 0 })],
                  )
                ).rows[0].data,
              ).toBeNull();
          });
        },
      );
      it("rejects default charter writes without a matching confirmation in this transaction", async () => {
        const evo = createPool(url("rakazo_stage_a_evolution"));
        try {
          const space = member + "-default";
          const team = (await entry(space + "-bot")).team;
          await transact(evo, scope(space, space + "-bot"), async (db) => {
            const result = await db.query(
              "UPDATE torchling_governance.confirmed_default_charters SET charter=$1, revision=revision+1 WHERE id=$2 RETURNING id",
              ["Unconfirmed", team],
            );
            expect(result.rowCount).toBe(0);
          });
        } finally {
          await evo.end();
        }
      });
      async function edit(uid: string, space: string, bot: string) {
        const name = "Updated " + bot;
        await rpc(space, "bots.update", { botId: bot, name }, uid);
        await runAsTenant(actor(space, uid), async () => {
          const t = await app.prisma.thread.findFirstOrThrow({
            where: { spaceId: space, botId: bot },
          });
          await commitBotUpdate({
            prisma: app.prisma,
            spaceId: space,
            threadId: t.id,
            botId: bot,
            data: { name },
            emitBotUpdated: true,
            notify: async () => {},
          });
          expect((await app.prisma.bot.findUniqueOrThrow({ where: { id: bot } })).name).toBe(name);
        });
        const previous = Number(
          (
            await fixture.query(
              "select coalesce(max(personality_revision),0) as rev from torchling_governance.a_bot_mode where bot_id=$1",
              [bot],
            )
          ).rows[0].rev,
        );
        const result = await modes(space, uid, bot, String(previous));
        expect(result.status).toBe(200);
        expect(await result.json()).toMatchObject({ mode: { revision: String(previous + 1) } });
      }
      it.each([member, admin])(
        "allows %s to edit both evolution roles, modes and workflow references",
        async (uid) => {
          const space = uid + "-default";
          for (const suffix of ["-bot", "-eval"]) {
            const bot = space + suffix,
              row = await entry(bot, uid);
            expect(row.edit).toBe(true);
            await edit(uid, space, bot);
            const s = scope(space, bot, uid);
            await transact(app.pool, s, async (db) => {
              expect((await ownedBots(db, s, bot)).length).toBe(1);
              expect((await evolutionTeam(db, s, { sessionId: uid })).id).toBe(row.team);
              const workflow = async (input: object) =>
                (
                  await db.query(
                    "SELECT torchling_governance.profile_workflow($1,$2,$3::jsonb) AS data",
                    [uid, bot, JSON.stringify(input)],
                  )
                ).rows[0].data;
              const stamp = (await workflow({ action: "read" })).link?.stamp ?? 0;
              expect(
                await workflow({ action: "set", stamp, draft: row.team, revision: 1 }),
              ).toEqual({ ok: true });
              expect(await workflow({ action: "read" })).toMatchObject({
                link: { id: row.team, revision: 1, stamp: stamp + 1 },
              });
            });
          }
        },
      );
      it("allows a project manager to edit a different creator's local project bot", async () => {
        const bot = "project-peer";
        await fixture.query(`INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('project-peer','alpha','pgpa-admin','Peer','gray',now()) ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.threads(id,"userId","spaceId","botId") VALUES('peer-thread','pgpa-admin','alpha','project-peer') ON CONFLICT (id) DO NOTHING;`);
        expect(await entry(bot)).toMatchObject({ edit: true });
        await runAsTenant(actor("alpha"), async () => {
          const peer = await createRepos(app.prisma).getBot(actor("alpha"), bot);
          expect(peer.userId).toBe(admin);
          expect(peer.thread?.id).toBe("peer-thread");
        });
        await edit(member, "alpha", bot);
        await runAsTenant(actor("alpha"), async () => {
          const peer = await createRepos(app.prisma).getBot(actor("alpha"), bot);
          const instructions = "Revised " + randomUUID();
          await rpc("alpha", "bots.update", {
            botId: bot,
            instructions,
            expectedInstructions: peer.instructions,
          });
          await commitBotUpdate({
            prisma: app.prisma,
            spaceId: "alpha",
            threadId: "peer-thread",
            botId: bot,
            data: { instructions },
            expectedInstructions: peer.instructions,
            emitBotUpdated: false,
            notify: async () => {},
          });
          const after = await createRepos(app.prisma).getBot(actor("alpha"), bot);
          expect(after.instructions).toBe(instructions);
        });
      });
      it("allows local project identity, preferences and mode, without retirement authority", async () => {
        expect(await studio(member, { action: "detail", bot: "alpha-bot" })).toMatchObject({
          edit: true,
          subject: null,
          projectProfile: { skills: [] },
          roleNames: ["Project coordinator"],
        });
        expect(await entry("alpha-bot", admin)).toMatchObject({ edit: true });
        await rpc("alpha", "bots.update", {
          botId: "alpha-bot",
          instructions: "Review",
          expectedInstructions: "",
        });
        await edit(member, "alpha", "alpha-bot");
      });
    });
  }
});
