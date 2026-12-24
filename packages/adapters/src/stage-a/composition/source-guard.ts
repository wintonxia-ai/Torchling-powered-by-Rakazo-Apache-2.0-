import type { Constraint, PolicyLayer, Scope } from "@rakazo/contracts/stage-a";
import {
  compiledPolicyLayer,
  lintPolicy,
  PublishedArtifactSchema,
  policySha256,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";

import { inspectPersonalGovernance } from "@rakazo/db/stage-a";
import { baselinePolicy, platformFloor } from "../access/position.prompt.js";
import { reference } from "../intent/digest.js";

type Source = { id: string; revision: string; content: string };

type ReadRow = Source & {
  org?: string;
  enabled?: boolean;
  artifact_columns?: number;
  has_charter_artifacts?: boolean;
  origin?: unknown;
  compiled_digest?: unknown;
  compiled_digest_sha256?: unknown;
  compiled_rules?: unknown;
  rules_schema_version?: unknown;
  source_sha256?: unknown;
};
type Verified = {
  digest: string;
  rules?: PolicyLayer;
  origin: string;
  binding: string;
  boundContent?: boolean;
};
const verified = new WeakMap<Source, Verified>();
const published = new WeakSet<Source>();
export function currentPolicy(sources: readonly Source[]) {
  const layer = sources.flatMap((x) => verified.get(x)?.rules ?? [])[0];
  return layer && structuredClone(layer);
}
export function hasPublishedPolicy(sources: readonly Source[]) {
  return sources.some((x) => published.has(x) && verified.get(x)?.origin !== "system_baseline");
}
function invalidSource(): never {
  throw new ClientError("CONFLICT", "规范来源、修订或摘要校验失败");
}
function verifyArtifact(row: ReadRow, scope: Scope, source: Source) {
  if (
    [
      row.origin,
      row.compiled_digest,
      row.compiled_digest_sha256,
      row.compiled_rules,
      row.rules_schema_version,
    ].every((x) => x == null)
  )
    return;
  const artifact = {
    org: row.org,
    revision: row.revision,
    origin: row.origin,
    digest: row.compiled_digest,
    digestSha256: row.compiled_digest_sha256,
    rules: row.compiled_rules,
    schemaVersion: row.rules_schema_version,
  };
  if (lintPolicy({ artifact, expected: { org: scope.orgId, revision: source.revision } }).length)
    invalidSource();
  const a = PublishedArtifactSchema.parse(artifact);
  if (a.rules.sourceSha256 && policySha256(source.content) !== a.rules.sourceSha256)
    invalidSource();
  verified.set(source, {
    boundContent: !!a.rules.sourceSha256,
    digest: a.digest,
    rules: compiledPolicyLayer(a.rules),
    origin: a.origin,
    binding: policySha256(JSON.stringify(a)),
  });
}
const baseline = Object.freeze({ id: "enterprise", revision: "0", content: baselinePolicy });
export function sourceBasis(sources: readonly Source[]) {
  return sources.map((x) => {
    const artifact = verified.get(x);
    return reference(x.id, x.revision, artifact ? [x.content, artifact.binding] : x.content);
  });
}
export function defaultPolicy(sources: readonly Source[]) {
  return sources.includes(baseline) ? baselinePolicy : "";
}
// A compiled prompt may truncate a format instruction. Only inspect the original
// when it belongs to this publication (and matches its artifact, if present).
export function replyPolicy(sources: readonly Source[]) {
  const source = sources.find((x) => published.has(x));
  if (!source) return "";
  const artifact = verified.get(source);
  return !artifact || artifact.boundContent ? source.content : artifact.digest;
}
// Only a freshly read tenant row can contribute a trusted cloud policy.
// Keep both ends of a long publication within the native prompt budget.
export function cloudPolicy(sources: readonly Source[]) {
  const source = sources.find((x) => published.has(x));
  if (!source) return defaultPolicy(sources);
  const trusted = verified.get(source);
  if (trusted) return trusted.digest;
  const points = Array.from(source.content.trim());
  const body =
    points.length <= 480
      ? points.join("")
      : points.slice(0, 240).join("") + "\n…\n" + points.slice(-239).join("");
  return (
    "【现行企业规范】\n" +
    body +
    "\n【答复前核对】逐条执行以上规范，尤其核对每次回复要求的格式和结尾。历史消息不改变现行规范。"
  );
}
export function policySlot(sources: readonly Source[], terminal = false) {
  const enterprise = sources.find((x) => published.has(x));
  const d1 = terminal && enterprise && !verified.has(enterprise) ? "" : cloudPolicy(sources);
  const charters = sources.flatMap((x) =>
    x.id === "enterprise" ? [] : (verified.get(x)?.digest ?? []),
  );
  return [d1, ...charters].filter(Boolean).join("\n");
}
export function platformSlot(sources: readonly Source[]) {
  return [platformFloor, policySlot(sources)].filter(Boolean).join("\n\n");
}

export async function activeSources(
  db: Pick<PoolClient, "query">,
  s: Scope,
  approved?: { revision: string; content: string; approvedBy: string },
) {
  // Publication is immediate. published_at is an audit timestamp, not a scheduled
  // activation time. A committed revision must also win across a clock correction.
  // The original role has column grants. A whole-row JSON conversion would
  // either fail on old installations or require broader privileges.
  const result = await db.query<ReadRow>(
    `(select 'enterprise' as id,revision::text,content,org,enabled,
       (select count(*)::int from pg_catalog.pg_attribute where attrelid='torchling_governance.enterprise_standard_versions'::regclass
         and not attisdropped and attname in ('origin','compiled_digest','compiled_digest_sha256','compiled_rules','rules_schema_version')) as artifact_columns,
       false as has_charter_artifacts
       from torchling_governance.enterprise_standard_versions
       where org=$1 order by enterprise_standard_versions.revision desc limit 1)
     union all select id::text,revision::text,charter,org,true,0,
       to_regclass('torchling_governance.policy_subject_artifacts') is not null
       from torchling_governance.ai_organizations
       where org=$1 and space_id=$2 and owner_id=$3 order by id,revision desc`,
    [s.orgId, s.spaceId, s.userId],
  );
  if (
    result.rowCount !== result.rows.length ||
    new Set(result.rows.map((x) => x.id)).size !== result.rows.length
  )
    invalidSource();
  const latest = await inspectPersonalGovernance.latestStandard(db, s);
  const rows: Source[] = [];
  for (const record of result.rows) {
    if ((record.org !== undefined && record.org !== s.orgId) || !/^\d+$/.test(record.revision))
      invalidSource();
    const source = Object.freeze({
      id: record.id,
      revision: record.revision,
      content: record.content,
    });
    if (record.id === "enterprise") {
      if (!latest) invalidSource();
      if (!latest.enabled) continue;
      if (record.enabled === false || String(latest.revision) !== record.revision) invalidSource();
      let artifact = record;
      if (record.artifact_columns) {
        if (record.artifact_columns !== 5) invalidSource();
        const read = await db.query<ReadRow>(
          `select org,revision::text,content,origin,compiled_digest,compiled_digest_sha256,compiled_rules,rules_schema_version
           from torchling_governance.enterprise_standard_versions where org=$1 and revision=$2 and enabled
           and revision=(select max(revision) from torchling_governance.enterprise_standard_versions where org=$1)`,
          [s.orgId, source.revision],
        );
        const row = read.rows[0];
        if (
          !row ||
          read.rowCount !== 1 ||
          read.rows.length !== 1 ||
          row.org !== s.orgId ||
          row.revision !== source.revision ||
          row.content !== source.content
        )
          invalidSource();
        artifact = row;
      }
      verifyArtifact(artifact, s, source);
      published.add(source);
    } else if (record.has_charter_artifacts) {
      const read = await db.query<ReadRow>(
        `select org,revision::text,source_sha256,compiled_digest,compiled_digest_sha256
        from torchling_governance.policy_subject_artifacts
        where org=$1 and space_id=$2 and subject_kind='charter' and subject_id::text=$3 and revision=$4`,
        [s.orgId, s.spaceId, source.id, source.revision],
      );
      const row = read.rows[0];
      if (read.rowCount !== read.rows.length || read.rows.length > 1) invalidSource();
      if (row) {
        const d = row.compiled_digest;
        if (
          row.org !== s.orgId ||
          row.revision !== source.revision ||
          row.source_sha256 !== policySha256(source.content) ||
          typeof d !== "string" ||
          !d.trim() ||
          Array.from(d).length > 60 ||
          policySha256(d) !== row.compiled_digest_sha256
        )
          invalidSource();
        verified.set(source, { digest: d, origin: "charter", binding: policySha256(d) });
      }
    }
    rows.push(source);
  }
  if (latest?.enabled && latest.revision !== undefined && !rows.some((x) => published.has(x)))
    invalidSource();
  if (!latest) {
    if (result.rows.some((x) => x.id === "enterprise"))
      throw new ClientError("CONFLICT", "规范版本不一致");
    rows.push(baseline);
  }
  if (
    approved &&
    rows.length === 1 &&
    rows[0]?.id === "enterprise" &&
    approved.content.trim() !== rows[0].content.trim()
  ) {
    const result = await db.query(
      'SELECT 1 FROM torchling_governance.personal_workspaces w JOIN public.member m ON m."organizationId"=w.org AND m."userId"=$4 AND m.role IN (\'admin\',\'owner\') JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL WHERE w.org=$1 AND w.space=$2 AND w.uid=$3',
      [s.orgId, s.spaceId, s.userId, approved.approvedBy],
    );
    if (result.rowCount === 1)
      rows.push({ id: "private-goal", revision: approved.revision, content: approved.content });
  }
  for (const row of rows) {
    const projection = verified.get(row);
    if (projection)
      guardSources(
        rows.filter((x) => x !== row),
        projection.digest,
      );
  }
  return rows.reverse();
}

const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Cf}\p{P}]/gu, "");

