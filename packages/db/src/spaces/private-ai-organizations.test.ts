import { randomUUID } from "node:crypto";
import { findBotTemplate } from "@rakazo/core";
import { expect, it, vi } from "vitest";
import type { Prisma } from "../database/client.js";
import { createPrivateAiTeam } from "./private-ai-organizations.js";
import { SpaceLimitError } from "./spaces.js";

function teamFixture(paused: number, deleting = 0) {
  const spaces = Array.from({ length: 32 }, (_, i) => ({
    pausedAt: i < paused ? new Date() : null,
    deletingAt: i >= 32 - deleting ? new Date() : null,
  }));
  const count = vi.fn(({ where }) => {
    expect(where).toEqual({
      organizationId: "org",
      userId: "owner",
      space: { pausedAt: null, deletingAt: null },
    });
    return spaces.filter(
      (s) => s.pausedAt === where.space.pausedAt && s.deletingAt === where.space.deletingAt,
    ).length;
  });
  const create = vi.fn();
  const template = "BOT-003";
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([]) // Organization lock.
      .mockResolvedValueOnce([{ space: "home" }])
      .mockResolvedValueOnce([]) // No earlier request.
      .mockResolvedValueOnce([]) // Scope the new Space.
      .mockResolvedValueOnce([{ ok: true }])
      .mockResolvedValueOnce([{ roles: [findBotTemplate(template)!.profile!.role.id] }])
      .mockResolvedValueOnce([]),
    spaceMember: { count, create },
    space: { count: async () => 0, create: vi.fn() },
    memoryDocument: { create: vi.fn() },
    notificationPreference: { create: vi.fn() },
    spaceSettingOverride: { create: vi.fn() },
    agentImport: { create: vi.fn() },
    bot: { create: async () => ({ id: "bot" }) },
  };
  const run = () =>
    createPrivateAiTeam(
      tx as unknown as Prisma.TransactionClient,
      "org",
      "owner",
      {
        kind: "custom",
        name: "Team",
        charter: "Review",
        requestId: randomUUID(),
        members: [{ template }],
      },
      false,
      "session",
    );
  return { run, count, create, query: tx.$queryRaw };
}

it("creates a new AI team with 12 active memberships and 20 archived teams", async () => {
  const { run, count, create, query } = teamFixture(20);
  await expect(run()).resolves.toEqual(expect.any(String));
  expect(count).toHaveReturnedWith(12);
  expect(query).toHaveBeenCalledBefore(count);
  expect(create).toHaveBeenCalledOnce();
});

it("does not count a Space being deleted against the limit", async () => {
  const { run, count } = teamFixture(0, 1);
  await expect(run()).resolves.toEqual(expect.any(String));
  expect(count).toHaveReturnedWith(31);
});

it("refuses a 33rd active team before creating a membership", async () => {
  const { run, count, create } = teamFixture(0);
  await expect(run()).rejects.toBeInstanceOf(SpaceLimitError);
  expect(count).toHaveReturnedWith(32);
  expect(create).not.toHaveBeenCalled();
});
