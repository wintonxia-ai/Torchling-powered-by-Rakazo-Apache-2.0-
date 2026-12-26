import { randomUUID } from "node:crypto";
import { encodeLoginSecret } from "@rakazo/contracts";
import {
  createDb,
  currentDbContext,
  resolveManagedDesktop,
  resolveManagedDesktopComputer,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetBotSecret,
  listBotSecrets,
  loadLoginPasswordRedactions,
  resolveLoginFill,
  storeBotSecret,
} from "../bot-secrets.js";
import { EncryptedSecretStore } from "../secrets.js";
import type { BotSecretScope } from "./vault-access.js";
import { resolvePersonalVaultSpaceId, usableVaultFields } from "./vault-access.js";

// Disposable, seeded 53 -> 55 database. No owner connection or system context in these tests.
const url = process.env.TORCHLING_P1A_TEST_URL;
const home = { userId: "alice", spaceId: "home" };
const seat = {
  userId: "alice",
  spaceId: "team",
  botId: "seat",
  threadId: "t-seat",
  id: "run-t-seat",
};
const origin = "https://portal.example.test";
const store = new EncryptedSecretStore("p1a-test-only");
const ids = [randomUUID(), randomUUID()];
const names = ["fixture-login", "blocked-login"];
const hidden = "hidden-fixture-password";
const plaintext = encodeLoginSecret({
  fields: [
    { label: "Username", value: "fake", hidden: false },
    { label: "Password", value: hidden, hidden: true },
  ],
});

describe.runIf(url)("private seat vault and desktop on PostgreSQL 15", () => {
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1" || new URL(url).username !== "rakazo_app")
      throw Error("Disposable local rakazo_app required");
    db = createDb(url, { encryptContent: false });

    await runAsTenant(home, async () => {
      expect(
        await db.prisma
          .$queryRaw`SELECT current_user AS login,rolsuper,rolbypassrls,current_setting('server_version_num')::int/10000 AS major,current_setting('app.rls_bypass') AS bypass FROM pg_roles WHERE rolname=current_user`,
      ).toEqual([
        { login: "rakazo_app", rolsuper: false, rolbypassrls: false, major: 15, bypass: "off" },
      ]);
      for (const [i, id] of ids.entries()) {
        const { ciphertext } = await store.put(
          i ? plaintext.replace(hidden, "blocked-fixture-password") : plaintext,
          { ...home, operationId: id, traceId: id, signal: new AbortController().signal },
          { recordId: id },
        );
        await db.prisma.vaultCredential.create({
          data: {
            ...home,
            id,
            name: names[i]!,
            origin,
            auth: { type: "login" },
            ciphertext,
            policy: i ? "off" : "allow",
            note: "not for a shared list",
          },
        });
      }
    });
  });
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "p1a");
    vi.stubEnv("SANDBOX_PROVIDER", "docker");
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!db) return;
    try {
      await runAsTenant(home, () =>
        db.prisma.vaultCredential.deleteMany({ where: { ...home, id: { in: ids } } }),
      );
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
  const fill = (scope: BotSecretScope, pageUrl = origin, name = names[0]!) =>
    resolveLoginFill({
      scope,
      prisma: db.prisma,
      secretStore: store,
      name,
      field: "Password",
      pageUrl,
      runId: scope.id ?? "run-t-seat",
    });

  it("uses the home tenant only during approved reads and lists names without decrypting", () =>
    runAsTenant(seat, async () => {
      const { prisma } = db;
      expect(await prisma.vaultCredential.count({ where: home })).toBe(0);
      expect(await resolvePersonalVaultSpaceId(prisma, seat)).toBe("home");
      const load = vi.fn(store.load.bind(store));
      expect(await listBotSecrets(prisma, { load }, seat)).toEqual([{ name: names[0] }]);
      expect(load).not.toHaveBeenCalled();
      expect(await fill(seat)).toMatchObject({
        text: hidden,
        hidden: true,
        origin,
        used: { spaceId: "home" },
        redactions: expect.arrayContaining([hidden]),
      });
      expect(await fill(seat, "https://other.example.test")).toHaveProperty("error");
      expect(await fill(seat, origin, names[1])).toHaveProperty("error");
      expect(await loadLoginPasswordRedactions(prisma, store, seat)).toEqual(
        expect.arrayContaining([hidden, "blocked-fixture-password"]),
      );
      expect(currentDbContext()).toEqual({ kind: "tenant", spaceId: "team", userId: "alice" });
      expect(await prisma.vaultCredential.count({ where: home })).toBe(0);
      expect(
        await prisma.vaultCredential.count({ where: await usableVaultFields(prisma, seat) }),
      ).toBe(0);
    }));

  it("refuses seat writes, including deletes", () =>
    runAsTenant(seat, async () => {
      const { prisma } = db;
      await expect(forgetBotSecret(prisma, seat, names[0]!)).rejects.toThrow("个人主助手");
      await expect(
        storeBotSecret({
          prisma,
          secretStore: store,
          scope: seat,
          destination: { name: "new-name", origin, auth: { type: "login" } },
          plaintext,
        }),
      ).rejects.toThrow("个人主助手");
    }));

  it.each([
    ["another employee", "bob", "team", "seat", "t-seat"],
    ["project", "alice", "project", "project-bot", "t-project-bot"],
    ["company", "alice", "shared", "public", "t-public"],
    ["catalog bot", "alice", "public-space", "public-space-bot", "t-public-space-bot"],
    ["service", "alice", "service", "service-bot", "t-service-bot"],
    ["peer", "alice", "peer", "peer-bot", "t-peer-bot"],
    ["not on roster", "alice", "team", "unseated", "t-unseated"],
    ["group", "alice", "team", "seat", "t-group"],
    ["external", "alice", "team", "seat", "t-external"],
    ["other bot thread", "alice", "team", "seat", "t-seat2"],
  ])("denies %s", async (_, userId, spaceId, botId, threadId) => {
    const scope = { userId, spaceId, botId, threadId, id: `run-${threadId}` };
    await runAsTenant(scope, async () => {
      expect(await resolvePersonalVaultSpaceId(db.prisma, scope)).toBeNull();
      expect(await listBotSecrets(db.prisma, store, scope)).toEqual([]);
      expect(await fill(scope)).toHaveProperty("error");
      expect(await loadLoginPasswordRedactions(db.prisma, store, scope)).toEqual([]);
      expect(await resolveManagedDesktop(db.prisma, scope, botId)).toBeUndefined();
    });
  });
  it("rejects a forged scope from a different tenant", () =>
    runAsTenant(home, async () => {
      expect(await listBotSecrets(db.prisma, store, seat)).toEqual([]);
      expect(await resolveManagedDesktop(db.prisma, seat, seat.botId)).toBeUndefined();
    }));
  it("resolves the owner's existing team desktop without rebinding or giving the seat tenant direct access", () =>
    runAsTenant(seat, async () => {
      const { prisma } = db;
      expect(await resolveManagedDesktop(prisma, seat, seat.botId)).toMatchObject({
        enabled: true,
        computerId: "pc-home",
        homeSpaceId: "home",
      });
      expect(
        await resolveManagedDesktopComputer(prisma, seat, seat.botId, { id: "pc-team" }),
      ).toMatchObject({ id: "pc-home", spaceId: "home", scope: "team" });
      expect(await prisma.computer.findUnique({ where: { id: "pc-home" } })).toBeNull();
      expect(
        await prisma.bot.findUnique({ where: { id: seat.botId }, select: { computerId: true } }),
      ).toEqual({ computerId: "pc-team" });
    }));
});
