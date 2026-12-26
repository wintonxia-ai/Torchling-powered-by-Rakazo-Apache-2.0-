import type { PrismaClient } from "@rakazo/db";
import * as dbModule from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";
import { READ_ONLY_AGENT_TOOLS } from "../runs/tools/run-tool-selection.js";
import { agentToolDefinitions } from "../runtime/pi/tools/pi-runtime-tools.js";
import { partitionTools } from "../tools/builtin-tool-bridge.js";
import { executeStorageTool } from "./run-storage.js";
import { readOnlySpaceTools, spaceTools } from "./storage.tool-definition.js";

afterEach(() => {
  vi.restoreAllMocks();
});

it("presents only local file space tools through Pi and only lists and reads without writes", () => {
  const names = ["space_list", "space_read", "attachment_read", "space_write"];
  expect(partitionTools(spaceTools).listed.map((t) => t.name)).toEqual(names);
  expect(new Set(agentToolDefinitions(spaceTools).keys())).toEqual(new Set(names));
  expect(names.filter((n) => READ_ONLY_AGENT_TOOLS.has(n))).toEqual(names.slice(0, 3));
  expect(JSON.stringify(spaceTools)).not.toMatch(
    /refresh_token|access_token|client_secret|userId|botId/,
  );
});

it("normalizes empty storage args and returns 400 hints for non-UUID space/parent while keeping foreign UUIDs 403", async () => {
  vi.spyOn(dbModule, "companyWorkspaceOrg").mockReturnValue("org-1");
  const diskA = "11111111-1111-4111-8111-111111111111";
  const diskOther = "22222222-2222-4222-8222-222222222222";
  const ctx = {
    run: { id: "run-1", userId: "u-1", botId: "bot-1", spaceId: "space-1", trigger: "user" },
    bot: { id: "bot-1" },
    tools: { offered: [...readOnlySpaceTools] },
    deps: {
      prisma: {
        $queryRaw: vi.fn(async () => [
          {
            data: {
              spaces: [{ id: diskA, name: "500kW微盘", kind: "project", permission: "access" }],
            },
          },
        ]),
      } as unknown as PrismaClient,
    },
  } as never;

  const emptyArgs = await executeStorageTool(ctx, {
    name: "space_list",
    args: { space: "", parent: "", q: "" },
    finish: async (r: unknown) => r,
  } as never);
  expect(emptyArgs).toEqual({
    spaces: [{ id: diskA, name: "500kW微盘", kind: "project", permission: "access" }],
  });

  const nonUuidSpace = await executeStorageTool(ctx, {
    name: "space_list",
    args: { space: "500kW微盘" },
    finish: async (r: unknown) => r,
  } as never);
  expect(nonUuidSpace).toMatchObject({ status: 400 });

  const nonUuidParent = await executeStorageTool(ctx, {
    name: "space_list",
    args: { space: diskA, parent: "L2_合同" },
    finish: async (r: unknown) => r,
  } as never);
  expect(nonUuidParent).toMatchObject({ status: 400 });

  const foreignSpace = await executeStorageTool(ctx, {
    name: "space_list",
    args: { space: diskOther },
    finish: async (r: unknown) => r,
  } as never);
  expect(foreignSpace).toEqual({ error: "Storage access denied", status: 403 });
});
