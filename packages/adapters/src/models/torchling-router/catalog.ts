import type { PrismaClient } from "@rakazo/db";
import { selectedOrganizationModelConnection } from "../model-roles.js";
import { modelProviderAllowlist, modelProviderAllowed } from "../model-provider-allowlist.js";
import { modelAcceptsImageInput } from "../model-vision.js";
import { builtinVersion } from "./plugin.js";
type Reader = Pick<PrismaClient, "$queryRaw">;
export type RouterSetting = { base: string | null; version: string; revision: number };
export type RouterConnection = { id: string; label: string; provider: string; modelId: string };
/** Only published organization connections that this member can actually use. */
export async function routerVisionConnection(db: PrismaClient, org:string, scope:{spaceId:string;userId:string;botId:string}) {
  const candidates=await db.$queryRaw<(RouterConnection & {supportsImages:boolean})[]>`
    SELECT v.*,m."supportsImages" FROM torchling_governance.available_router_models v
    JOIN public.organization_model_connections m ON m.id=v.id WHERE v."organizationId"=${org}
    ORDER BY m."supportsImages" DESC,v.id`;
  for (const choice of candidates) {
    if (!modelProviderAllowed(modelProviderAllowlist(),choice.provider) ||
        !modelAcceptsImageInput(choice.provider,choice.modelId,choice.supportsImages)) continue;
    if (await selectedOrganizationModelConnection(db,scope,"organization:"+choice.id,choice.provider,choice.modelId))
      return choice;
  }
  return null;
}
export async function routerSettings(db: Reader, org: string): Promise<RouterSetting> {
  const [row] = await db.$queryRaw<
    RouterSetting[]
  >`SELECT base_connection AS base,version,revision FROM torchling_governance.router_settings WHERE org=${org}`;
  return row ?? { base: null, version: builtinVersion, revision: 0 };
}
export async function routerVersion(db: Reader, org: string, version: string) {
  const [row] = await db.$queryRaw<
    { source: string; digest: string }[]
  >`SELECT source,digest FROM torchling_governance.router_versions WHERE org IN ('',${org}) AND version=${version} ORDER BY org LIMIT 1`;
  return row;
}
export async function routerConnection(db: Reader, org: string, id: string) {
  const [row] = await db.$queryRaw<
    RouterConnection[]
  >`SELECT id, label,provider,"modelId" FROM torchling_governance.available_router_models WHERE "organizationId"=${org} AND id=${id}`;
  return row;
}
