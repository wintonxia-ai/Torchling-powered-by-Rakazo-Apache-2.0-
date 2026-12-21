import type { OrganizationList } from "@rakazo/contracts";

export function homeOrganization(list: OrganizationList | undefined, home: string | null) {
  if (!home || !list) return undefined;
  const matches = list.organizations.filter(
    (org) => org.spaceIds.includes(home) || org.defaultSpaceId === home,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
