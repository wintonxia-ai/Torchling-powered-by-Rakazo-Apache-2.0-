import { encodeLoginSecret } from "@rakazo/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isPersonalVaultScope,
  listBotSecrets,
  listVaultItems,
  loadCommandVariables,
  relabelVaultItem,
  resolveLoginFill,
  storeBotSecret,
} from "../bot-secrets.js";
import { fakeDatabase } from "../bot-secrets.test-support.js";
import { EncryptedSecretStore } from "../secrets.js";

vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordAuditEvent: vi.fn(async () => {}),
}));

const secretStore = new EncryptedSecretStore("test-only-encryption-key");

type WorkspaceModel = {
  personalWorkspaces: Array<{ org: string; uid: string; space: string }>;
  peersBySpace: Record<string, string[]>;
  bots: Array<{
    id: string;
    userId: string;
    spaceId: string;
    archived?: boolean;
    isPublic?: boolean;
  }>;
};

function companyVaultDb(model: WorkspaceModel) {
  const db = fakeDatabase();
  const baseQueryRaw = db.prisma.$queryRaw;
  (db.prisma as unknown as { $queryRaw: ReturnType<typeof vi.fn> }).$queryRaw = vi.fn(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes("torchling_governance.personal_workspaces")) {
        // When scope.botId is present: values = [botId, org, userId, spaceId]
        // When scope.botId is absent:  values = [org, userId, spaceId]
        const withBot = sql.includes("JOIN public.bots b");
        const [botId, org, uid, spaceId] = withBot
          ? [String(values[0]), String(values[1]), String(values[2]), String(values[3])]
          : [undefined, String(values[0]), String(values[1]), String(values[2])];
        const home = model.personalWorkspaces.find(
          (item) => item.org === org && item.uid === uid && item.space === spaceId,
        );
        if (!home) return [{ allowed: false }];
        const peers = (model.peersBySpace[spaceId] ?? []).filter((member) => member !== uid);
        if (peers.length > 0) return [{ allowed: false }];
        if (botId) {
          const bot = model.bots.find(
            (item) =>
              item.id === botId &&
              item.spaceId === spaceId &&
              item.userId === uid &&
              !item.archived &&
              !item.isPublic,
          );
          if (!bot) return [{ allowed: false }];
        }
        return [{ allowed: true }];
      }
      return (baseQueryRaw as (...args: unknown[]) => Promise<unknown>)(strings, ...values);
    },
  );
  return db;
}

