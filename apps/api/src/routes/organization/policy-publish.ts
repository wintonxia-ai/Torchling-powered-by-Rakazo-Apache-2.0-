import { inspectPersonalGovernance } from "@rakazo/db/stage-a";

export type { PublishedPolicyV1 } from "@rakazo/contracts/stage-a";
export const { compilePublishedPolicy, readPublishedPolicy } = inspectPersonalGovernance;
