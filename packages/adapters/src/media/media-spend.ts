import type { MediaCnyReceipt } from "@rakazo/adapter-kit";
import type { MediaModelRole } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";

/** What one generation on the owner's own key cost them, kept with the model usage. */
export interface OwnKeyMediaSpend {
  role: MediaModelRole;
  provider: string;
  model: string;
  /**
   * What it cost in micro-dollars: from the response, else the model's listed price when
   * `estimated`; absent when neither says.
   */
  costMicros?: number;
  estimated: boolean;
  receipt?: MediaCnyReceipt;
}

/**
 * Records the spend once per job. The row's operation kind names the media, which counts no
 * tokens; it is informational and never settles credits or limits.
 */
export async function recordOwnKeyMediaSpend(
  tx: Prisma.TransactionClient,
  run: { id: string; botId: string; userId: string; spaceId: string },
  jobId: string,
  spend: OwnKeyMediaSpend,
) {
  await tx.usageRecord.createMany({
    data: [
      {
        spaceId: run.spaceId,
        userId: run.userId,
        botId: run.botId,
        runId: run.id,
        parentRunId: run.id,
        provider: spend.provider,
        model: spend.model,
        currency: spend.receipt ? "cny" : "usd",
        costUsd:
          spend.receipt || spend.costMicros === undefined ? null : spend.costMicros / 1_000_000,
        costSource:
          spend.receipt?.source ??
          (spend.costMicros === undefined
            ? null
            : spend.estimated
              ? "catalog-estimate"
              : "provider-reported"),
        ...(spend.receipt
          ? {
              pricingVersion: spend.receipt.version,
              pricingSnapshot: {
                ...spend.receipt,
                kind: spend.role,
                costCny: spend.receipt.microsCny / 1e6,
              },
              usageSource: "media-receipt",
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
            }
          : {}),
        billing: companyWorkspaceOrg() ? "organization" : "api_key",
        operationKind: spend.role,
        callId: `media:${jobId}`,
      },
    ],
    skipDuplicates: true,
  });
}
