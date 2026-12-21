import type { PrismaClient } from "@rakazo/db";

type Policy = {
  mode: "auto_review" | "run_all";
  ask: string[];
  never: string[];
  connectors: string[];
};
// Natural-language presets are conservative. Only exact tool ids can waive a review.
const askPresets: Record<string, RegExp> = {
  删除空间文件:
    /(?:delete|remove|trash|unlink)[_.-].*(?:file|artifact|document|folder)|(?:file|artifact|document|folder)[_.-].*(?:delete|remove|trash|unlink)/,
  跨组织外发: /(?:^|[_.-])(?:send|forward|share|publish|post)(?:[_.-]|$)/,
  修改线上配置: /(?:^|[_.-])(?:deploy|configure|update_settings|write_config|publish)(?:[_.-]|$)/,
};
export function ruleAction(policy: Policy, tools: string[], connector: string) {
  const names = tools.map((t) => t.toLowerCase());
  const matches = (rule: string) =>
    names.includes(rule.toLowerCase()) ||
    rule.toLowerCase() === connector.toLowerCase() ||
    (Object.hasOwn(askPresets, rule) && names.some((name) => askPresets[rule]?.test(name)));
  if (policy.ask.some(matches)) return "ask";
  if (
    policy.mode === "run_all" ||
    policy.connectors.includes(connector) ||
    (names.length > 0 && names.every((t) => policy.never.some((r) => r.toLowerCase() === t)))
  )
    return "allow";
  return "auto";
}
export async function organizationGate(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: { userId: string; spaceId: string },
  tools: string[],
  connector: string,
) {
  const [row] = await db.$queryRaw<
    { policy: Policy | null }[]
  >`SELECT torchling_governance.org_action_policy(${org},${scope.userId},${scope.spaceId}) AS policy`;
  return row?.policy ? ruleAction(row.policy, tools, connector) : undefined;
}

/** A workspace waiver never changes an application-level mandatory gate to "never". */
export function workspaceMode(
  rule: ReturnType<typeof ruleAction> | undefined,
  mandatory: boolean,
  unidentified: boolean,
) {
  if (rule === "ask") return "ask";
  if (rule === "allow" && !mandatory && !unidentified) return "never";
  return rule ? "auto" : undefined;
}
