import templates from "@rakazo/contracts/role-templates.v1.json" with { type: "json" };
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";

import { Prisma } from "../database/client.js";
import type { TeamPosition } from "../stage-a/composition/public-position.js";
import {
  canonicalHash,
  positionSql,
  teamPositionSql,
  verifiedPosition,
} from "../stage-a/composition/public-position.js";

export {
  assertLibrarySeat,
  canonicalHash,
  privatePosition,
} from "../stage-a/composition/public-position.js";

type Reader = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;
type Scope = { userId: string; spaceId: string; botId: string };
export type TaskRole = {
  id: string;
  name: string;
  duties: string;
  key: string;
  output: string;
  criteria: string;
};

export async function effectiveTaskRoles(
  db: Reader,
  org: string,
  scope: Scope,
): Promise<TaskRole[]> {
  const rows = await db.$queryRaw<
    {
      key: string;
      name: string;
      duties: string | null;
      boundaries: string | null;
      output: string | null;
      criteria: string | null;
    }[]
  >`
    SELECT r.id AS key,c.name,coalesce(v.responsibilities,p.duties) AS duties,
      coalesce(v.exclusions,p.definition->>'boundaries') AS boundaries,
      coalesce(array_to_string(v.deliverables,E'\\n'),p.definition->>'deliverables') AS output,
      p.definition->>'quality' AS criteria
    FROM torchling_governance.skill_center_bot_roles(${org},${scope.userId},${scope.spaceId},${scope.botId}) r
    JOIN torchling_governance.skill_center_role_catalog(${org}) c ON c.id=r.id
    LEFT JOIN torchling_governance.published_positions v ON 'position/'||v.id::text=r.id
    LEFT JOIN torchling_governance.bot_role_proposals p ON p.org=${org} AND p.status='published' AND 'private/'||p.id::text=r.id
    ORDER BY r.id`;
  if (!rows.length) return [];
  let personal: ReturnType<typeof verifiedPosition>;
  let seat: TeamPosition | undefined;
  if (rows.some((r) => r.key.startsWith("personal/") || r.key.startsWith("private/ROLE-"))) {
    const [installed] = await db.$queryRaw<
      { ready: boolean }[]
    >`SELECT to_regclass('torchling_governance.public_library_bindings') IS NOT NULL ready,set_config('app.org_id',${org},true)`;
    if (installed?.ready) {
      if (rows.some((r) => r.key.startsWith("private/ROLE-"))) {
        const values = [org, scope.spaceId, scope.userId, scope.botId];
        const args = Array.from(
          teamPositionSql.matchAll(/\$([1-4])/g),
          (m) => values[Number(m[1]) - 1],
        );
        [seat] = await db.$queryRaw<TeamPosition[]>(
          Prisma.sql(teamPositionSql.split(/\$[1-4]/), ...args),
        );
        if (seat && (!seat.ready || canonicalHash(seat.job) !== seat.hash)) return [];
      }
      const [row] = await db.$queryRaw<Parameters<typeof verifiedPosition>[0][]>(
        Prisma.sql(positionSql.split(/\$[1-4]/), org, scope.spaceId, scope.userId, scope.botId),
      );
      personal = verifiedPosition(row, []);
    }
  }
  return rows.map((row) => {
    if (seat && row.key === "private/" + seat.job.base) {
      return {
        id: seat.job.id,
        key: row.key,
        name: seat.job.name,
        duties: [seat.positioning, ...seat.responsibilities, ...seat.boundaries].join("\n"),
        output: seat.acceptance_criteria.join("\n"),
        criteria: seat.supplement,
      };
    }
    if (personal?.key === row.key) {
      const p = personal.job;
      return {
        id: row.key,
        key: row.key,
        name: p.name,
        duties: [p.positioning, ...p.responsibilities, ...p.boundaries].join("\n"),
        output: p.acceptanceCriteria.join("\n"),
        criteria: p.supplement,
      };
    }
    const id = row.key === "personal-main" ? "ROLE-001" : row.key.replace(/^private\//, "");
    const template = templates.roles.find((role) => role.id === id);
    const responsibilities = template?.responsibilities.join("；") ?? row.duties;
    const boundaries = template?.boundaries.join("；") ?? row.boundaries;
    const duties = [
      responsibilities && `岗位职责：${responsibilities}`,
      boundaries && `决策边界：${boundaries}`,
    ]
      .filter(Boolean)
      .join("\n");
    return {
      id,
      key: row.key,
      name: row.name,
      duties,
      output: template?.deliverables ?? row.output ?? "",
      criteria: template?.quality ?? row.criteria ?? "",
    };
  });
}

export async function pinnedTaskRole(db: Reader, org: string, scope: Scope & { taskId: string }) {
  const [saved] = await db.$queryRaw<{ key: string | null; name: string | null }[]>`
    SELECT role_key AS key,role_name AS name FROM torchling_governance.task_role_bindings
    WHERE org=${org} AND uid=${scope.userId} AND space=${scope.spaceId} AND bot=${scope.botId} AND task=${scope.taskId}`;
  return saved;
}

export async function bindTaskRole(
  db: Reader,
  org: string,
  scope: Scope & { taskId: string },
  role: TaskRole | undefined,
) {
  await db.$executeRaw`INSERT INTO torchling_governance.task_role_bindings(org,uid,space,bot,task,role_key,role_name)
    VALUES(${org},${scope.userId},${scope.spaceId},${scope.botId},${scope.taskId},${role?.key ?? null},${role?.name ?? null})
    ON CONFLICT DO NOTHING`;
  const saved = await pinnedTaskRole(db, org, scope);
  if (!saved || saved.key !== (role?.key ?? null))
    throw new ClientError("CONFLICT", "此任务已经绑定其他任职，请重新发起任务");
}

export * from "../stage-a/access/authority.js";
export { commitAccessOnce } from "../stage-a/access/commit.js";
export {
  type Existing as AccessExisting,
  exportSchema as accessExportSchema,
  type Snapshot as AccessSnapshot,
} from "../stage-a/access/migration.js";
export * from "../stage-a/access/pins.js";
export * from "../stage-a/access/positions.js";
export * from "../stage-a/access/read.js";
