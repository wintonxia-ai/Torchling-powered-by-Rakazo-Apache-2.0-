import type { ConnectionCatalogItem } from "@rakazo/contracts";
import { AgentImportCreateInput } from "@rakazo/contracts";
import { BOT_TEMPLATES, findBotTemplate } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import { managedAppCatalog } from "../account/onboarding.js";
import { createBotFromTemplate, templateAppCards, templatePlan } from "./bot-templates.js";

const entry = (connectorId: string, slug: string, name: string, connected: boolean) =>
  ({ connectorId, slug, name, logo: null, connected, noAuth: false }) as ConnectionCatalogItem;

describe("templateAppCards", () => {
  const briefing = { ...findBotTemplate("BOT-001")!, apps: ["gmail", "googlecalendar"] };

  it("asks only for apps no provider has connected, and skips apps the server lacks", () => {
    const cards = templateAppCards(briefing, [
      // One provider lists Gmail as not connected before another that has it connected.
      entry("first", "gmail", "Gmail", false),
      entry("second", "gmail", "Gmail", true),
      entry("first", "googlecalendar", "Google Calendar", false),
    ]);
    expect(cards).toEqual([
      expect.objectContaining({ kind: "app_connect", name: "Google Calendar", status: "pending" }),
    ]);
    expect(templateAppCards(briefing, [])).toEqual([]);
  });
});

it("keeps template import keys out of agent imports", () => {
  const request = {
    files: [{ path: "SOUL.md", content: "Calm." }],
    name: "Imported",
    selection: { instructions: [], memory: [], skills: [] },
  };
  expect(AgentImportCreateInput.safeParse({ ...request, importKey: "import-1234" }).success).toBe(
    true,
  );
  expect(
    AgentImportCreateInput.safeParse({ ...request, importKey: "template:morning-briefing" })
      .success,
  ).toBe(false);
});

it("leaves out a managed provider whose catalog never answers", async () => {
  const gmail = entry("second", "gmail", "Gmail", false);
  const connectors = {
    managedProviders: () => [
      { catalog: () => new Promise<never>(() => undefined) },
      { catalog: async () => [gmail] },
    ],
  } as never;
  const actor = { spaceId: "space-1", userId: "user-1" } as never;
  await expect(managedAppCatalog(connectors, actor, "test", undefined, 20)).resolves.toEqual([
    gmail,
  ]);
});

it("keeps templatePlan and createBotFromTemplate instructions blank instead of copying 6-section template text", async () => {
  for (const template of BOT_TEMPLATES) {
    const built = templatePlan(template, "Asia/Shanghai");
    expect(built.plan.instructions).toEqual([]);
  }
  const createBot = vi.fn(async (_actor: unknown, request: { instructions?: string }) => ({
    id: "bot-new",
    instructions: request.instructions ?? "",
  }));
  const tx = {
    agentImport: { updateMany: vi.fn(), create: vi.fn() },
    memoryDocument: { findMany: vi.fn(async () => []) },
    agentSkill: { findMany: vi.fn(async () => []) },
    mcpServer: { findMany: vi.fn(async () => []) },
    thread: { findFirstOrThrow: vi.fn(async () => ({ id: "thread-new" })) },
  };
  const services = {
    prisma: {
      agentImport: { findFirst: vi.fn(async () => null) },
      bot: { findMany: vi.fn(async () => []) },
      agentSkill: { findMany: vi.fn(async () => []) },
      mcpServer: { findMany: vi.fn(async () => []) },
    },
    createBot: vi.fn(
      async (
        actor: unknown,
        request: {
          instructions?: string;
          seed?: (tx: unknown, botId: string) => Promise<void>;
        },
      ) => {
        const bot = await createBot(actor, request);
        await request.seed?.(tx, bot.id);
        return bot;
      },
    ),
    findBot: vi.fn(),
    notify: vi.fn(async () => {}),
    hasModelConnection: vi.fn(async () => false),
    prepareModelKey: vi.fn(),
    writeModelKey: vi.fn(),
    prepareMcpServer: vi.fn(),
    insertMcpServer: vi.fn(),
    assertRoutineSchedule: vi.fn(),
    routineNextRunAt: vi.fn(),
    routineRowData: vi.fn(),
  } as unknown as Parameters<typeof createBotFromTemplate>[0];
  const actor = { spaceId: "space-1", userId: "user-1" } as Parameters<
    typeof createBotFromTemplate
  >[2];
  const briefing = findBotTemplate("BOT-001")!;
  const result = await createBotFromTemplate(services, async () => [], actor, {
    templateId: briefing.id,
    version: briefing.version,
  });
  expect(result.created).toBe(true);
  expect(createBot).toHaveBeenCalledWith(
    actor,
    expect.objectContaining({
      name: briefing.name,
      description: briefing.description,
      instructions: "",
    }),
  );
});
