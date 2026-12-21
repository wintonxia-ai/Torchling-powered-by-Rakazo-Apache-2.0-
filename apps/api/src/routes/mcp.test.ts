import { randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore, withSecretPersistence } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { McpServerConfigInput } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { createDb, runAsSystem, runAsTenant } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const config = {
  transport: "streamable_http" as const,
  endpoint: "https://records.example.test/mcp",
  name: "Records",
  slug: "records",
  enabled: true,
  headers: {},
};

it("rejects invalid server modes and non-boolean restrictions", () => {
  expect(McpServerConfigInput.safeParse({ ...config, defaultExposureMode: "auto" }).success).toBe(
    false,
  );
  expect(McpServerConfigInput.safeParse({ ...config, readOnlyOnly: "false" }).success).toBe(false);
});

describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !process.env.DATABASE_URL)(
  "MCP policy routes (PostgreSQL)",
  () => {
    const organizationId = randomUUID();
    const spaceId = randomUUID();
    const botId = randomUUID();
    const actor = (): Actor => {
      const userId = randomUUID();
      return { userId, spaceId, isDeploymentOwner: false, email: `${userId}@example.test` };
    };
    const owner = actor();
    const member = actor();
    const secrets = new EncryptedSecretStore("synthetic-mcp-policy-test");
    let db: ReturnType<typeof createDb>;
    let prisma: PrismaClient;
    const client = (actor: Actor) =>
      createRouterClient(
        createRouter({
          prisma,
          secrets,
          events: { notify: vi.fn() },
          remoteConnectors: {
            resolveHostname: async () => [{ address: "203.0.113.11", family: 4 }],
          },
          env: {
            webOrigin: "http://localhost:5173",
            defaultProvider: "fake",
            defaultModel: "fake",
          },
          dataDir: "/tmp/mcp-policy-test",
        } as unknown as RouterDeps),
        { context: { actor } },
      );

    beforeAll(() =>
      runAsSystem("MCP policy fixture", async () => {
        db = createDb(process.env.DATABASE_URL!);
        prisma = withSecretPersistence(db.prisma, secrets);
        await prisma.organization.create({
          data: { id: organizationId, slug: organizationId, name: "Tests", createdAt: new Date() },
        });
        for (const user of [owner, member]) {
          await prisma.user.create({ data: { id: user.userId, name: "Test", email: user.email } });
          await prisma.member.create({
            data: {
              id: randomUUID(),
              organizationId,
              userId: user.userId,
              role: user === owner ? "owner" : "member",
              createdAt: new Date(),
            },
          });
        }
        await prisma.space.create({
          data: {
            id: spaceId,
            organizationId,
            name: "Tests",
            isDefault: true,
            createdByUserId: owner.userId,
          },
        });
        await prisma.bot.create({
          data: { id: botId, spaceId, userId: member.userId, name: "Audit", color: "blue" },
        });
      }),
    );

    afterAll(() =>
      runAsSystem("MCP policy fixture cleanup", async () => {
        if (prisma) {
          await prisma.organization.deleteMany({ where: { id: organizationId } });
          await prisma.user.deleteMany({ where: { id: { in: [owner.userId, member.userId] } } });
          await prisma.$disconnect();
          await db.pool.end();
        }
        await secrets.close();
      }),
    );

    it("round-trips server policy, preserving it during legacy edits", () =>
      runAsTenant(member, async () => {
        const { servers } = client(member).mcp;
        const created = await servers.create({
          ...config,
          defaultExposureMode: "off",
          readOnlyOnly: true,
        });
        expect(created).toMatchObject({ defaultExposureMode: "off", readOnlyOnly: true });
        const id = created.id;
        expect(await servers.update({ id, config })).toMatchObject({
          defaultExposureMode: "off",
          readOnlyOnly: true,
        });
        expect(
          await servers.save({
            id,
            config: { ...config, defaultExposureMode: "catalog", readOnlyOnly: false },
            access: { allBots: true, botIds: [] },
          }),
        ).toMatchObject({ defaultExposureMode: "catalog", readOnlyOnly: false });
        expect(await servers.list()).toContainEqual(
          expect.objectContaining({ id, defaultExposureMode: "catalog", readOnlyOnly: false }),
        );
      }));

    it("keeps the previous binding on a refused elevation and supports explicit inheritance", async () => {
      const server = await runAsTenant(owner, () =>
        client(owner).mcp.servers.createForOrganization({
          ...config,
          slug: "org",
          endpoint: "https://org.example.test/mcp",
          defaultExposureMode: "catalog",
          readOnlyOnly: true,
        }),
      );
      const serverId = server.id;
      await runAsTenant(member, async () => {
        const { assignments, servers } = client(member).mcp;
        const replace = (policy: {
          exposureMode?: "always" | "catalog" | "off" | null;
          readOnlyOnly?: boolean | null;
        }) => assignments.replace({ botId, assignments: [{ serverId, ...policy }] });
        expect(await replace({ exposureMode: "off", readOnlyOnly: true })).toMatchObject([
          { exposureMode: "off", readOnlyOnly: true },
        ]);
        await expect(replace({ readOnlyOnly: false })).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(replace({ exposureMode: "always" })).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        await expect(replace({ exposureMode: "invalid" as never })).rejects.toMatchObject({
          code: "BAD_REQUEST",
        });
        await expect(
          servers.update({ id: serverId, config: { ...config, readOnlyOnly: false } }),
        ).rejects.toThrow();
        expect(await assignments.list({ botId })).toMatchObject([
          { serverId, exposureMode: "off", readOnlyOnly: true },
        ]);
        expect(await replace({})).toMatchObject([{ exposureMode: "off", readOnlyOnly: true }]);
        expect(await replace({ exposureMode: null, readOnlyOnly: null })).toMatchObject([
          { exposureMode: null, readOnlyOnly: null },
        ]);
      });
      await runAsTenant(owner, () =>
        client(owner).mcp.servers.update({
          id: serverId,
          config: {
            ...config,
            slug: "org",
            endpoint: "https://org.example.test/mcp",
            defaultExposureMode: "off",
          },
        }),
      );
      await runAsTenant(member, async () => {
        const { assignments } = client(member).mcp;
        await expect(
          assignments.replace({ botId, assignments: [{ serverId, exposureMode: "catalog" }] }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(await assignments.all()).toMatchObject([
          { serverId, exposureMode: null, readOnlyOnly: null },
        ]);
      });
    });

    it("reports policy for each visible server of an install without its credentials", async () => {
      const install = await runAsSystem("MCP policy install fixture", () =>
        prisma.capabilityInstall.create({
          data: {
            spaceId,
            userId: member.userId,
            name: "Pack",
            kind: "plugin",
            source: "https://example.test/pack",
            mcpServers: {
              create: {
                spaceId,
                userId: member.userId,
                slug: "audit",
                name: "Audit",
                transport: "sse",
                defaultExposureMode: "catalog",
                readOnlyOnly: true,
              },
            },
          },
        }),
      );
      await runAsTenant(member, async () => {
        const row = (await client(member).capabilities.list()).find(
          (item) => item.id === install.id,
        );
        expect(row?.mcpServers).toEqual([
          {
            id: expect.any(String),
            slug: "audit",
            enabled: true,
            defaultExposureMode: "catalog",
            readOnlyOnly: true,
          },
        ]);
      });
    });
  },
);
