import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { runAsTenant } from "../database/row-security.js";
import { setSpacePaused } from "./space-pause.js";
import { countActiveSpacesForMember, SpaceLimitError } from "./spaces.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("active Space quota (PostgreSQL)", () => {
  it("lets only one of two concurrent resumes claim the last slot and retains all memberships", async () => {
    const { prisma, pool } = createDb(databaseUrl!);
    const organizationId = randomUUID();
    const userId = randomUUID();
    const createdAt = new Date();
    const spaces = Array.from({ length: 34 }, (_, i) => ({
      id: randomUUID(),
      organizationId,
      name: `Space ${i}`,
      pausedAt: i < 2 ? createdAt : null,
      deletingAt: i === 2 ? createdAt : null,
    }));
    try {
      await prisma.user.create({
        data: { id: userId, name: "Owner", email: `${userId}@example.invalid` },
      });
      await prisma.organization.create({
        data: { id: organizationId, slug: organizationId, name: "Org", createdAt },
      });
      await prisma.member.create({
        data: { id: randomUUID(), organizationId, userId, role: "owner", createdAt },
      });
      await prisma.space.createMany({ data: spaces });
      await prisma.spaceMember.createMany({
        data: spaces.map(({ id }) => ({
          id: randomUUID(),
          spaceId: id,
          organizationId,
          userId,
          createdAt,
        })),
      });
      const active = () =>
        runAsTenant({ userId, spaceId: spaces[3]!.id }, () =>
          prisma.$transaction((tx) => countActiveSpacesForMember(tx, organizationId, userId)),
        );
      expect(await active()).toBe(31);
      const results = await Promise.allSettled(
        spaces.slice(0, 2).map(({ id }) => setSpacePaused(prisma, id, false)),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toEqual([
        { status: "fulfilled", value: true },
      ]);
      expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(SpaceLimitError);
      expect(await active()).toBe(32);
      expect(await prisma.spaceMember.count({ where: { organizationId, userId } })).toBe(34);
    } finally {
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.$disconnect();
      await pool.end();
    }
  });
});

describePostgres("default Space membership trigger (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const userId = `trigger-user-${suffix}`;
  const organizationId = `trigger-organization-${suffix}`;
  const spaceId = `trigger-space-${suffix}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;

  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await close();
  });

  it("adds a new organization member to its default Space", async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };

    const createdAt = new Date();
    await prisma.user.create({
      data: {
        id: userId,
        name: "Trigger Test User",
        email: `${userId}@rakazo.test`,
        emailVerified: false,
      },
    });
    await prisma.organization.create({
      data: {
        id: organizationId,
        name: "Trigger Test Organization",
        slug: organizationId,
        createdAt,
      },
    });
    await prisma.space.create({
      data: {
        id: spaceId,
        organizationId,
        name: "General",
        isDefault: true,
        createdByUserId: userId,
      },
    });

    const memberId = `trigger-member-${suffix}`;
    await prisma.member.create({
      data: {
        id: memberId,
        organizationId,
        userId,
        role: "member",
        createdAt,
      },
    });

    const membership = await prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId, userId } },
    });
    expect(membership).toMatchObject({
      id: `default-space-member:${memberId}`,
      spaceId,
      organizationId,
      userId,
      role: "member",
    });
  });
});
