import { hash } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { EvolutionDB, EvolutionTeam } from "@rakazo/db/stage-a";
import { accessDenied, EvolutionError, submitEvolution } from "@rakazo/db/stage-a";
import { z } from "zod";
import type { Session, Stored } from "./schemas.js";
import { frozen } from "./schemas.js";

const sha = (values: unknown[]) => hash("sha256", JSON.stringify(values));
export async function metaContext(
  db: EvolutionDB,
  s: Scope,
  team: EvolutionTeam,
  row: Stored,
  session: Session,
  policies: unknown,
) {
  const d = frozen(row);
  const kind =
    d.kind === "create_ai_org"
      ? "organization"
      : d.kind === "member_bot"
        ? d.mode === "add"
          ? "bot"
          : "attach"
        : d.kind === "workflow"
          ? "workflow"
          : d.kind === "skill" && d.mode === "create"
            ? "skill"
            : null;
  if (!kind) return;
  const newBots = d.kind === "create_ai_org" ? 1 + d.initialMembers.length : kind === "bot" ? 1 : 0;
  if (d.kind === "member_bot" && d.targetOrganization.currentMemberCount >= 5)
    throw new EvolutionError(400, "META_ROLES", "组织已达到五岗上限。");
  if (newBots > 5) throw new EvolutionError(400, "META_ROLES", "含负责人在内最多五岗。");
  const [u] = (
    await db.query<{ name: string }>(
      `SELECT u.name FROM public."user" u JOIN public.member m ON m."userId"=u.id AND m."organizationId"=$1
 WHERE u.id=$2 AND u."deactivatedAt" IS NULL AND length(btrim(u.name))>0 AND m.role IN ('admin','owner','member')`,
      [s.orgId, s.userId],
    )
  ).rows;
  if (
    !u ||
    row.required_approver_id !== s.userId ||
    row.original_human_id !== s.userId ||
    row.owner_id !== s.userId ||
    team.revoked
  )
    throw accessDenied();
  const payload = z
    .object({
      reviewerRef: z.string().optional(),
      reviewNodeId: z.string().optional(),
      nodes: z.array(z.object({ nodeId: z.string() })).optional(),
    })
    .parse(row.payload_json);
  if (payload.reviewerRef && payload.reviewerRef !== s.userId) throw accessDenied();
  const reviewNode = d.kind === "workflow" ? payload.nodes?.at(-2)?.nodeId : undefined;
  if (
    d.kind === "workflow" &&
    (!reviewNode || (payload.reviewNodeId && payload.reviewNodeId !== reviewNode))
  )
    throw new EvolutionError(400, "HCL-006", "交付前须有独立的人类复核节点。");
  const zone = z
    .object({
      org: z.string().optional(),
      billing: z.object({ timeZone: z.string().min(1) }).optional(),
    })
    .parse(policies);
  if (zone.org && zone.org !== s.orgId) throw accessDenied();
  const timeZone = zone.billing?.timeZone ?? "Asia/Shanghai";
  const facts: Parameters<typeof submitEvolution.issueCreation>[1] = {
    org: s.orgId,
    owner: s.userId,
    space: s.spaceId,
    proposal: row.id,
    kind,
    timeZone,
    effectKey: row.idempotency_key ?? row.id,
    preview: sha([
      row.diff_digest,
      row.payload_digest,
      row.base_digest,
      row.base_revision,
      reviewNode,
    ]),
    permissions: sha([
      session.sessionId,
      team.id,
      team.revision,
      team.member_revision,
      team.epoch,
      team.leader,
      u.name,
      policies,
    ]),
  };
  return { facts, reviewer: u.name, newBots, reusedBots: kind === "attach" ? 1 : 0, reviewNode };
}
export async function metaPreview(
  db: EvolutionDB,
  s: Scope,
  team: EvolutionTeam,
  row: Stored,
  session: Session,
  policies: unknown,
) {
  const context = await metaContext(db, s, team, row, session, policies);
  if (!context) return;
  const { facts, ...card } = context;
  return { ...card, ...(await submitEvolution.issueCreation(db, facts)) };
}
