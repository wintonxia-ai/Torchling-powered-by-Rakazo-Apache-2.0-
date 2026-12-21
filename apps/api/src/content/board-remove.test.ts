import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};

function harness(removed: number) {
  const list = {
    id: "board-1",
    spaceId: actor.spaceId,
    name: "Board",
    ticketPrefix: "RAK",
    nextNumber: 4,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const deleteMany = vi.fn(async () => ({ count: removed }));
  const ticketChanges = vi.fn(async () => {});
  const prisma = {
    space: { findUnique: vi.fn(async () => null) },
    board: { findUnique: vi.fn(async () => list) },
    ticket: { deleteMany },
  };
  const client = createRouterClient(
    createRouter({
      prisma,
      boardEvents: { follow: vi.fn(), notify: vi.fn() },
      ticketChanges,
    } as unknown as RouterDeps),
    { context: { actor } },
  );
  return { client, deleteMany, ticketChanges };
}

it("deletes only the target board ticket in the actor's space and broadcasts the change", async () => {
  const { client, deleteMany, ticketChanges } = harness(1);
  await expect(client.tickets.remove({ id: "ticket-1" })).resolves.toEqual({ ok: true });
  expect(deleteMany).toHaveBeenCalledWith({
    where: { id: "ticket-1", spaceId: "space-1", boardId: "board-1" },
  });
  expect(ticketChanges).toHaveBeenCalledWith({
    spaceId: "space-1",
    boardId: "board-1",
    ticketId: "ticket-1",
    assigneeBotId: null,
    wakeAssignee: false,
  });
});

it("refuses a ticket outside the space/board without broadcasting", async () => {
  const { client, ticketChanges } = harness(0);
  await expect(client.tickets.remove({ id: "ticket-foreign" })).rejects.toThrow(
    "Resource not found",
  );
  expect(ticketChanges).not.toHaveBeenCalled();
});