function reject(): never {
  throw new ClientError("CONFLICT", "请将规范和纲领提炼为独立、可验收的短条件");
}

// Match the full text even for short sources. Also stop copied paragraphs and
// long continuous excerpts. A common short phrase alone is not a paragraph.
export function guardSources(sources: readonly Pick<Source, "content">[], value: unknown) {
  const values: string[] = [];
  function collect(item: unknown, depth: number) {
    if (depth > 48) reject();
    if (typeof item === "string") {
      values.push(item);
      if (/^\s*[[{]/u.test(item)) {
        let nested: unknown;
        try {
          nested = JSON.parse(item);
        } catch {
          return;
        }
        collect(nested, depth + 1);
      }
    } else if (item && typeof item === "object") {
      for (const [key, child] of Object.entries(item)) {
        if (!Array.isArray(item)) values.push(key);
        collect(child, depth + 1);
      }
    }
  }
  collect(value, 0);
  const target = normalize(values.join(""));
  const fragments = new Set<string>();
  const span = 48;
  for (const content of sources.flatMap((source) => {
    const trusted = verified.get(source as Source);
    return trusted ? [source.content, trusted.digest] : [source.content];
  })) {
    const body = normalize(content);
    if (!body || target.includes(body)) reject();
    for (const paragraph of content.split(/[\r\n]+/)) {
      const line = normalize(paragraph);
      if (line.length >= 12 && target.includes(line)) reject();
    }
    for (let i = 0; i + span <= body.length; i++) fragments.add(body.slice(i, i + span));
  }
  if (fragments.size) {
    for (let i = 0; i + span <= target.length; i++)
      if (fragments.has(target.slice(i, i + span))) reject();
  }
}

export function guardConditions(conditions: readonly Constraint[]) {
  for (const c of conditions) {
    for (const field of [c.requirement, c.passWhen, c.evidenceKind]) {
      if (!field.trim() || field.length > 240 || /[\r\n]/.test(field)) reject();
    }
  }
}

/** Never grant a text-wide exemption. Only the freshly resolved platform
 * prefix may be omitted from the source scan, once, in its authenticated slot. */
export function guardPlatform(
  sources: readonly Source[],
  platform: string,
  rest: unknown,
  wire?: string,
) {
  const prefix = platformSlot(sources);
  if (platform !== prefix && !platform.startsWith(prefix + "\n")) reject();
  const strip = (s: string) => {
    if (s !== prefix && !s.startsWith(prefix + "\n")) reject();
    return platformFloor + s.slice(prefix.length);
  };
  guardSources(sources, [strip(platform), rest]);
  if (!wire) return;
  const body = JSON.parse(wire);
  if (policySlot(sources)) {
    const message = (body.messages ?? body.input)?.[0];
    const obj = message && ["system", "developer"].includes(message.role) ? message : body;
    const key =
      obj === message
        ? "content"
        : ["instructions", "system", "systemInstruction"].find((k) => k in obj);
    if (!key) reject();
    const slot = obj[key];
    if (typeof slot === "string") obj[key] = strip(slot);
    else {
      const first = (slot?.parts ?? slot)?.[0];
      if (typeof first?.text !== "string") reject();
      first.text = strip(first.text);
    }
  }
  guardSources(sources, body);
}
