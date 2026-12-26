import { readFileSync } from "node:fs";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { checkCompanyRpc } from "./company-workspace-policy.js";

vi.mock("@rakazo/db", () => ({
  pendingAskIn: (msg: { blocks: string }) => ({ ask: msg.blocks }),
  isTextAnswerableAsk: (kind: string) => kind === "question",
  companyWorkspaceOrg: () => "org",
  companySpaces: async () => [
    { id: "team", kind: "ai-organization", manager: false },
    { id: "other", kind: "private", manager: true },
    { id: "managed", kind: "shared", manager: true },
    { id: "shared", kind: "shared", manager: false },
    { id: "project", kind: "project", manager: false },
    { id: "managed-project", kind: "project", manager: true },
  ],
}));
const actor = { userId: "member", spaceId: "team" } as Actor;
function run(path: string, owner = true, input: unknown = {}) {
  return checkCompanyRpc(
    { $queryRaw: async () => (owner ? [{ id: "team" }] : []) } as unknown as PrismaClient,
    actor,
    path.split("."),
    input,
  );
}
describe("physical thread write authority", () => {
  it.each(["send", "create", "rename", "archive", "restore"])(
    "applies direct send restrictions to %s",
    async (method) => {
      const check = (spaceId: string) =>
        checkCompanyRpc({} as PrismaClient, { ...actor, spaceId }, ["threads", method], {
          botId: "bot",
          threadId: "topic",
        });
      for (const id of ["shared", "managed", "invisible"])
        await expect(check(id)).rejects.toMatchObject({ code: "FORBIDDEN" });
      for (const id of ["other", "team", "project"])
        await expect(check(id)).resolves.toBeUndefined();
    },
  );
});
describe("company skill detail", () => {
  it("limits shared catalog listing to active members of the requested space", async () => {
    const findFirst = vi.fn(async (): Promise<{ role: string } | null> => ({ role: "member" }));
    const db = { spaceMember: { findFirst } } as unknown as PrismaClient;
    const diagnostic = {};
    const list = (input?: unknown) =>
      checkCompanyRpc(
        db,
        { ...actor, spaceId: "shared" },
        ["agentSkills", "list"],
        input,
        undefined,
        diagnostic,
      );
    await expect(list()).resolves.toEqual({ catalogOrg: "org" });
    await expect(list({ spaceId: "other" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(diagnostic).toEqual({ spaceKind: "shared", reasonCode: "SKILL_SCOPE_MISMATCH" });
    findFirst.mockResolvedValueOnce(null);
    await expect(list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(diagnostic).toEqual({ spaceKind: "shared", reasonCode: "MEMBERSHIP_INACTIVE" });
  });
  it.each(["project", "shared", "team"])(
    "restricts %s members to an active catalog read",
    async (spaceId) => {
      const member = { ...actor, spaceId };
      const findFirst = vi.fn(async (): Promise<{ role: string } | null> => ({ role: "member" }));
      const db = {
        spaceMember: { findFirst },
        member: { findFirst: async () => null },
        $queryRaw: async () => [],
      } as unknown as PrismaClient;
      const read = vi.fn(async () => {
        throw new Error("catalog lookup");
      });
      const check = (method: string, input: object) =>
        checkCompanyRpc(db, member, ["agentSkills", method], input, read);
      for (const input of [{ skillId: "published" }, { name: "Review" }]) {
        await expect(check("get", input)).rejects.toThrow("catalog lookup");
        expect(read).toHaveBeenLastCalledWith(member, input, "org");
      }
      for (const input of [{ spaceId: "other" }, { organizationId: "foreign" }]) {
        await expect(check("get", { ...input, skillId: "published" })).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
      }
      for (const action of ["create", "update", "remove", "setLifecycle"]) {
        await expect(check(action, { skillId: "published" })).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
      }
      findFirst.mockResolvedValueOnce(null);
      await expect(check("get", { skillId: "published" })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect(read).toHaveBeenCalledTimes(2);
    },
  );
});

describe("company action inbox", () => {
  it("allows an AI organization member to read their inbox without a management role", async () => {
    await expect(run("threads.actionInbox", false)).resolves.toBeUndefined();
  });

  it("keeps inbox reads within the current organization and authorized spaces", async () => {
    for (const spaceId of ["shared", "invisible"]) {
      await expect(
        checkCompanyRpc({} as PrismaClient, { ...actor, spaceId }, ["threads", "actionInbox"], {}),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    for (const input of [{ organizationId: "foreign" }, { spaceId: "invisible" }]) {
      await expect(run("threads.actionInbox", false, input)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    }
  });
});
describe("company bot lifecycle", () => {
  it("keeps cascading removal closed and limits archive and restore to eligible private bots", async () => {
    const query = vi.fn(async () => [{ id: "bot" }]);
    const check = (spaceId: string, op: string) =>
      checkCompanyRpc(
        { $queryRaw: query } as unknown as PrismaClient,
        { ...actor, spaceId },
        ["bots", op],
        { botId: "bot" },
      );
    for (const space of ["other", "team", "managed", "project"]) {
      for (const op of ["remove", "removePreview", "archive", "restore"]) {
        if (space === "other" && (op === "archive" || op === "restore")) continue;
        await expect(check(space, op)).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
    }
    expect(query).not.toHaveBeenCalled();
    for (const op of ["archive", "restore"]) {
      await expect(check("other", op)).resolves.toBeUndefined();
      query.mockResolvedValueOnce([]);
      await expect(check("other", op)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});
describe("AI organization catalog access", () => {
  it("requires an active owner for scoped catalog, content and board operations", async () => {
    for (const op of [
      "bots.templates",
      "marketplace.catalog",
      "artifacts.listSpace",
      "artifacts.getById",
      "artifacts.listVersions",
      "memory.list",
      "memory.budget",
      "boards.subscribe",
      "tickets.list",
      "tickets.create",
      "tickets.update",
      "tickets.remove",
      "tickets.comments",
      "tickets.comment",
    ]) {
      await expect(run(op)).resolves.toBeUndefined();
      await expect(run(op, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(run(op, true, { spaceId: "other" })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    }
  });
  it("rejects a shared working context and permits listings for an authorized project member", async () => {
    for (const spaceId of ["shared", "project", "invisible"]) {
      const check = (op: string) =>
        checkCompanyRpc(
          { member: { findFirst: async () => null } } as unknown as PrismaClient,
          { ...actor, spaceId },
          op.split("."),
          {},
        );
      for (const op of ["marketplace.catalog", "bots.templates"]) {
        if (spaceId !== "project")
          await expect(check(op)).rejects.toMatchObject({ code: "FORBIDDEN" });
        else await expect(check(op)).resolves.toBeUndefined();
      }
      for (const op of [
        "bots.createFromTemplate",
        "capabilities.list",
        "mcp.servers.list",
        "capabilities.install",
      ])
        await expect(check(op)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it("limits organization knowledge edits to the owner's own documents", async () => {
    for (const op of ["memory.search", "memory.create"]) {
      await expect(run(op, true, { scope: "user" })).resolves.toBeUndefined();
      await expect(run(op, true, { scope: "bot" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(run(op, false, { scope: "user" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    for (const action of ["update", "remove"]) {
      const findFirst = vi.fn().mockResolvedValueOnce({ id: "own" }).mockResolvedValueOnce(null);
      const db = {
        $queryRaw: async () => [{ id: "team" }],
        memoryDocument: { findFirst },
      } as unknown as PrismaClient;
      await expect(
        checkCompanyRpc(db, actor, ["memory", action], { documentId: "own" }),
      ).resolves.toBeUndefined();
      expect(findFirst).toHaveBeenCalledWith({
        where: { id: "own", spaceId: "team", userId: "member", scope: "user", botId: null },
        select: { id: true },
      });
      await expect(
        checkCompanyRpc(db, actor, ["memory", action], { documentId: "foreign" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it("keeps installed resources, writes and provider probes restricted", async () => {
    await expect(run("capabilities.catalogSearch", true, { query: "" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    for (const input of [{ query: "project" }, { query: "", usePublicCatalog: true }])
      await expect(run("capabilities.catalogSearch", true, input)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    for (const op of [
      "capabilities.sourcePresets",
      "capabilities.list",
      "mcp.servers.list",
      "mcp.assignments.list",
      "bots.createFromTemplate",
      "capabilities.install",
      "capabilities.remove",
      "mcp.servers.create",
      "mcp.assignments.set",
      "marketplace.review",
      "vault.list",
    ])
      await expect(run(op)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("AI organization member actions", () => {
  it("allows profile and appearance edits only by the active owner", async () => {
    const input = { botId: "mine", color: "purple", avatarSet: "organic" };
    await expect(run("bots.update", true, input)).resolves.toBeUndefined();
    await expect(run("botAvatars.generation")).resolves.toBeUndefined();
    for (const [op, data] of [
      ["bots.update", { botId: "mine", instructions: "new", expectedInstructions: "old" }],
      ["bots.restoreInstructions", { botId: "mine", versionId: "v", expectedInstructions: "new" }],
    ] as const) {
      await expect(run(op, true, data)).resolves.toBeUndefined();
      await expect(run(op, false, data)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    for (const patch of [
      { name: "changed" },
      { description: "card" },
      { description: "" },
      { voiceId: "nova" },
      { voiceId: null },
      { autoSpeak: true },
    ]) {
      const update = { botId: "mine", ...patch };
      await expect(run("bots.update", true, update)).resolves.toBeUndefined();
      await expect(run("bots.update", false, update)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(run("bots.update", true, { botId: "mine" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    for (const patch of [
      { description: null },
      { modelId: "x" },
      { modelCredentialId: "x" },
      { fleetManagement: true },
      { instructions: "x" },
      { autoSpeak: "yes" },
    ])
      await expect(run("bots.update", true, { ...input, ...patch })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    for (const op of [
      "bots.update",
      "botAvatars.generation",
      "threads.retry",
      "threads.answerToolQuestion",
    ])
      await expect(run(op, false, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(run("botAvatars.createDesigner")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("requires private home and target ownership even for a home manager", async () => {
    const check = (owned: boolean, input: unknown) =>
      checkCompanyRpc(
        { $queryRaw: async () => (owned ? [{ id: "mine" }] : []) } as unknown as PrismaClient,
        { ...actor, spaceId: "other" },
        ["bots", "update"],
        input,
      );
    for (const patch of [{ name: "name" }, { description: "card" }]) {
      const update = { botId: "mine", ...patch };
      await expect(check(true, update)).resolves.toBeUndefined();
      await expect(check(false, update)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(check(true, patch)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it("restricts retries and tool questions to direct member chats", async () => {
    for (const op of ["threads.retry", "threads.answerToolQuestion", "threads.clear"]) {
      await expect(run(op, true, { botId: "mine" })).resolves.toBeUndefined();
      await expect(run(op, true, { groupId: "group" })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    }
  });
  it("does not admit secret or approval requests through ordinary answers", async () => {
    for (const blocks of ["question", "secret", "approval", null]) {
      const db = {
        $queryRaw: async () => [{ id: "team" }],
        message: { findFirst: async () => blocks && { blocks } },
      };
      const attempt = checkCompanyRpc(db as unknown as PrismaClient, actor, ["threads", "answer"], {
        botId: "mine",
        messageId: "message",
        runId: "round",
      });
      if (blocks === "question") await expect(attempt).resolves.toBeUndefined();
      else await expect(attempt).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});

describe("company model settings", () => {
  const check = (spaceId: string, op: string, input: unknown, admin = true) =>
    checkCompanyRpc(
      {
        member: { findFirst: async () => (admin ? { id: "admin" } : null) },
      } as unknown as PrismaClient,
      { ...actor, spaceId },
      op.split("."),
      input,
    );
  it("rejects separate keys and overrides, including managed public spaces", async () => {
    for (const space of ["other", "team", "managed", "project"]) {
      for (const op of [
        "models.organizationConnections.create",
        "models.organizationConnections.select",
        "models.setDefault",
        "models.setBackups",
        "spaceSettings.setOverride",
        "bots.update",
      ]) {
        await expect(check(space, op, { modelCredentialId: "test" })).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
      }
      for (const op of [
        "models.connect",
        "models.beginOAuth",
        "models.setRole",
        "models.setMedia",
      ]) {
        for (const input of [{}, { scope: "space" }])
          await expect(check(space, op, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
        if (space !== "other")
          await expect(check(space, op, { scope: "account" })).rejects.toMatchObject({
            code: "FORBIDDEN",
          });
      }
    }
  });
  it("only allows the enterprise pool and public summaries in company mode", async () => {
    for (const op of [
      "models.connect",
      "models.beginOAuth",
      "models.setRole",
      "models.setMedia",
      "models.finishOAuth",
      "models.rename",
      "models.saveModelSettings",
      "models.disconnect",
      "models.submitOAuthCode",
      "models.completeOAuth",
      "models.cancelOAuth",
      "models.probeCatalog",
      "models.probeOpenAiCompatible",
      "models.credentials",
      "models.disconnectPreview",
      "models.backups",
      "models.role",
      "models.media",
      "models.forRole",
      "models.deployment.get",
      "models.deployment.update",
      "models.organizationConnections.list",
      "models.organizationConnections.remove",
      "models.future",
    ]) {
      await expect(check("other", op, { scope: "account" })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(check("other", op, { scope: "account" }, false)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    }
    for (const action of ["pool", "managePool"]) {
      const op = `models.organizationConnections.${action}`;
      await expect(check("other", op, {})).resolves.toBeUndefined();
      await expect(check("other", op, {}, false)).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: "企业云模型由管理员在「管理 → 智能权限」中统一管理。个人模型请绑定本机执行端。",
      });
    }
    await expect(check("team", "models.list", {}, false)).resolves.toBeUndefined();
  });
});

describe("AI organization instance memory", () => {
  const botInput = { scope: "bot", botId: "appointed" };
  it("only reads, searches and creates under the current owner's appointment", async () => {
    for (const op of ["memory.list", "memory.search", "memory.create", "memory.budget"]) {
      await expect(run(op, true, botInput)).resolves.toBeUndefined();
      await expect(run(op, false, botInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
      for (const mismatch of [
        { botId: "" },
        { scope: "user" },
        { spaceId: "other" },
        { groupId: "group" },
      ])
        await expect(run(op, true, { ...botInput, ...mismatch })).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
    }
  });
  it("requires document, user, space and Bot identity together on update and delete", async () => {
    const findFirst = vi.fn(async ({ where }) =>
      where.id === "current" &&
      where.botId === "appointed" &&
      where.spaceId === "team" &&
      where.userId === "member" &&
      where.scope === "bot"
        ? { id: "current" }
        : null,
    );
    const db = {
      $queryRaw: async () => [{ id: "team" }],
      memoryDocument: { findFirst },
    } as unknown as PrismaClient;
    for (const op of ["update", "remove"]) {
      const data = { botId: "appointed", documentId: "current" };
      const check = (params: object) => checkCompanyRpc(db, actor, ["memory", op], params);
      await expect(check(data)).resolves.toBeUndefined();
      for (const patch of [
        { botId: "sibling" },
        { documentId: "another" },
        { documentId: "" },
        { spaceId: "other" },
      ])
        await expect(check({ ...data, ...patch })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(run(`memory.${op}`, false, data)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});

it("allows batched mention reads without granting routine edits", async () => {
  await expect(
    run("routines.listForMentions", true, { botIds: ["a", "b", "c", "d", "e"] }),
  ).resolves.toBeUndefined();
  await expect(run("routines.create")).rejects.toThrow();
});

it("isolates the catalogue from foreign principals without granting table access", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const root = "../../../../yansheng/governance/";
  const sql = read(`${root}company-workspaces.sql`);
  const helper = sql.slice(
    sql.indexOf("FUNCTION torchling_governance.bot_principal_active"),
    sql.indexOf("-- Resolve the employee-facing"),
  );
  expect(helper).toContain("torchling_governance.rakazo_organization_binding ob");
  expect(helper).toContain("f.organization_id=ob.organization_id");
  expect(helper).toContain("ob.platform_organization_id=company");
  expect(helper).not.toMatch(/f\.organization_id\s*=\s*company/);
  expect(helper).toContain("STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp");
  expect(helper).toContain("OWNER TO tlowner");
  expect(helper).toContain("FROM PUBLIC");
  expect(helper).toContain("TO rakazo_app");
  expect(sql).toContain("bot_principal_active(org_id, b.id)");
  const online = read(`${root}prod-install/37-four-space-rbac-and-role-visibility.sql`);
  expect(online).toContain("principal.organization_id=ob.organization_id");
  expect(online).toContain("ob.platform_organization_id=company");
  expect(online).not.toContain("f.organization_id=company");
  const studio = read(`${root}organization/studio.sql`);
  expect(studio).not.toContain("f.organization_id=company");
  expect(studio.match(/f.organization_id=ob.organization_id/g)).toHaveLength(4);
  expect(studio.match(/ob.platform_organization_id=company/g)).toHaveLength(4);
  expect(read(`${root}organization/enterprise-bot-profile.sql`)).toContain(
    "f.organization_id=c.org",
  );
  const route = read("./company-workspaces.ts");
  expect(route).not.toContain("FROM torchling_governance.principals");
  expect(route).toContain("bot_principal_active(cw.org, b.id)");
  for (const file of [route, read("../torchling/mount.ts")])
    expect(file).toContain("publicBotProfileSql");
  expect(route).toContain('t."groupId" IS NULL AND t."externalConversationId" IS NULL');
});

describe("project profile capabilities", () => {
  const check = (path: string, input: object, spaceId = "managed-project") =>
    checkCompanyRpc(
      {
        member: { findFirst: async () => null },
        $queryRaw: async (_sql: TemplateStringsArray, ...args: unknown[]) =>
          args.includes("local") ? [{ id: "local" }] : [],
      } as unknown as PrismaClient,
      { ...actor, spaceId },
      path.split("."),
      input,
    );
  const denied = { code: "FORBIDDEN", status: 403 };
  it.each([
    "crossSpaceCommunication",
    "fleetManagement",
    "thinkingLevel",
    "disabledBuiltinTools",
    "modelId",
    "futureSetting",
    "enterprise_standard",
    "passport",
  ])("G1 blocks %s even alongside a safe field", async (key) => {
    await expect(
      check("bots.update", { botId: "local", name: "safe", [key]: false }),
    ).rejects.toMatchObject(denied);
  });
  it.each([
    "mcp.create",
    "mcp.list",
    "vault.create",
    "vault.list",
    "bots.setComputer",
    "bots.create",
    "memory.write",
    "memory.create",
    "memory.update",
    "memory.remove",
    "skills.bind",
    "bots.approve",
    "organizations.members.update",
  ])("G1 blocks %s", async (op) => {
    await expect(check(op, { botId: "local" })).rejects.toMatchObject(denied);
  });
  it("G2 rejects a different project by ID or space", async () => {
    await expect(check("bots.update", { botId: "other", name: "x" })).rejects.toMatchObject(denied);
    await expect(
      check("bots.update", { botId: "local", spaceId: "project", name: "x" }),
    ).rejects.toMatchObject(denied);
  });
  it("G3 denies project members", async () => {
    await expect(
      check("bots.update", { botId: "local", name: "x" }, "project"),
    ).rejects.toMatchObject(denied);
  });
  it("G4 rejects service identity and enterprise writes", async () => {
    await expect(check("bots.update", { botId: "service", name: "x" })).rejects.toMatchObject(
      denied,
    );
    for (const method of ["enterprise_standard", "passport.update", "enterpriseProfile.update"])
      await expect(check(method, { botId: "local" })).rejects.toMatchObject(denied);
  });
  it("supports identity and version-checked preferences", async () => {
    for (const patch of [
      { name: "new" },
      { teamChatRules: "group", teamChatAmbientEnabled: false },
      { color: "gray", avatarSet: "organic" },
      { description: "intro" },
      { instructions: "new", expectedInstructions: "old" },
    ])
      await expect(check("bots.update", { botId: "local", ...patch })).resolves.toBeUndefined();
    await expect(
      check("bots.restoreInstructions", {
        botId: "local",
        versionId: "v",
        expectedInstructions: "old",
      }),
    ).resolves.toBeUndefined();
  });
});
