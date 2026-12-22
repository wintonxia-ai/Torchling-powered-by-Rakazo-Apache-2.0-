import type { PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { enterpriseRouterModels } from "./router-account-models.js";

it("reads only the published enterprise router projection for the current company", async () => {
  const query = vi.fn().mockResolvedValue([]);
  expect(
    await enterpriseRouterModels({ $queryRaw: query } as unknown as PrismaClient, "org"),
  ).toEqual([]);
  const [parts, company] = query.mock.calls[0]!;
  expect(parts.join("?")).toContain('available_router_models WHERE "organizationId"=?');
  expect(company).toBe("org");
});