describe("enterprise personal-space vault isolation (1+1)", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme-org");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const model: WorkspaceModel = {
    personalWorkspaces: [
      { org: "acme-org", uid: "emp-a", space: "home-a" },
      { org: "acme-org", uid: "emp-b", space: "home-b" },
    ],
    peersBySpace: {
      "home-a": ["emp-a"],
      "home-b": ["emp-b"],
      "project-1": ["emp-a", "emp-b"],
      "shared-org": ["emp-a", "emp-b"],
    },
    bots: [
      { id: "bot-a-main", userId: "emp-a", spaceId: "home-a" },
      { id: "bot-a-sub", userId: "emp-a", spaceId: "home-a" },
      { id: "bot-b-main", userId: "emp-b", spaceId: "home-b" },
      { id: "bot-project", userId: "emp-a", spaceId: "project-1" },
      { id: "bot-public", userId: "emp-a", spaceId: "shared-org", isPublic: true },
      { id: "bot-public-in-home", userId: "emp-a", spaceId: "home-a", isPublic: true },
    ],
  };

  it("shares Employee A vault across main bot and personal sub-bots while enforcing policy=off and ignoring per-bot limits", async () => {
    const db = companyVaultDb(model);
    const ownerA = { userId: "emp-a", spaceId: "home-a" };
    await storeBotSecret({
      prisma: db.prisma,
      secretStore,
      scope: ownerA,
      destination: {
        name: "corp-mail",
        origin: "https://mail.example.com",
        auth: { type: "login" },
      },
      plaintext: encodeLoginSecret({
        fields: [
          { label: "Username", value: "alice@example.com", hidden: false },
          { label: "Password", value: "super-secret-pass", hidden: true },
        ],
      }),
      title: "企业邮箱登录",
      // Client attempts to restrict to main bot only: company mode must ignore and force allBots=true.
      bots: { allBots: false, botIds: ["bot-a-main"] },
    });
    await storeBotSecret({
      prisma: db.prisma,
      secretStore,
      scope: ownerA,
      destination: {
        name: "blocked-key",
        origin: "https://api.example.com",
        auth: { type: "bearer" },
      },
      plaintext: "blocked-secret-value",
      policy: "off",
    });

    // Stale per-bot limit rows must be cleaned up on save and ignored on read.
    expect(db.limits()).toEqual([]);
    expect(db.assignments()).toEqual([]);

    const ownerItems = await listVaultItems(db.prisma, secretStore, ownerA);
    expect(ownerItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "corp-mail",
          title: "企业邮箱登录",
          allBots: true,
          botIds: [],
        }),
      ]),
    );

    // Even if legacy limit rows somehow exist in DB, usableVaultFields ignores them in company mode.
    const corpRow = db.rows().find((r) => r.name === "corp-mail")!;
    await db.prisma.vaultCredentialLimit.createMany({
      data: [{ userId: "emp-a", spaceId: "home-a", credentialId: corpRow.id }],
    });
    await db.prisma.vaultCredentialBot.createMany({
      data: [{ userId: "emp-a", spaceId: "home-a", credentialId: corpRow.id, botId: "bot-a-main" }],
    });

    const mainList = await listBotSecrets(db.prisma, secretStore, {
      ...ownerA,
      botId: "bot-a-main",
    });
    const subList = await listBotSecrets(db.prisma, secretStore, { ...ownerA, botId: "bot-a-sub" });
    expect(mainList.map((i) => i.name)).toEqual(["corp-mail"]);
    expect(subList.map((i) => i.name)).toEqual(["corp-mail"]);

    // Relabeling cleans up legacy per-bot limit rows.
    await relabelVaultItem(db.prisma, ownerA, "corp-mail", {
      bots: { allBots: false, botIds: ["bot-a-main"] },
    });
    expect(db.limits()).toEqual([]);
    expect(db.assignments()).toEqual([]);

    // Sub-bot can perform zero-plaintext blind login fill with redactions intact.
    const fill = await resolveLoginFill({
      prisma: db.prisma,
      secretStore,
      scope: { ...ownerA, botId: "bot-a-sub" },
      runId: "run-sub-1",
      name: "corp-mail",
      field: "Password",
    });
    expect(fill).toMatchObject({
      text: "super-secret-pass",
      hidden: true,
      origin: "https://mail.example.com",
      redactions: expect.arrayContaining(["super-secret-pass"]),
    });
  });

  it("enforces 100% cross-employee isolation so Employee B cannot read Employee A vault", async () => {
    const db = companyVaultDb(model);
    await storeBotSecret({
      prisma: db.prisma,
      secretStore,
      scope: { userId: "emp-a", spaceId: "home-a" },
      destination: { name: "emp-a-token", origin: "", auth: { type: "command" } },
      plaintext: "secret-a-token-value",
    });

    // Employee B in their own personal space sees nothing from Employee A.
    expect(
      await listBotSecrets(db.prisma, secretStore, {
        userId: "emp-b",
        spaceId: "home-b",
        botId: "bot-b-main",
      }),
    ).toEqual([]);

    // Employee B attempting to target Employee A's spaceId is rejected with empty set.
    expect(
      await listBotSecrets(db.prisma, secretStore, {
        userId: "emp-b",
        spaceId: "home-a",
        botId: "bot-b-main",
      }),
    ).toEqual([]);
    expect(await isPersonalVaultScope(db.prisma, { userId: "emp-b", spaceId: "home-a" })).toBe(
      false,
    );
    expect(await isPersonalVaultScope(db.prisma, { userId: "emp-a", spaceId: "home-a" })).toBe(
      true,
    );
  });

  it("blocks public service bots and multi-member project bots and seals spaceId=null account leaks", async () => {
    const db = companyVaultDb(model);
    // Seed both a personal-space credential and a legacy spaceId=null account-vault row.
    await storeBotSecret({
      prisma: db.prisma,
      secretStore,
      scope: { userId: "emp-a", spaceId: "home-a" },
      destination: {
        name: "home-login",
        origin: "https://portal.example.com",
        auth: { type: "login" },
      },
      plaintext: encodeLoginSecret({
        fields: [
          { label: "Username", value: "alice", hidden: false },
          { label: "Password", value: "home-pass-123", hidden: true },
        ],
      }),
    });
    await db.prisma.vaultCredential.create({
      data: {
        id: "legacy-null-row",
        userId: "emp-a",
        spaceId: null,
        name: "legacy-account-cmd",
        origin: "",
        auth: { type: "command" },
        ciphertext: (
          await secretStore.put("leaked-account-secret", {
            operationId: "op",
            traceId: "tr",
            userId: "emp-a",
            spaceId: "home-a",
            signal: new AbortController().signal,
          })
        ).ciphertext,
        policy: "allow",
      } as never,
    });

    // Multi-member project bot must get empty list, no command vars, and denied login fill.
    const projectScope = { userId: "emp-a", spaceId: "project-1", botId: "bot-project" };
    expect(await listBotSecrets(db.prisma, secretStore, projectScope)).toEqual([]);
    expect((await loadCommandVariables(db.prisma, secretStore, projectScope)).env).toEqual({});
    expect(
      await resolveLoginFill({
        prisma: db.prisma,
        secretStore,
        scope: projectScope,
        runId: "run-proj",
        name: "home-login",
        field: "Password",
      }),
    ).toEqual({ error: expect.stringContaining("unavailable") });

    // Public service bot (both in shared-org and catalog-listed in home-a) must get empty set.
    for (const pubScope of [
      { userId: "emp-a", spaceId: "shared-org", botId: "bot-public" },
      { userId: "emp-a", spaceId: "home-a", botId: "bot-public-in-home" },
    ]) {
      expect(await listBotSecrets(db.prisma, secretStore, pubScope)).toEqual([]);
      expect((await loadCommandVariables(db.prisma, secretStore, pubScope)).env).toEqual({});
    }

    // Even owner scope check for project / shared spaces returns false.
    expect(await isPersonalVaultScope(db.prisma, { userId: "emp-a", spaceId: "project-1" })).toBe(
      false,
    );
    expect(await isPersonalVaultScope(db.prisma, { userId: "emp-a", spaceId: "shared-org" })).toBe(
      false,
    );
  });
});
