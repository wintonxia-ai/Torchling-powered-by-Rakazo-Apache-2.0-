import type { McpExposureMode } from "@rakazo/contracts";

export type { McpExposureMode } from "@rakazo/contracts";

type Overrides = { exposureMode?: string | null; readOnlyOnly?: boolean | null };
type Assignment = Overrides & { allowAllTools: boolean; allowedTools: unknown };
export type EffectiveMcpPolicy = { exposureMode: McpExposureMode; readOnlyOnly: boolean };

export function resolveEffectiveMcpPolicy(
  server: { enabled: boolean; defaultExposureMode?: string; readOnlyOnly?: boolean },
  assignment?: Overrides,
): EffectiveMcpPolicy {
  const mode = server.defaultExposureMode ?? "always";
  const requested = assignment?.exposureMode ?? mode;
  if (
    !server.enabled ||
    (mode !== "always" && mode !== "catalog") ||
    (requested !== "always" && requested !== "catalog")
  ) {
    return { exposureMode: "off", readOnlyOnly: true };
  }
  return {
    exposureMode: mode === "catalog" ? "catalog" : requested,
    readOnlyOnly: server.readOnlyOnly === true || assignment?.readOnlyOnly === true,
  };
}

export function mcpNameAllowed(assignment: Assignment, name: string): boolean {
  return (
    assignment.allowAllTools ||
    (Array.isArray(assignment.allowedTools) && assignment.allowedTools.includes(name))
  );
}

/** A name supplied by a protocol bridge carries no evidence of read-only behavior. */
export function mcpToolAllowed(
  assignment: Assignment,
  tool: string | { name: string; readOnly?: boolean },
  policy: EffectiveMcpPolicy = resolveEffectiveMcpPolicy({ enabled: true }, assignment),
): boolean {
  if (policy.exposureMode === "off") return false;
  if (policy.readOnlyOnly && (typeof tool === "string" || tool.readOnly !== true)) return false;
  return mcpNameAllowed(assignment, typeof tool === "string" ? tool : tool.name);
}

/** A continuation can confirm a different action every time it runs. */
export function mcpContinuationApproval(toolName: string) {
  return toolName.trim().toLowerCase() === "resume"
    ? { explicitApproval: true, readOnly: false }
    : {};
}
