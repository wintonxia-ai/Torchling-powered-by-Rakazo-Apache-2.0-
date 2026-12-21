import { ClientError } from "@rakazo/core";
import type { AccessTx } from "./positions.js";

type Seat = { bot: string; role: string; org: string; uid: string; space: string };
type Source = { kind: "studio" | "import"; session: string } | { kind: "default" | "registered" };
function refused(): never {
  throw new ClientError("FORBIDDEN", "不能确认建时任职，创建已取消");
}

// All callers hold their creation transaction. Proposal-only team additions stay unappointed.
export async function appointOnCreate(tx: AccessTx, seat: Seat, source: Source) {
  const { bot, role, org, uid, space } = seat;
  if (!/^ROLE-0(0[1-8]|1[1-5])$/.test(role) || !bot || !org || !space || !uid) refused();
  let roles = [role];
  if (source.kind === "studio" || source.kind === "import") {
    if (!source.session) refused();
    const [home] = await tx.$queryRaw<{ main: boolean }[]>`
 SELECT h.main_bot=b.id AS main FROM public.bots b JOIN torchling_governance.personal_workspaces h
 ON h.space=b."spaceId" AND h.uid=b."userId"
 WHERE h.org=${org} AND h.uid=${uid} AND h.space=${space} AND b.id=${bot} AND b."archivedAt" IS NULL FOR UPDATE OF b`;
    if (!home) {
      if (source.kind === "import") return null;
      refused();
    }
    if (home.main && role !== "ROLE-001") roles = ["ROLE-001", role];
    const [row] = await tx.$queryRaw<{ revision: number | null }[]>`
 SELECT torchling_governance.gov_save_roles(${source.session},${bot},${roles}::text[],0) AS revision`;
    if (row?.revision !== 1) refused();
    const [current] = await tx.$queryRaw<{ roles: string[]; revision: number }[]>`
 SELECT roles,revision FROM torchling_governance.gov_private_roles(${source.session},${bot})`;
    if (current?.revision !== 1 || JSON.stringify(current.roles) !== JSON.stringify(roles))
      refused();
  } else {
    if (source.kind === "default") {
      const count =
        await tx.$executeRaw`INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
 SELECT b.id,${uid},${space},ARRAY[${role}]::text[],1 FROM public.bots b
 JOIN torchling_governance.ai_organizations a ON a.space_id=b."spaceId" AND a.owner_id=b."userId"
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=b.id
 WHERE a.org=${org} AND a.is_default AND a.space_id=${space} AND a.owner_id=${uid} AND b.id=${bot} AND b."archivedAt" IS NULL`;
      if (count !== 1) refused();
    }
    // register_private_team already wrote the non-default roster. Never insert it again.
    const [current] = await tx.$queryRaw<
      { roles: string[] }[]
    >`SELECT p.roles FROM torchling_governance.private_bot_positions p
 JOIN public.bots b ON b.id=p.bot AND b."userId"=p.owner_id AND b."spaceId"=p.space_id
 WHERE p.owner_id=${uid} AND p.bot=${bot} AND p.space_id=${space} AND b."archivedAt" IS NULL`;
    if (!current || JSON.stringify(current.roles) !== JSON.stringify(roles)) refused();
  }
  return { bot, roles, revision: 1 };
}

export function projectBot(
  row: {
    id: string;
    kind: "private" | "team" | "project" | "public";
    roles: readonly string[];
    pending?: boolean;
    archived?: boolean;
    linked?: boolean;
    main?: boolean;
  },
  event: "current" | "detach" | "replace" = "current",
) {
  if (event === "detach" && row.main) throw new ClientError("CONFLICT", "请先换任负责人或主岗");
  const detached = event === "detach" && row.kind === "team";
  const archived = !!row.archived || (detached && !row.linked);
  const owner = detached && row.linked ? "private" : row.kind;
  return {
    id: row.id,
    ownership: (
      {
        private: "personal",
        team: "organization",
        public: "enterprise",
        project: "project",
      } as const
    )[owner],
    archived,
    roles: archived || row.pending || detached ? [] : [...row.roles],
  };
}
