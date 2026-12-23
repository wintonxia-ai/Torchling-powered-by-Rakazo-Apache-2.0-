import { TORCHLING_PUBLIC_LINKS } from "@rakazo/contracts";

import { legacySkillAliases, officeCatalogFor } from "@rakazo/db/stage-a";
/** Legacy catalog API identifies immutable read-only records by their original wire ID. */
export const BUILTIN_AGENT_SKILLS = officeCatalogFor().map((skill) => ({
  ...skill,
  id: legacySkillAliases.find((x) => x.target === skill.id)?.id ?? skill.id,
}));

import { companyWorkspaceOrg } from "@rakazo/db";

export const usesTorchlingSkillCatalog = Boolean(companyWorkspaceOrg());

// Never expand the company workspace's automatic fetch permissions.
export const RAKAZO_DOCS_URLS: readonly string[] = usesTorchlingSkillCatalog
  ? []
  : [TORCHLING_PUBLIC_LINKS.explore];
