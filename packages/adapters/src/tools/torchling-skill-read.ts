import { createHash } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, Prisma, skillEngineeringGuide } from "@rakazo/db";
import { hasLocalSkillCode } from "@rakazo/db/stage-a";
import releases from "./torchling-skill-guide.json" with { type: "json" };

type Scope = { spaceId: string; userId: string };
export type SkillTrace = { runId: string; botId: string };

function builtinGuide() {
  // Generated from the same approved catalog and release list as the installer.
  const { guide, digests } = releases;
  if (!guide.trim() || createHash("sha256").update(guide).digest("hex") !== digests.at(-1))
    throw new Error("Invalid Torchling skill engineering snapshot");
  return guide;
}

// PostgreSQL's C locale does not treat all JavaScript trim() characters as space.
const whitespace =
  " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

function selectedGuide(org: string) {
  // An unrecognized row remains local, even if its title matches an official one.
  // Skip historical releases, so a missing current release uses the bundled copy.
  return Prisma.sql`
    SELECT content FROM (
      SELECT content,digest,imported_at,
        title=${releases.title} AND digest IN (${Prisma.join(releases.digests)})
        AND digest=encode(sha256(convert_to(content,'UTF8')),'hex') AS official
      FROM torchling_governance.skill_center_guides
      WHERE org=${org} AND btrim(content,${whitespace})<>''
    ) candidates
    WHERE NOT official OR digest=${releases.digests.at(-1)}
    ORDER BY official,imported_at DESC,digest LIMIT 1`;
}

/** For the skill center after its membership and visible-space checks. */
export async function readTorchlingGuidePreview(
  prisma: Pick<PrismaClient, "$queryRaw">,
  org: string,
) {
  const [guide] = await prisma.$queryRaw<{ content: string }[]>`${selectedGuide(org)}`;
  return skillEngineeringGuide(guide?.content ?? builtinGuide());
}

export async function readTorchlingGuide(
  prisma: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: Scope,
  trace: SkillTrace,
) {
  // No outer row means access was denied. Only an authorized row can fall back.
  const [home] = await prisma.$queryRaw<{ content: string | null }[]>`
    SELECT (${selectedGuide(org)}) AS content
    FROM torchling_governance.private_skill_workspaces h
    JOIN public.bots b ON b.id=${trace.botId} AND b."spaceId"=h.space AND b."userId"=h.uid
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid
    JOIN public.space_members sm ON sm."organizationId"=h.org AND sm."spaceId"=h.space AND sm."userId"=h.uid
    JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org
    WHERE h.org=${org} AND h.uid=${scope.userId} AND h.space=${scope.spaceId}
      AND m.role IN ('owner','admin','member') AND b."archivedAt" IS NULL
      AND NOT ('skill_read'=ANY(b."disabledBuiltinTools"))
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL LIMIT 1`;
  if (!home) return;
  const selected = home.content?.trim() ? home.content : builtinGuide();
  if (hasLocalSkillCode(selected)) return;
  return skillEngineeringGuide(selected);
}

// Couple the authorization decision and the load receipt in the same SQL statement.
// A skill_read result is a content read, not evidence of successful task execution.
export async function recordTorchlingSkillRead(
  prisma: PrismaClient,
  scope: Scope,
  nativeId: string,
  trace: SkillTrace | undefined,
  outcome: "loaded" | "missing_file",
) {
  const org = companyWorkspaceOrg();
  if (!org || !trace) return false;
  const rows = await prisma.$queryRaw<{ ok: number }[]>`
    INSERT INTO torchling_governance.skill_center_reads(org,skill,version,digest,uid,space,bot,run,outcome)
    SELECT i.org,i.skill,i.version,v.digest,i.uid,i.space,${trace.botId},${trace.runId},${outcome}
    FROM torchling_governance.skill_center_installs i
    JOIN torchling_governance.skill_center_active a USING(org,skill,version)
    JOIN torchling_governance.skill_center_versions v USING(org,skill,version)
    JOIN torchling_governance.visible_workspaces(${org},${scope.userId}) w ON w.id=i.space AND w.kind='private'
    JOIN public."user" u ON u.id=i.uid AND u."deactivatedAt" IS NULL
    JOIN public.bots b ON b.id=${trace.botId} AND b."spaceId"=i.space
    WHERE i.native_id=${nativeId} AND i.org=${org} AND i.uid=${scope.userId} AND i.space=${scope.spaceId}
    RETURNING 1 AS ok`;
  return rows.length === 1;
}
