import type { RouterConnection } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";

export function enterpriseRouterModels(tx: Pick<PrismaClient, "$queryRaw">, org: string) {
  return tx.$queryRaw<RouterConnection[]>`SELECT id,label,provider,"modelId"
    FROM torchling_governance.available_router_models WHERE "organizationId"=${org} ORDER BY label,id`;
}
