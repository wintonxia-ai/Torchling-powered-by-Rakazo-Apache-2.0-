import { z } from "zod";
import { DescriptionSchema, DigestSchema, IdSchema, TextSchema, UtcSchema } from "./common.js";

export const HarnessKidSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const dimension = DescriptionSchema.max(3100).refine((s) => s.trim().length > 0);
export const HarnessDimensionsSchema = z
  .strictObject({
    d1: dimension,
    d2: dimension,
    d3: dimension,
    d4: TextSchema.max(1200),
    basisDigest: DigestSchema,
  })
  .refine((value) => new TextEncoder().encode(harnessPrefix(value)).length <= 3100)
  .readonly();
export type HarnessDimensions = z.infer<typeof HarnessDimensionsSchema>;

// Byte fallback gives a conservative upper bound even for uncommon Unicode.
export function harnessPrefix({
  d1,
  d2,
  d3,
  d4,
}: Record<"d1" | "d2" | "d3" | "d4", string>): string {
  return [d1, d2, d3, d4].filter(Boolean).join("\n\n");
}

export const HarnessClaimsSchema = z.strictObject({
  version: z.literal(1),
  alg: z.literal("Ed25519"),
  kid: HarnessKidSchema,
  nonce: z.uuidv4(),
  issuedAt: UtcSchema,
  expiresAt: UtcSchema,
  connectionId: IdSchema,
  protocolVersion: IdSchema,
  admissionDigest: DigestSchema,
  scopeDigest: DigestSchema,
  inputDigest: DigestSchema,
  historyDigest: DigestSchema,
  dimensions: HarnessDimensionsSchema,
});
export type HarnessClaims = z.infer<typeof HarnessClaimsSchema>;
export const HarnessEnvelopeV1Schema = HarnessClaimsSchema.extend({
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).readonly();
export type HarnessEnvelopeV1 = z.infer<typeof HarnessEnvelopeV1Schema>;

// Sign the entire immutable dispatch, including grant/profile, lease, spec and every step layer.
// Both peers already use the same recursively key-sorted JSON SHA-256 for dispatch digests.
// The canonical signature input is a fixed tuple of strings with a separate domain.
export function harnessPreimage(claims: HarnessClaims, bodyDigest: string) {
  const c = HarnessClaimsSchema.parse(claims);
  const { d1, d2, d3, d4, basisDigest } = c.dimensions;
  return new TextEncoder().encode(
    "torchling/harness-envelope/v1\0" +
      JSON.stringify([
        c.version,
        c.alg,
        c.kid,
        c.nonce,
        c.issuedAt,
        c.expiresAt,
        c.connectionId,
        c.protocolVersion,
        c.admissionDigest,
        c.scopeDigest,
        c.inputDigest,
        c.historyDigest,
        basisDigest,
        d1,
        d2,
        d3,
        d4,
        DigestSchema.parse(bodyDigest),
      ]),
  );
}
