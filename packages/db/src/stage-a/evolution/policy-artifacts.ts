import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PolicyTuning, PublishedPolicyV1 } from "@rakazo/contracts/stage-a";
import * as stageA from "@rakazo/contracts/stage-a";
import { z } from "zod";
import type { EvolutionDB } from "./rollout.js";
import { EvolutionError } from "./rollout.js";

export type { PublishedPolicyV1 };

const sha = (s: string) => hash("sha256", s);
export function compilePublishedPolicy(
  content: string,
  tuning: PolicyTuning = stageA.policyDefaults,
) {
  const p = stageA.draftPolicy(content, tuning);
  const issue = stageA.checkPolicyDraft(p, stageA).find(stageA.blocksPublication);
  if (issue) throw new EvolutionError(400, issue.code, issue.field + " · " + issue.hint);
  return {
    content: p.content,
    digest: p.digest,
    digestSha256: sha(p.digest),
    rules: { ...p.rules, sourceSha256: sha(p.content) },
    origin: p.rules.origin,
    rulesSchemaVersion: p.rules.schemaVersion,
  };
}

const row = z.object({
  org: z.string(),
  revision: z.int().positive(),
  version: z.string(),
  enabled: z.boolean(),
  content: z.string(),
  origin: z.enum(["system_baseline", "enterprise_custom"]).nullable(),
  compiled_digest: z.string().nullable(),
  compiled_digest_sha256: z.string().nullable(),
  compiled_rules: z.unknown(),
  rules_schema_version: z.string().nullable(),
});
export async function readPublishedPolicy(
  db: EvolutionDB,
  orgId: string,
  scopeBotId?: string,
): Promise<PublishedPolicyV1 | null> {
  const scope = await db.query(
    `SELECT 1 WHERE current_setting('app.org_id',true)=$1 AND current_setting('app.rls_bypass',true)='off' AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON m."userId"=u.id WHERE m."organizationId"=$1 AND u.id=current_setting('app.user_id',true) AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member'))`,
    [orgId],
  );
  if (scope.rowCount !== 1) throw new EvolutionError(403, "POLICY_SCOPE", "规范读取授权不足。");
  const result = await db.query(
    "SELECT * FROM torchling_governance.policy_current_v1 WHERE org=$1",
    [orgId],
  );
  if (result.rowCount === 0) return null;
  const r = row.parse(result.rows[0]);
  if (r.org !== orgId) throw new EvolutionError(403, "POLICY_SCOPE", "规范租户不匹配。");
  if (!r.enabled) {
    const digest = stageA.defaultStandardDigest;
    return {
      org: orgId,
      orgId,
      revision: r.revision,
      version: r.version,
      state: "disabled",
      enabled: false,
      origin: "system_baseline",
      digest,
      digestSha256: sha(digest),
      sourceSha256: sha(stageA.defaultStandardBody),
      rules: stageA.baselineRulesV1,
      rulesSchemaVersion: "policy-rules.v1",
      schemaVersion: "policy-rules.v1",
      charterRef: null,
      specRefs: [],
      basisDigest: sha(JSON.stringify([orgId, r.revision, false, sha(digest)])),
    };
  }
  if (!r.origin) throw new EvolutionError(409, "LEGACY_POLICY", "旧版规范须由管理员重新发布。");
  const sourceSha256 = sha(r.content);
  const baseline = {
    content: stageA.defaultStandardBody,
    digest: stageA.defaultStandardDigest,
    rules: stageA.baselineRulesV1,
  };
  const tuning =
    r.origin === "enterprise_custom" ? stageA.policyTuningFromRules(r.compiled_rules) : null;
  const expected = tuning ? compilePublishedPolicy(r.content, tuning) : baseline;
  if (
    r.content !== expected.content ||
    r.compiled_digest === null ||
    r.compiled_digest_sha256 !== sha(r.compiled_digest) ||
    r.rules_schema_version !== "policy-rules.v1" ||
    !isDeepStrictEqual(r.compiled_rules, expected.rules) ||
    (r.compiled_digest !== expected.digest &&
      (!tuning || r.compiled_digest !== stageA.legacyDraftPolicy(r.content, tuning).digest))
  )
    throw new EvolutionError(409, "HCL-001", "规范产物校验失败。");
  const refs = scopeBotId
    ? await db.query<{ kind: string; id: string; revision: number; digest: string }>(
        "SELECT * FROM torchling_governance.policy_refs_v1($1,$2)",
        [orgId, scopeBotId],
      )
    : { rows: [] };
  const parsed = refs.rows.map((item) =>
    z
      .object({
        kind: z.enum(["charter", "bot_specs"]),
        id: z.string(),
        revision: z.int().positive(),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .parse(item),
  );
  const charterRef = parsed.find((x) => x.kind === "charter") ?? null;
  const specRefs = parsed.filter((x) => x.kind === "bot_specs");
  const basisDigest = sha(
    JSON.stringify([
      orgId,
      r.revision,
      r.enabled,
      r.origin,
      r.compiled_digest_sha256,
      sourceSha256,
      expected.rules,
      scopeBotId,
      charterRef,
      specRefs,
    ]),
  );
  return {
    org: orgId,
    state: "published",
    schemaVersion: "policy-rules.v1",
    charterRef,
    specRefs,
    basisDigest,
    orgId,
    revision: r.revision,
    version: r.version,
    enabled: true,
    origin: r.origin,
    digest: r.compiled_digest,
    digestSha256: r.compiled_digest_sha256,
    sourceSha256,
    rules: expected.rules,
    rulesSchemaVersion: r.rules_schema_version,
  };
}
