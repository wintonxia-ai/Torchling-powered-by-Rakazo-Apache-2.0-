import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { checkCompanyRpc } from "../routes/company-workspace-policy.js";
import { readUsageBreakdown } from "./usage-breakdown.js";

const scope = vi.hoisted(() => ({
  visible: [
    { id: "home", kind: "private", manager: true },
    { id: "shared", kind: "shared", manager: false },
    { id: "project", kind: "project", manager: false },
    { id: "team", kind: "ai-organization", manager: false },
  ],
  system: vi.fn(),
}));
vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "company",
  companySpaces: async () => scope.visible,
  runAsSystem: scope.system,
}));
const actor = { userId: "member", spaceId: "home" } as Actor;
const denied = { code: "FORBIDDEN" };
const db = { $queryRaw: async () => scope.visible } as unknown as PrismaClient;
const rpc = (item: Actor, op: string, input: unknown) =>
  checkCompanyRpc(db, item, op.split("."), input);

describe("company usage breakdown", () => {
  it("admits only the personal report from an allowed context for each visible space", async () => {
    for (const spaceId of ["home", "project", "team"]) {
      const current = { ...actor, spaceId };
      for (const target of scope.visible) {
        await expect(
          rpc(current, "usage.breakdown", { spaceId: target.id }),
        ).resolves.toBeUndefined();
      }
      for (const op of [
        "usage.breakdown.export",
        "usage.adjust",
        "models.setRole",
        "models.connect",
        "spaceSettings.setOverride",
      ]) {
        await expect(rpc(current, op, { spaceId: "shared" })).rejects.toMatchObject(denied);
      }
    }
  });
  it("keeps visibility, active context and organization checks in front of the exception", async () => {
    for (const input of [{ spaceId: "hidden" }, { spaceId: "shared", organizationId: "another" }]) {
      await expect(rpc(actor, "usage.breakdown", input)).rejects.toMatchObject(denied);
    }
    for (const spaceId of ["shared", "hidden"]) {
      await expect(
        rpc({ ...actor, spaceId }, "usage.breakdown", { spaceId: "home" }),
      ).rejects.toMatchObject(denied);
    }
  });
  it("rechecks revoked filters and current context before system aggregation", async () => {
    const read = (spaceId: string, filter?: string) =>
      readUsageBreakdown(db, { ...actor, spaceId }, { range: "30d", spaceId: filter });
    await expect(read("home", "revoked")).rejects.toMatchObject(denied);
    await expect(read("revoked", "project")).rejects.toMatchObject(denied);
    await expect(read("shared")).rejects.toMatchObject(denied);
    expect(scope.system).not.toHaveBeenCalled();
  });
});
