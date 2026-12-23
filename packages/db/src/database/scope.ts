import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { companySpaces, companyWorkspaceOrg } from "../spaces/company-workspace.js";
import { hiddenPersonalOrganizationId } from "../spaces/personal-organization.js";
import { ensureCompanyHome, ensureTeamComputers } from "../spaces/private-ai-organizations.js";
import type { PrismaClient } from "./client.js";
import { runAsSystem, runAsTenant } from "./row-security.js";

export class IsolationError extends Error {
  constructor(message = "Resource not found") {
    super(message);
    this.name = "IsolationError";
  }
}

/** Unique (spaceId, userId, name) collision when renaming a bot section. */
export class BotSectionNameConflictError extends ClientError {
  constructor(message = "Section name already used") {
    super("CONFLICT", message);
    this.name = "BotSectionNameConflictError";
  }
}

/** The signed-in session as the auth library already read it. */
export interface MembershipSession {
  id: string;
  activeOrganizationId?: string | null;
}

/**
 * The actor for a request. Without a chosen Space, a session opens the organization it was
 * first given, which is the one the user was last active in, so its requests never drift
 * between organizations as runs finish elsewhere.
 */
export async function requireMembership(
  prisma: PrismaClient,
  user: { id: string; email: string },
  requestedSpaceId?: string | null,
  session?: MembershipSession,
  purpose: "work" | "directory" = "work",
): Promise<Actor> {
  const org = companyWorkspaceOrg();
  if (org) {
    // Production admission already provisions the home inside the sign-in transaction.
    // Resolving a request must not write to another space before selecting its tenant.
    // Before selecting a tenant, resolve only this authenticated employee's visible memberships.
    const discover = () =>
      runAsSystem("resolve signed-in employee workspaces before tenant selection", () =>
        companySpaces(prisma, user.id),
      );
    let spaces = await discover();
    if (process.env.NODE_ENV === "test" && !spaces?.some((space) => space.kind === "private")) {
      await ensureCompanyHome(prisma, org, user.id);
      spaces = await discover();
    }
    const selected = requestedSpaceId
      ? spaces?.find((s) => s.id === requestedSpaceId)
      : spaces?.find((s) => s.kind === "private");
    // Only directory and skill catalog reads accept an ordinary shared member. visible_workspaces
    // still requires the exact space membership, organization and an active space.
    if (!selected || (selected.kind === "shared" && !selected.manager && purpose !== "directory"))
      throw new IsolationError();
    const kind = selected.kind;
    if (kind === "ai-organization" || kind === "private") {
      await runAsTenant({ userId: user.id, spaceId: selected.id }, () =>
        prisma.$transaction((tx) => ensureTeamComputers(tx, org, user.id, selected.id, kind)),
      );
    }
    return { userId: user.id, spaceId: selected.id, email: user.email, isDeploymentOwner: false };
  }
  const membership = requestedSpaceId
    ? await prisma.spaceMember.findFirst({
        where: { userId: user.id, spaceId: requestedSpaceId },
        select: { spaceId: true },
      })
    : await openedMembership(prisma, user.id, session);
  if (!membership) {
    throw new IsolationError("No personal space");
  }
  return {
    userId: user.id,
    spaceId: membership.spaceId,
    email: user.email,
    isDeploymentOwner: false,
  };
}

async function openedMembership(
  prisma: PrismaClient,
  userId: string,
  session: MembershipSession | undefined,
) {
  const pinned = session?.activeOrganizationId ?? null;
  if (pinned) {
    const membership = await firstMembership(prisma, userId, pinned);
    if (membership) return membership;
  }
  return firstMembership(
    prisma,
    userId,
    await sessionOrganizationId(prisma, userId, session?.id, pinned),
  );
}

