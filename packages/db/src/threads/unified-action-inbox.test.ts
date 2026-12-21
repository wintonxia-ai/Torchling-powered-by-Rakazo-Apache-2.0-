import { expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { currentDbContext } from "../database/row-security.js";
import { unifiedActionInbox } from "./unified-action-inbox.js";

const actor = { userId: "a", spaceId: "s" };
function mockDb(rows: unknown[][]) {
  const query = vi.fn(async (_sql: TemplateStringsArray, ...args: unknown[]) => {
    expect(currentDbContext()).toEqual({ kind: "tenant", ...actor });
    expect(args).toContain(actor.spaceId);
    expect(args).toContain(actor.userId);
    return rows.shift();
  });
  const prisma = {
    $transaction: (work: (tx: unknown) => unknown) => work({ $queryRaw: query }),
  } as unknown as PrismaClient;
  return { prisma, query };
}
it("groups live actions without disclosing another user's or space's cards", async () => {
  const row = (kind: string) => ({
    ...actor,
    id: kind,
    kind,
    title: kind,
    botId: "bot",
    groupId: null,
  });
  const { prisma, query } = mockDb([
    [{ org: "org", decisions: true }],
    [row("decision"), { ...row("decision"), userId: "b" }],
    [row("routine"), { ...row("routine"), spaceId: "another" }],
    [row("approval"), row("proposal"), row("unread"), { ...row("unread"), userId: "b" }],
  ]);
  const grouped = await unifiedActionInbox(prisma, actor, false);
  expect(grouped.decide.map((i) => i.kind)).toEqual(["decision", "approval"]);
  expect(grouped.fix.map((i) => i.kind)).toEqual(["routine"]);
  expect(grouped.suggest.map((i) => i.kind)).toEqual(["proposal", "unread"]);
  expect(grouped.decide[0]).not.toHaveProperty("userId");
  expect(query).toHaveBeenCalledTimes(4);
});
it("stops at the membership check after access is revoked", async () => {
  const { prisma, query } = mockDb([[]]);
  expect(await unifiedActionInbox(prisma, actor, true)).toEqual({
    decide: [],
    fix: [],
    suggest: [],
  });
  expect(query).toHaveBeenCalledOnce();
});
