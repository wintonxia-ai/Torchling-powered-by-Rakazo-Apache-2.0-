import type { OverviewSpace } from "../../pages/auth/WorkspaceOverview";

export function botLabels(
  bots: readonly { id: string; name: string; spaceName?: string }[],
  roster?: OverviewSpace[],
) {
  const homes = new Map<string, string>();
  for (const space of roster ?? []) {
    const name = {
      private: "私人空间",
      project: "项目　" + space.name,
      shared: "公共　" + space.name,
      "ai-organization": "AI 组织　" + space.name,
    }[space.kind];
    for (const b of space.bots) homes.set(b.id, name);
  }
  const byId = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const b of [...bots].sort((a, b) => a.id.localeCompare(b.id))) {
    const home = b.spaceName || homes.get(b.id) || "归属待核实";
    const key = JSON.stringify([b.name, home]);
    const order = (seen.get(key) ?? 0) + 1;
    seen.set(key, order);
    byId.set(b.id, order === 1 ? home : home + "　" + order);
  }
  return byId;
}
