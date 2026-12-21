import { TORCHLING_PUBLIC_LINKS } from "@rakazo/contracts";

export { officeSkillCatalog as BUILTIN_AGENT_SKILLS } from "@rakazo/db/stage-a";

import { companyWorkspaceOrg } from "@rakazo/db";

export const usesTorchlingSkillCatalog = Boolean(companyWorkspaceOrg());

// Never expand the company workspace's automatic fetch permissions.
export const RAKAZO_DOCS_URLS: readonly string[] = usesTorchlingSkillCatalog
  ? []
  : [TORCHLING_PUBLIC_LINKS.explore];
