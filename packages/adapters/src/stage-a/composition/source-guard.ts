import type { Constraint, Scope } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";

type Source = { id: string; revision: string; content: string };

export async function activeSources(
  db: Pick<PoolClient, "query">,
  s: Scope,
  approved?: { revision: string; content: string; approvedBy: string },
) {
  const { rows } = await db.query<Source>(
    `(select 'enterprise' as id, revision::text, content from torchling_governance.enterprise_standard_versions
       where org=$1 and enabled and published_at<=now() order by published_at desc, revision desc limit 1)
     union all select id::text, revision::text, charter from torchling_governance.ai_organizations
       where org=$1 and space_id=$2 and owner_id=$3 order by id, revision desc`,
    [s.orgId, s.spaceId, s.userId],
  );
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
