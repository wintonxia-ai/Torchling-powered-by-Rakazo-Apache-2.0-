import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";

// Workbench topics are optional. The SQL adapter keeps this reader usable on
// installations where workbench_exclusions has not yet been provisioned.
export async function composerExclusions(
  db: Pick<PrismaClient, "$queryRaw">,
  id: string,
  user: string,
  bot: string,
) {
  const org = companyWorkspaceOrg();
  if (!org) return new Set<string>();
  const rows = await db.$queryRaw<
    { entry: string }[]
  >`SELECT unnest(torchling_governance.composer_omissions(${org},${user},${bot},'thread',${id})) AS entry`;
  return new Set(rows.map((r) => r.entry));
}
