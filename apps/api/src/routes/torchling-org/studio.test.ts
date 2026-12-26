import type { Prisma } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "../torchling-customer/http.js";
import { design, platformCatalog, validDesign } from "./catalog.js";
import { command, studio } from "./studio.js";

it("never accepts a service archive without the retirement receipt and confirmation", async () => {
  const input = {
    action: "archiveService",
    bot: "service",
    retirement: "60000000-0000-4000-8000-000000000003",
    confirm: true,
  };
  for (const patch of [
    { confirm: false },
    { retirement: undefined },
    { manager: true },
    { bot: "" },
  ]) {
    expect(command.safeParse({ ...input, ...patch }).success).toBe(false);
  }
  const query = vi
    .fn()
    .mockResolvedValueOnce([{ value: false }])
    .mockResolvedValueOnce([{ value: "CONFLICT" }])
    .mockResolvedValueOnce([{ value: true }]);
  const notify = vi.fn().mockResolvedValue(1);
  const archive = () =>
    studio(
      { $queryRaw: query, $executeRaw: notify } as unknown as Prisma.TransactionClient,
      "org",
      { sessionId: "session" } as Session,
      command.parse(input),
    );
  await expect(archive()).rejects.toMatchObject({ kind: "FORBIDDEN" });
  await expect(archive()).rejects.toMatchObject({ kind: "CONFLICT" });
  expect(notify).not.toHaveBeenCalled();
  await expect(archive()).resolves.toEqual({ archived: true });
  expect(notify).toHaveBeenCalledTimes(1);
});
describe("organization library", () => {
  it("offers four editable families backed by real bot and role identities", () => {
    for (const [family, min] of Object.entries({
      norms: 4,
      "bot-templates": 8,
      "role-templates": 10,
      "ai-org-templates": 3,
    })) {
      const items = platformCatalog.filter((t) => t.family === family);
      expect(items.length).toBeGreaterThanOrEqual(min);
      expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
      for (const item of items) {
        expect(validDesign(item.family, design.parse(item.design))).toBe(true);
        expect(item.revision).toBeGreaterThan(0);
        if (family === "ai-org-templates") {
          expect(item.design.members.length).toBeGreaterThanOrEqual(3);
          for (const seat of item.design.members)
            expect(platformCatalog.some((t) => t.id === seat.template)).toBe(true);
        }
      }
    }
  });
  it("refuses invalid blueprints and unknown template codes", () => {
    const item = platformCatalog.find((t) => t.family === "ai-org-templates")!;
    expect(
      validDesign(item.family, { ...item.design, members: item.design.members.slice(0, 1) }),
    ).toBe(false);
    expect(
      design.safeParse({ ...item.design, members: [{ name: "A", template: "BOT-001" }] }).success,
    ).toBe(false);
    expect(command.safeParse({ action: "detail", bot: "  " }).success).toBe(false);
  });
  it("uses the authenticated server catalog snapshot for provenance", async () => {
    const item = platformCatalog[0]!;
    const request = {
      action: "derive",
      family: item.family,
      source: item.id,
      version: item.revision,
    };
    expect(command.safeParse({ ...request, design: item.design }).success).toBe(false);
    const raw = vi.fn().mockResolvedValue([{ value: { revision: 1 } }]);
    const tx = { $queryRaw: raw } as unknown as Prisma.TransactionClient;
    await studio(tx, "org", { sessionId: "sid" } as Session, command.parse(request));
    expect(JSON.parse(raw.mock.calls[0]?.[3])).toMatchObject({
      design: item.design,
      origin: { id: item.id, version: item.revision },
    });
    await expect(
      studio(
        tx,
        "org",
        { sessionId: "sid" } as Session,
        command.parse({ ...request, version: item.revision + 1 }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("never maps a stale request to a new Bot and propagates denied design writes", async () => {
    const raw = vi
      .fn()
      .mockResolvedValueOnce([{ value: { team: null, bot: "fresh", replayed: true } }])
      .mockResolvedValueOnce([{ value: { code: "FORBIDDEN" } }]);
    const tx = { $queryRaw: raw } as unknown as Prisma.TransactionClient;
    const sid = { sessionId: "session" } as Session;
    const create = {
      action: "create",
      requestId: "82522890-9ca8-4076-a92a-24da5011c074",
      name: "编排助手",
      template: "BOT-002",
      templateRef: { kind: "platform", id: "BOT-002", revision: 1 },
      instructions: "核实任务状态",
    };
    expect(command.safeParse({ ...create, requestId: undefined }).success).toBe(false);
    await expect(studio(tx, "org", sid, command.parse(create))).resolves.toMatchObject({
      bot: "fresh",
      replayed: true,
    });
    await expect(
      studio(
        tx,
        "org",
        sid,
        command.parse({
          action: "save",
          revision: 0,
          family: "norms",
          design: platformCatalog[0]!.design,
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("checks an enabled enterprise version before reserving any Bot identity", async () => {
    const id = "f81d4fae-7dec-4ba0-a765-00a0c91e6bf6";
    const raw = vi.fn().mockResolvedValue([{ enabled: false }]);
    const tx = { $queryRaw: raw } as unknown as Prisma.TransactionClient;
    const create = {
      action: "create",
      template: "BOT-002",
      requestId: id,
      name: "项目助手",
      instructions: "核实项目状态",
    };
    const apply = (ref?: object) =>
      studio(
        tx,
        "org",
        { sessionId: "sid" } as Session,
        command.parse({ ...create, templateRef: ref }),
      );
    for (const ref of [
      undefined,
      { kind: "platform", id: "BOT-002", revision: 2 },
      { kind: "platform", id: "BOT-001", revision: 1 },
    ]) {
      await expect(apply(ref)).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(raw).not.toHaveBeenCalled();
    await expect(apply({ kind: "enterprise", id, revision: 3 })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(raw).toHaveBeenCalledOnce();
    expect(raw.mock.calls[0]?.slice(1)).toEqual([id, "bot-templates", 3, "BOT-002"]);
  });
  it("scopes the history request by family, identity and positive version", async () => {
    const op = {
      action: "history",
      family: "role-templates",
      id: "f81d4fae-7dec-4ba0-a765-00a0c91e6bf6",
      revision: 1,
    };
    expect(command.safeParse({ ...op, revision: 0 }).success).toBe(false);
    expect(command.safeParse({ ...op, org: "another" }).success).toBe(false);
    const raw = vi.fn().mockResolvedValue([{ value: { code: "FORBIDDEN" } }]);
    await expect(
      studio(
        { $queryRaw: raw } as unknown as Prisma.TransactionClient,
        "org",
        { sessionId: "sid" } as Session,
        command.parse(op),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(JSON.parse(raw.mock.calls[0]?.[3])).toEqual(op);
  });
});

it("writes and verifies an explicit private template appointment before recording the Bot", async () => {
  vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_READ", "0");
  const queries: string[] = [];
  const raw = vi.fn(async (sql: TemplateStringsArray, ...params: unknown[]) => {
    const q = sql.join("");
    if (q.includes("org_studio")) {
      const op = JSON.parse(String(params[2]));
      queries.push(op.action);
      return [{ value: op.action === "reserve" ? { team: null } : { bot: "new" } }];
    }
    if (q.includes("gov_save_roles")) {
      queries.push("appoint");
      expect(params[2]).toEqual(["ROLE-002"]);
      return [{ revision: 1 }];
    }
    if (q.includes("gov_private_roles")) {
      queries.push("read");
      return [{ revision: 1, roles: ["ROLE-002"] }];
    }
    if (q.includes("AS main")) return [{ main: false }];
    return [{ id: "new" }];
  });
  const tx = {
    $queryRaw: raw,
    bot: { create: async () => ({ id: "new" }), update: async () => ({}) },
    agentImport: { create: async () => ({}) },
    deploymentSettings: { findUnique: async () => null },
    computer: {
      findUnique: async () => null,
      upsert: async ({ create }: { create: object }) => ({ ...create, id: "computer" }),
    },
  } as unknown as Prisma.TransactionClient;
  const session = { sessionId: "test", actor: { userId: "owner", spaceId: "home" } } as Session;
  const op = command.parse({
    action: "create",
    requestId: "82522890-9ca8-4076-a92a-24da5011c074",
    name: "协调员",
    template: "BOT-002",
    templateRef: { kind: "platform", id: "BOT-002", revision: 1 },
    instructions: "核实",
    appointTemplateRole: true,
  });
  await studio(tx, "org", session, op);
  expect(queries).toEqual(["reserve", "appoint", "read", "record"]);
});

it("accepts empty instructions and derives default roles only from the authorized roster", async () => {
  expect(
    command.safeParse({
      action: "create",
      name: "空白",
      instructions: "",
      template: null,
      requestId: "60000000-0000-4000-8000-000000000007",
    }).success,
  ).toBe(true);
  const team = "60000000-0000-4000-8000-000000000008";
  const bots = [
    { id: "main", kind: "private", main: true },
    { id: "blank", kind: "private" },
    { id: "lead", kind: "team", team },
    { id: "judge", kind: "team", team },
    { id: "unknown", kind: "team", team },
    { id: "linked", kind: "team", team, linked: true },
    { id: "pending", kind: "team", team, pending: true },
    { id: "existing", kind: "private", main: true, roles: ["personal/123"] },
  ].map((b) => ({ roles: [], space: "team", ...b }));
  const raw = vi
    .fn()
    .mockResolvedValueOnce([{ value: { bots, teams: [{ id: team }] } }])
    .mockResolvedValueOnce([{ value: [] }])
    .mockResolvedValueOnce([{ id: team, is_default: true, pausedAt: new Date(0) }])
    .mockResolvedValueOnce([{ evolution_init_state: "paused" }]);
  const rows = ["lead", "judge", "linked", "pending"].map((botId, i) => ({
    botId,
    spaceId: "team",
    created: {
      templateOrigin: {
        templateId: i === 1 ? "BOT-E02" : "BOT-E01",
        role: { id: i === 1 ? "ROLE-012" : "ROLE-011" },
      },
    },
  }));
  const tx = {
    $queryRaw: raw,
    agentImport: { findMany: async () => rows },
    bot: { findMany: async () => [] },
  } as unknown as Prisma.TransactionClient;
  const data = await studio(
    tx,
    "org",
    { sessionId: "sid", actor: { userId: "owner" } } as Session,
    { action: "roster" },
  );
  expect(data).toMatchObject({
    teams: [{ id: team, isDefault: true, pausedAt: new Date(0).toISOString() }],
    evolutionInitState: "paused",
    bots: [["ROLE-001"], [], ["ROLE-011"], ["ROLE-012"], [], [], [], ["personal/123"]].map(
      (roles) => ({ roles }),
    ),
  });
});