function firstMembership(prisma: PrismaClient, userId: string, organizationId: string | null) {
  return prisma.spaceMember.findFirst({
    where: { userId, ...(organizationId ? { organizationId } : {}), space: { deletingAt: null } },
    // A paused Space is opened only when it is the member's last.
    orderBy: [
      { space: { pausedAt: { sort: "asc", nulls: "first" } } },
      { space: { isDefault: "desc" } },
      { createdAt: "asc" },
      { id: "asc" },
    ],
    select: { spaceId: true },
  });
}

async function sessionOrganizationId(
  prisma: PrismaClient,
  userId: string,
  sessionId: string | undefined,
  pinned: string | null,
): Promise<string | null> {
  return runAsSystem("pick the organization a session opens", async () => {
    const chosen = await recentOrganizationId(prisma, userId);
    if (!sessionId || !chosen) return chosen;
    // Replace only the pin this request read, so concurrent first requests settle on one.
    const { count } = await prisma.session.updateMany({
      where: { id: sessionId, userId, activeOrganizationId: pinned },
      data: { activeOrganizationId: chosen },
    });
    if (count > 0) return chosen;
    const winner = await sessionPin(prisma, sessionId);
    return winner && (await opensInOrganization(prisma, userId, winner)) ? winner : chosen;
  });
}

async function sessionPin(prisma: PrismaClient, sessionId: string): Promise<string | null> {
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    select: { activeOrganizationId: true },
  });
  return session?.activeOrganizationId ?? null;
}

async function opensInOrganization(
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
): Promise<boolean> {
  const membership = await prisma.spaceMember.findFirst({
    where: { userId, organizationId, space: { deletingAt: null } },
    select: { id: true },
  });
  return membership !== null;
}

/**
 * The organization of the user's latest finished run, else of the Space they would open first,
 * which is never their untouched sign-up organization while they belong to another.
 */
async function recentOrganizationId(prisma: PrismaClient, userId: string): Promise<string | null> {
  const spaceId = await lastActiveSpaceId(prisma, userId);
  if (spaceId) {
    const space = await prisma.space.findUnique({
      where: { id: spaceId },
      select: { organizationId: true },
    });
    if (space) return space.organizationId;
  }
  const hidden = await hiddenPersonalOrganizationId(prisma, userId);
  const first = await prisma.spaceMember.findFirst({
    where: {
      userId,
      space: { deletingAt: null },
      ...(hidden ? { organizationId: { not: hidden } } : {}),
    },
    orderBy: [{ space: { isDefault: "desc" } }, { createdAt: "asc" }, { id: "asc" }],
    select: { organizationId: true },
  });
  return first?.organizationId ?? null;
}

/**
 * The Space of the user's latest finished run, for a client that has not picked one. One
 * index probe per membership, on the partial index that serves recent activity. Ticket work, a
 * background helper and the turn that relays its result finish on their own schedule, so they
 * are not the user's activity.
 */
async function lastActiveSpaceId(prisma: PrismaClient, userId: string): Promise<string | null> {
  const [latest] = await prisma.$queryRaw<Array<{ spaceId: string }>>`
      SELECT member."spaceId"
      FROM "space_members" AS member
      JOIN "spaces" AS space ON space."id" = member."spaceId" AND space."deletingAt" IS NULL
      CROSS JOIN LATERAL (
        SELECT run."completedAt"
        FROM "runs" AS run
        WHERE run."spaceId" = member."spaceId"
          AND run."userId" = member."userId"
          AND run."status" IN ('completed', 'failed', 'cancelled')
          AND run."trigger" NOT IN ('tickets', 'helper', 'helper_result')
          AND run."completedAt" IS NOT NULL
        ORDER BY run."completedAt" DESC
        LIMIT 1
      ) AS latest
      WHERE member."userId" = ${userId}
      ORDER BY latest."completedAt" DESC
      LIMIT 1`;
  return latest?.spaceId ?? null;
}

export function scoped<T extends { spaceId: string; userId?: string }>(
  actor: Actor,
  record: T | null,
): T {
  if (!record || record.spaceId !== actor.spaceId) {
    throw new IsolationError();
  }
  if (record.userId && record.userId !== actor.userId) {
    throw new IsolationError();
  }
  return record;
}
