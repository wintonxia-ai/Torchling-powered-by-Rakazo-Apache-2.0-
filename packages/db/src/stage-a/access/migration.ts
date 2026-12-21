import { z } from "zod";

const text = z.string().min(1);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const list = z.array(text);
const subject = z.strictObject({
  org: text,
  space: text,
  botId: text,
  template: text,
  templateRevision: z.int().nonnegative(),
  sourceRevision: text,
  original: z.base64(),
  templateHash: digest,
  splitAt: z.int().nonnegative(),
  selfHash: digest,
  active: list,
  revoked: list,
  skills: list,
  grants: list,
  models: list,
  deviceRefs: list,
  work: list,
  billing: list,
  memory: list,
  evidence: list,
  legacyPreset: text.optional(),
  personality: z.record(text, z.number()),
});
export type Existing = z.infer<typeof subject>;
export const exportSchema = z.strictObject({
  scope: text,
  revision: text,
  quiescent: z.boolean(),
  backupVerified: z.boolean(),
  recoveryVerified: z.boolean(),
  rows: z.array(subject).min(1),
});
export type Snapshot = z.infer<typeof exportSchema>;
