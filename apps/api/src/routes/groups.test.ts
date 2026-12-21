import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { appHandler, handle } from "../router-test-support.js";

it("binds groups.resumePause to the actor's space and makes a second resume a no-op", async () => {
  const actor = { userId: "u", spaceId: "s", email: "u@example.com", isDeploymentOwner: false };
  const lock = vi.fn(async () => [{ id: "g" }]);
  const clear = vi.fn(async () => 0);
  const tx = {
    $queryRaw: lock,
    $executeRaw: clear,
    chatGroup: {
      findFirst: vi.fn(async () => ({
        thread: { id: "t" },
        members: [{ bot: { id: "A" } }, { bot: { id: "B" } }],
      })),
    },
  };
  const enqueue = vi.fn();
  const handler = appHandler({
    prisma: { $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx) },
    jobs: { enqueue },
    env: { sandboxProvider: "fake" },
  } as unknown as RouterDeps);
  const response = await handle(
    handler,
    new Request("http://example.test/rpc/groups/resumePause", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: { groupId: "g" } }),
    }),
    { prefix: "/rpc", context: { actor } },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ json: { ok: true } });
  expect(lock.mock.calls[0]?.slice(1)).toEqual(["g", actor.spaceId]);
  expect(tx.chatGroup.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: "g", spaceId: "s", archivedAt: null } }),
  );
  expect(clear).toHaveBeenCalledTimes(1);
  expect(enqueue).not.toHaveBeenCalled();
});
