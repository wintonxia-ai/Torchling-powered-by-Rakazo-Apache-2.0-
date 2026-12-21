import { describe, expect, it } from "vitest";
import { mcpToolAllowed, resolveEffectiveMcpPolicy } from "./mcp-tool-permissions.js";

describe("effective MCP permissions", () => {
  it("keeps server restrictions when an assignment asks for broader access", () => {
    const broader = { exposureMode: "always", readOnlyOnly: false };
    for (const server of [{ enabled: false }, { enabled: true, defaultExposureMode: "off" }]) {
      const policy = resolveEffectiveMcpPolicy(server, broader);
      expect(policy).toEqual({ exposureMode: "off", readOnlyOnly: true });
      expect(
        mcpToolAllowed(
          { allowAllTools: true, allowedTools: [] },
          { name: "audit", readOnly: true },
          policy,
        ),
      ).toBe(false);
    }
    expect(
      resolveEffectiveMcpPolicy(
        { enabled: true, defaultExposureMode: "catalog", readOnlyOnly: true },
        broader,
      ),
    ).toEqual({ exposureMode: "catalog", readOnlyOnly: true });
  });

  it("requires an explicit boolean hint and intersects it with the allowlist", () => {
    const policy = resolveEffectiveMcpPolicy({ enabled: true }, { readOnlyOnly: true });
    const assignment = { allowAllTools: false, allowedTools: ["audit"] };
    expect(mcpToolAllowed(assignment, { name: "audit", readOnly: true }, policy)).toBe(true);
    expect(mcpToolAllowed(assignment, { name: "other", readOnly: true }, policy)).toBe(false);
    for (const readOnly of [undefined, false, "true" as never])
      expect(mcpToolAllowed(assignment, { name: "audit", readOnly }, policy)).toBe(false);
    expect(mcpToolAllowed({ ...assignment, readOnlyOnly: true }, "audit")).toBe(false);
  });
});
