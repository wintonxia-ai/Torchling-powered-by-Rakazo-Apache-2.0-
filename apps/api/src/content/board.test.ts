import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const unpausedSpace = { findUnique: async () => null };

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};

it("rejects an out-of-range ticket reference before querying tickets", async () => {
  const findFirst = vi.fn(async () => null);
  const prisma = {
    space: unpausedSpace,
    board: { findUnique: vi.fn(async () => ({ id: "board-1", ticketPrefix: "RAK" })) },
    ticket: { findFirst },
  };
  const client = createRouterClient(createRouter({ prisma, env: {} } as unknown as RouterDeps), {
    context: { actor },
  });

  await expect(client.tickets.get({ ref: `RAK-${"9".repeat(115)}` })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "Invalid ticket reference.",
  });
  expect(findFirst).not.toHaveBeenCalled();
});

it("refuses a signed-out caller before querying the board", async () => {
  const findUnique = vi.fn();
  const client = createRouterClient(
    createRouter({
      prisma: { board: { findUnique }, user: { findUnique } },
      env: {},
    } as unknown as RouterDeps),
    { context: { actor: null } },
  );
  await expect(client.boards.get()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(findUnique).not.toHaveBeenCalled();
});

it("serves the board to every account without a preference lookup", async () => {
  const userLookup = vi.fn();
  const prisma = {
    space: unpausedSpace,
    user: { findUnique: userLookup },
    board: {
      findUnique: vi.fn(async () => ({
        id: "board-1",
        spaceId: actor.spaceId,
        name: "Board",
        ticketPrefix: "RAK",
        nextNumber: 1,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      })),
    },
  };
  const client = createRouterClient(createRouter({ prisma, env: {} } as unknown as RouterDeps), {
    context: { actor },
  });
  await expect(client.boards.get()).resolves.toBeDefined();
  expect(userLookup).not.toHaveBeenCalled();
});
