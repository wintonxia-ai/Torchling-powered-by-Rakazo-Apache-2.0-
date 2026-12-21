import type { PrismaClient } from "@rakazo/db";
import { Prisma } from "@rakazo/db";
import { fenceSource } from "@rakazo/db/doc-engine";

/** An enterprise admin as the server sees it: membership role only, no client-supplied role. */
export type EnterpriseAdmin = { userId: string; name: string; role: string };

/** A member of the enterprise, identified by the native public."user".id. */
export type EnterpriseMember = { userId: string; name: string };

/**
 * One T47 row. `userId`, `grantedByUserId` and `revokedByUserId` are native
 * `public."user".id` values, matching T14. `principalId` is an optional governance bridge and
 * never decides who may be granted, revoked or listed.
 */
export type GrantRecord = {
  id: string;
  projectId: string;
  userId: string;
  revision: number;
  grantedByUserId: string;
  grantedAt: Date;
  revokedByUserId: string | null;
  revokedAt: Date | null;
  requestId: string;
  commandHash: string;
  revokeRequestId: string | null;
  revokeCommandHash: string | null;
};

/** One T47 row with the member and admin names a list or current-permission reply needs. */
export type GrantWithMember = GrantRecord & {
  memberName: string | null;
  grantedByName: string | null;
  revokedByName: string | null;
};

export type GrantInput = {
  id: string;
  org: string;
  projectId: string;
  userId: string;
  grantedByUserId: string;
  requestId: string;
  commandHash: string;
};

export type RevokeInput = {
  org: string;
  projectId: string;
  userId: string;
  revokedByUserId: string;
  expectedRevision: number;
  requestId: string;
  commandHash: string;
};

/** One idempotency receipt: the successful response saved under (org, requestId). */
export type GrantReceipt = {
  action: "grant" | "revoke";
  commandHash: string;
  grantId: string;
  response: unknown;
};

export type ReceiptInput = {
  org: string;
  requestId: string;
  action: "grant" | "revoke";
  commandHash: string;
  grantId: string;
  response: unknown;
};

/**
 * Every T47 read and write, scoped to one enterprise. A caller runs inside one transaction so
 * membership, project ownership, request replay and the grant row are checked against one
 * database snapshot.
 */
export type ProjectAdminTransaction = {
  /**
   * Serialise every request that carries the same request id, so a grant and a revoke reusing
   * one id cannot both commit as if the id were free.
   */
  lockRequest(org: string, requestId: string): Promise<void>;
  /**
   * The same advisory key as `next_project_admin_revision()` uses, so an application grant/revoke
   * and the INSERT trigger cannot interleave and hand out duplicate revisions.
   */
  lockRelationship(org: string, projectId: string, userId: string): Promise<void>;
  enterpriseAdmin(org: string, userId: string): Promise<EnterpriseAdmin | null>;
  enterpriseMember(org: string, userId: string): Promise<EnterpriseMember | null>;
  resolveProject(org: string, id: string, userId: string): Promise<string | null>;
  projectInEnterprise(org: string, projectId: string, userId: string): Promise<boolean>;
  activeGrant(org: string, projectId: string, userId: string): Promise<GrantWithMember | null>;
  lockActiveGrant(org: string, projectId: string, userId: string): Promise<GrantWithMember | null>;
  /** The saved receipt for a request id, including the response snapshot from that moment. */
  requestReceipt(org: string, requestId: string): Promise<GrantReceipt | null>;
  /** Returns null when another request id already owns this receipt; callers then re-read it. */
  insertReceipt(input: ReceiptInput): Promise<GrantReceipt | null>;
  insertGrant(input: GrantInput): Promise<GrantRecord | null>;
  revokeGrant(input: RevokeInput): Promise<GrantWithMember | null>;
  activeGrants(org: string, projectId: string): Promise<GrantWithMember[]>;
  revokedGrants(org: string, projectId: string): Promise<GrantWithMember[]>;
  enterpriseProjects(org: string): Promise<{ id: string; name: string }[]>;
};

export type ProjectAdminStore = {
  transaction<T>(work: (tx: ProjectAdminTransaction) => Promise<T>): Promise<T>;
};

type Raw = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">;
type GrantRow = Omit<GrantRecord, "grantedAt" | "revokedAt"> & {
  grantedAt: Date | string;
  revokedAt: Date | string | null;
};
type GrantWithMemberRow = GrantRow & {
  memberName: string | null;
  grantedByName: string | null;
  revokedByName: string | null;
};

const grantColumns = `
  g.id,
  g.project_id AS "projectId",
  g.user_id AS "userId",
  g.revision,
  g.granted_by_user_id AS "grantedByUserId",
  g.granted_at AS "grantedAt",
  g.revoked_by_user_id AS "revokedByUserId",
  g.revoked_at AS "revokedAt",
  g.request_id AS "requestId",
  g.command_hash AS "commandHash",
  g.revoke_request_id AS "revokeRequestId",
  g.revoke_command_hash AS "revokeCommandHash"`;

const grantNames = `
  mu.name AS "memberName",
  gu.name AS "grantedByName",
  ru.name AS "revokedByName"`;

