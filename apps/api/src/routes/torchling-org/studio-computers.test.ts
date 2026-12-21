import type { Prisma } from "@rakazo/db";
import { ensureTeamComputers } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import type { Session } from "../torchling-customer/http.js";
import { command, studio } from "./studio.js";

const actor = { spaceId: "home", userId: "owner" };
const request = {
  action: "create",
  requestId: "82522890-9ca8-4076-a92a-24da5011c074",
  name: "项目经理助手",
  instructions: "跟进任务",
};
const session = { actor, sessionId: "test" } as Session;
function fixture() {
  const missing = new Set(["existing", "old-main"]);
  const order: string[] = [];
  const update = vi.fn(async ({ where, data }) => {
    if (data.computerId) {
      order.push(where.id);
      missing.delete(where.id);
    }
  });
  const claim = vi.fn(async (strings: TemplateStringsArray, ...args: unknown[]) => {
    if (strings.join("").includes("personal_workspaces")) return [...missing].map((id) => ({ id }));
    const op = JSON.parse(String(args[2]));
    if (op.action === "reserve") return [{ value: { team: null } }];
    order.push("record");
    return [{ value: { bot: op.bot, team: null } }];
  });
  const upsert = vi.fn(async ({ create }) => ({ ...create, id: "computer-" + create.scopeKey }));
  const tx = {
    $queryRaw: claim,
    deploymentSettings: { findUnique: async () => null },
    agentImport: { create: vi.fn() },
    computer: { findUnique: async () => null, upsert },
    bot: {
      create: async () => {
        missing.add("new");
        return { id: "new" };
      },
      update,
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, order, upsert, update, missing };
}
it.each(["BOT-002", null])(
  "binds a private Studio Bot before record and only repairs missing computers for %s",
  async (template) => {
    if (template) vi.stubEnv("TORCHLING_PUBLIC_LIBRARY_READ", "0");
    vi.stubEnv("COMPUTER_DEFAULT_MODE", "team");
    const { tx, order, update, missing } = fixture();
    const op = command.parse({
      ...request,
      template,
      ...(template ? { templateRef: { kind: "platform", id: template, revision: 1 } } : {}),
    });
    await expect(studio(tx, "org", session, op)).resolves.toMatchObject({ bot: "new" });
    expect(order).toEqual(["existing", "old-main", "new", "record"]);
    expect(update).toHaveBeenCalledWith({
      where: { id: "new" },
      data: { computerId: "computer-team:home:owner" },
    });
    expect(missing.size).toBe(0);
    await ensureTeamComputers(tx, "org", "owner", "home", "private");
    expect(order).toHaveLength(4);
  },
);
it("rejects a computer from a different owner and fails the create on a scope mismatch", async () => {
  const { tx, upsert, order } = fixture();
  upsert.mockImplementationOnce(async ({ create }) => ({
    ...create,
    userId: "other",
    id: "other",
  }));
  await expect(
    studio(tx, "org", session, command.parse({ ...request, template: null })),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(order).toEqual([]);
});
it("does not confirm a new instance when the private workspace lock found no eligible bot", async () => {
  const { tx, missing } = fixture();
  missing.clear();
  await expect(
    ensureTeamComputers(tx, "org", "owner", "home", "private", "absent"),
  ).rejects.toMatchObject({ code: "CONFLICT" });
});
