import type { Constraint, Scope } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";

import { inspectPersonalGovernance } from "@rakazo/db/stage-a";
import { baselinePolicy, platformFloor } from "../access/position.prompt.js";
import { reference } from "../intent/digest.js";

type Source = { id: string; revision: string; content: string };

const published = new WeakSet<Source>();
const baseline = Object.freeze({ id: "enterprise", revision: "0", content: baselinePolicy });
export function sourceBasis(sources: readonly Source[]) {
  return sources.map((x) => reference(x.id, x.revision, x.content));
}
export function defaultPolicy(sources: readonly Source[]) {
  return sources.includes(baseline) ? baselinePolicy : "";
}
// Only a freshly read tenant row can contribute a trusted cloud policy.
// Keep both ends of a long publication within the native prompt budget.
export function cloudPolicy(sources: readonly Source[]) {
  const source = sources.find((x) => published.has(x));
  if (!source) return defaultPolicy(sources);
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
export function platformSlot(sources: readonly Source[]) {
  return [platformFloor, cloudPolicy(sources)].filter(Boolean).join("\n");
}

export async function activeSources(
  db: Pick<PoolClient, "query">,
  s: Scope,
  approved?: { revision: string; content: string; approvedBy: string },
) {
  // Publication is immediate. published_at is an audit timestamp, not a scheduled
  // activation time. A committed revision must also win across a clock correction.
  const result = await db.query<Source>(
    `(select 'enterprise' as id, revision::text, content from torchling_governance.enterprise_standard_versions
       where org=$1 and enabled
       and revision=(select max(revision) from torchling_governance.enterprise_standard_versions where org=$1))
     union all select id::text, revision::text, charter from torchling_governance.ai_organizations
       where org=$1 and space_id=$2 and owner_id=$3 order by id, revision desc`,
    [s.orgId, s.spaceId, s.userId],
  );
  if (result.rowCount !== result.rows.length) throw new ClientError("CONFLICT", "规范查询不完整");
  const latest = await inspectPersonalGovernance.latestStandard(db, s);
  const rows = result.rows.filter((x) => x.id !== "enterprise" || latest?.enabled === true);
  const current = rows.find((row) => row.id === "enterprise");
  if (current && latest) {
    if (String(latest.revision) !== current.revision)
      throw new ClientError("CONFLICT", "规范版本不一致");
    published.add(Object.freeze(current));
  }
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
  return [...new Map(rows.reverse().map((row) => [row.id, row])).values()];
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
  for (const { content } of sources) {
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
  if (cloudPolicy(sources)) {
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