const grantNameJoins = `
  LEFT JOIN public."user" mu ON mu.id = g.user_id
  LEFT JOIN public."user" gu ON gu.id = g.granted_by_user_id
  LEFT JOIN public."user" ru ON ru.id = g.revoked_by_user_id`;

function record(row: GrantRow): GrantRecord {
  return {
    ...row,
    grantedAt: new Date(row.grantedAt),
    revokedAt: row.revokedAt ? new Date(row.revokedAt) : null,
  };
}

function withMember(row: GrantWithMemberRow): GrantWithMember {
  return {
    ...record(row),
    memberName: row.memberName,
    grantedByName: row.grantedByName,
    revokedByName: row.revokedByName,
  };
}

function transaction(tx: Raw): ProjectAdminTransaction {
  return {
    async lockRequest(org, requestId) {
      // The same advisory key serialises one request id across grant and revoke.
      await tx.$executeRaw`
        /* t47:lock */
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`t47-request:${org}:${requestId}`}, 0)
        )`;
    },

    async lockRelationship(org, projectId, userId) {
      // Keep this expression identical to next_project_admin_revision() so the INSERT trigger
      // re-enters the same lock inside our transaction instead of racing it.
      await tx.$executeRaw`
        /* t47:relationship-lock */
        SELECT pg_advisory_xact_lock(hashtextextended(
          jsonb_build_array('project-admin', ${org}::text, ${projectId}::text, ${userId}::text)::text,
          0
        ))`;
    },

    async enterpriseAdmin(org, userId) {
      const rows = await tx.$queryRaw<EnterpriseAdmin[]>`
        /* t47:admin */
        SELECT m.role, u.id AS "userId", u.name
        FROM public.member m
        JOIN public."user" u ON u.id = m."userId"
        WHERE m."organizationId" = ${org}
          AND m."userId" = ${userId}
          AND m.role IN ('owner', 'admin')
          AND u."deactivatedAt" IS NULL
        FOR SHARE OF m, u`;
      return rows[0] ?? null;
    },

    async enterpriseMember(org, userId) {
      const rows = await tx.$queryRaw<EnterpriseMember[]>`
        /* t47:member */
        SELECT u.id AS "userId", u.name
        FROM public.member m
        JOIN public."user" u ON u.id = m."userId"
        WHERE m."organizationId" = ${org}
          AND m."userId" = ${userId}
          AND m.role IN ('member', 'owner', 'admin')
          AND u."deactivatedAt" IS NULL
        FOR SHARE OF m, u`;
      return rows[0] ?? null;
    },

    async resolveProject(org, id, userId) {
      const rows = await tx.$queryRaw<{ space: string | null }[]>`
        /* t47:resolve */
        SELECT torchling_governance.resolve_admin_space(
          ${org}::text, ${id}::text, ${userId}::text
        ) AS space`;
      return rows[0]?.space ?? null;
    },

    async projectInEnterprise(org, projectId, userId) {
      // The SECURITY DEFINER function checks membership, locks the authority row FOR SHARE and
      // returns existence only, so the runtime role never needs UPDATE on the fact tables.
      const rows = await tx.$queryRaw<{ present: boolean }[]>`
        /* t47:project-lock */
        SELECT torchling_governance.lock_project_admin_project(
          ${org}::text, ${projectId}::text, ${userId}::text
        ) AS "present"`;
      return rows[0]?.present === true;
    },

    async activeGrant(org, projectId, userId) {
      const rows = await tx.$queryRaw<GrantWithMemberRow[]>`
        /* t47:active */
        SELECT ${Prisma.raw(grantColumns)}, ${Prisma.raw(grantNames)}
        FROM torchling_governance.project_admin_grant g
        ${Prisma.raw(grantNameJoins)}
        WHERE g.org_id = ${org}
          AND g.project_id = ${projectId}
          AND g.user_id = ${userId}
          AND g.revoked_at IS NULL
        FOR SHARE OF g`;
      const row = rows[0];
      return row ? withMember(row) : null;
    },

    async lockActiveGrant(org, projectId, userId) {
      const rows = await tx.$queryRaw<GrantWithMemberRow[]>`
        /* t47:lock-active */
        SELECT ${Prisma.raw(grantColumns)}, ${Prisma.raw(grantNames)}
        FROM torchling_governance.project_admin_grant g
        ${Prisma.raw(grantNameJoins)}
        WHERE g.org_id = ${org}
          AND g.project_id = ${projectId}
          AND g.user_id = ${userId}
          AND g.revoked_at IS NULL
        FOR UPDATE OF g`;
      const row = rows[0];
      return row ? withMember(row) : null;
    },

    async requestReceipt(org, requestId) {
      // Append-only receipt: the request advisory lock plus the (org_id, request_id) primary key
      // are enough, and a SELECT ... FOR SHARE would need UPDATE on the receipt table.
      const rows = await tx.$queryRaw<GrantReceipt[]>`
        /* t47:receipt-get */
        SELECT action, command_hash AS "commandHash", grant_id AS "grantId", response
        FROM torchling_governance.project_admin_grant_request
        WHERE org_id = ${org} AND request_id = ${requestId}::uuid`;
      return rows[0] ?? null;
    },

    async insertReceipt(input) {
      const rows = await tx.$queryRaw<GrantReceipt[]>`
        /* t47:receipt-insert */
        INSERT INTO torchling_governance.project_admin_grant_request
          (org_id, request_id, action, command_hash, grant_id, response)
        VALUES (
          ${input.org}, ${input.requestId}::uuid, ${input.action}, ${input.commandHash},
          ${input.grantId}::uuid, ${JSON.stringify(input.response)}::jsonb
        )
        ON CONFLICT (org_id, request_id) DO NOTHING
        RETURNING action, command_hash AS "commandHash", grant_id AS "grantId", response`;
      return rows[0] ?? null;
    },

    async insertGrant(input) {
      // The T47 trigger binds an optional principal in the target's own organization.
      const rows = await tx.$queryRaw<GrantRow[]>`
        /* t47:insert */
        INSERT INTO torchling_governance.project_admin_grant
          (id, org_id, revision, project_id, user_id, granted_by_user_id,
           request_id, command_hash)
        VALUES (
          ${input.id}::uuid, ${input.org}, 1, ${input.projectId}, ${input.userId},
          ${input.grantedByUserId}, ${input.requestId}::uuid, ${input.commandHash}
        )
        ON CONFLICT DO NOTHING
        RETURNING id, project_id AS "projectId", user_id AS "userId", revision,
                  granted_by_user_id AS "grantedByUserId", granted_at AS "grantedAt",
                  revoked_by_user_id AS "revokedByUserId", revoked_at AS "revokedAt",
                  request_id AS "requestId", command_hash AS "commandHash",
                  revoke_request_id AS "revokeRequestId", revoke_command_hash AS "revokeCommandHash"`;
      const row = rows[0];
      return row ? record(row) : null;
    },

    async revokeGrant(input) {
      const rows = await tx.$queryRaw<GrantWithMemberRow[]>`
        /* t47:revoke */
        WITH revoked AS (
          UPDATE torchling_governance.project_admin_grant
          SET revoked_by_user_id = ${input.revokedByUserId},
              revoked_at = clock_timestamp(),
              revision = revision + 1,
              revoke_request_id = ${input.requestId}::uuid,
              revoke_command_hash = ${input.commandHash}
          WHERE org_id = ${input.org}
            AND project_id = ${input.projectId}
            AND user_id = ${input.userId}
            AND revision = ${input.expectedRevision}::int
            AND revoked_at IS NULL
          RETURNING *
        )
        SELECT ${Prisma.raw(grantColumns)}, ${Prisma.raw(grantNames)}
        FROM revoked g
        ${Prisma.raw(grantNameJoins)}`;
      const row = rows[0];
      if (row)
        await fenceSource(
          tx,
          input.org,
          [
            ["project", input.projectId],
            ["user_all", input.userId],
          ],
          input.revokedByUserId,
          "project_revoked",
        );
      return row ? withMember(row) : null;
    },
    async activeGrants(org, projectId) {
      const rows = await tx.$queryRaw<GrantWithMemberRow[]>`
        /* t47:list-active */
        SELECT ${Prisma.raw(grantColumns)}, ${Prisma.raw(grantNames)}
        FROM torchling_governance.project_admin_grant g
        ${Prisma.raw(grantNameJoins)}
        WHERE g.org_id = ${org}
          AND g.project_id = ${projectId}
          AND g.revoked_at IS NULL
        ORDER BY mu.name, g.granted_at, g.id`;
      return rows.map(withMember);
    },

    async revokedGrants(org, projectId) {
      const rows = await tx.$queryRaw<GrantWithMemberRow[]>`
        /* t47:list-history */
        SELECT ${Prisma.raw(grantColumns)}, ${Prisma.raw(grantNames)}
        FROM torchling_governance.project_admin_grant g
        ${Prisma.raw(grantNameJoins)}
        WHERE g.org_id = ${org}
          AND g.project_id = ${projectId}
          AND g.revoked_at IS NOT NULL
        ORDER BY g.revoked_at DESC, g.id`;
      return rows.map(withMember);
    },

    async enterpriseProjects(org) {
      const rows = await tx.$queryRaw<{ id: string; name: string }[]>`
        /* t47:projects */
        WITH known AS (
          SELECT w.result_id AS id, w.snapshot->>'name' AS name
          FROM torchling_governance.workspace_requests w
          WHERE w.kind = 'project' AND w.state = 'approved'
            AND w.org = ${org} AND w.result_id IS NOT NULL
        )
        SELECT id, coalesce(max(name), id) AS name
        FROM known
        GROUP BY id
        ORDER BY name, id`;
      return rows;
    },
  };
}

/**
 * T47 against the injected Prisma client. All access runs in one interactive transaction; no
 * connection is created here and no Prisma schema change is needed.
 */
export function prismaProjectAdminStore(prisma: PrismaClient): ProjectAdminStore {
  return {
    transaction: (work) => prisma.$transaction((tx) => work(transaction(tx))),
  };
}
