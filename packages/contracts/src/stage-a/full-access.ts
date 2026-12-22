import { z } from "zod";
import { DigestSchema, IdSchema, UtcSchema } from "./common.js";
import {
  InstallationKindSchema,
  RuntimeClientVersionSchema,
  RuntimeEngineSchema,
  RuntimeProtocolSchema,
  supportsProtocol,
  validInstallation,
} from "./local-runtime.js";

const exact = IdSchema.regex(/^[^*?[\]{}]+$/);
export const FullAccessHostSchema = z
  .strictObject({
    orgId: exact,
    homeSpaceId: exact,
    userId: exact,
    deviceId: exact,
    nodeKind: z.literal("local"),
    agentId: RuntimeEngineSchema,
    protocolVersion: RuntimeProtocolSchema,
    version: RuntimeClientVersionSchema,
    binaryVersion: exact.optional(),
    installationKind: InstallationKindSchema,
    rootRef: DigestSchema,
    binaryDigest: DigestSchema,
    hostDigest: DigestSchema,
    bundleDigest: DigestSchema.optional(),
    companionDigest: DigestSchema.optional(),
    policyRevision: exact,
    expiresAt: UtcSchema,
    botId: exact.optional(),
    spaceId: exact.optional(),
    workId: z.uuid().optional(),
  })
  .refine(
    (h) =>
      supportsProtocol(h.agentId, h.protocolVersion) &&
      validInstallation(h.agentId, h.protocolVersion, h),
  );
export type FullAccessHost = z.infer<typeof FullAccessHostSchema>;
export function parseFullAccessHosts(value: string | undefined, now = Date.now()) {
  try {
    const rules = z
      .array(FullAccessHostSchema)
      .min(1)
      .max(512)
      .parse(JSON.parse(value ?? "[]"));
    for (const [i, h] of rules.entries()) {
      if (!(Date.parse(h.expiresAt) > now)) throw Error();
      for (const r of rules.slice(0, i)) {
        if (r.deviceId !== h.deviceId) continue;
        if (r.orgId !== h.orgId || r.homeSpaceId !== h.homeSpaceId || r.userId !== h.userId)
          throw Error();
        // A preview must select exactly one rule before a work order exists.
        if (
          r.agentId === h.agentId &&
          r.rootRef === h.rootRef &&
          (!r.botId || !h.botId || r.botId === h.botId) &&
          (!r.spaceId || !h.spaceId || r.spaceId === h.spaceId)
        )
          throw Error();
      }
    }
    return rules;
  } catch {
    throw Error("Invalid full access policy");
  }
}
