import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { crossSpaceCommunicationAllowed } from "./cross-space-communication.js";

const sender = {
  id: "sender",
  spaceId: "space-a",
  crossSpaceCommunication: true,
  archivedAt: null,
};
const recipient = {
  id: "recipient",
  spaceId: "space-b",
  crossSpaceCommunication: true,
  archivedAt: null,
};

describe("cross-space bot communication", () => {
  it.each([
    { name: "no active grant", bots: [sender, recipient], allowed: false },
    {
      name: "sender off",
      bots: [{ ...sender, crossSpaceCommunication: false }, recipient],
      allowed: false,
    },
    {
      name: "recipient off",
      bots: [sender, { ...recipient, crossSpaceCommunication: false }],
      allowed: false,
    },
    {
      name: "missing permission",
      bots: [sender, { ...recipient, crossSpaceCommunication: undefined }],
      allowed: false,
    },
    { name: "missing bot", bots: [sender], allowed: false },
    {
      name: "archived bot",
      bots: [sender, { ...recipient, archivedAt: new Date() }],
      allowed: false,
    },
    {
      name: "same space",
      bots: [
        { ...sender, crossSpaceCommunication: false },
        { ...recipient, spaceId: sender.spaceId, crossSpaceCommunication: false },
      ],
      allowed: true,
    },
  ])("$name", async ({ bots, allowed }) => {
    const prisma = { $queryRaw: vi.fn().mockResolvedValueOnce(bots).mockResolvedValue([]) };
    expect(
      await crossSpaceCommunicationAllowed(
        prisma as unknown as PrismaClient,
        sender.id,
        recipient.id,
      ),
    ).toBe(allowed);
  });
});

it("preserves direction under the pair lock even when row order is reversed", async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce([recipient, sender])
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ id: sender.id }]);
  expect(
    await crossSpaceCommunicationAllowed(
      { $queryRaw: query } as unknown as PrismaClient,
      sender.id,
      recipient.id,
    ),
  ).toBe(true);
  expect(query.mock.calls[1]?.slice(1)).toEqual([sender.id, recipient.id]);
  expect(query.mock.calls[1]?.[0].join("")).toContain("cwf:pair:");
  expect(query.mock.calls[2]?.slice(1)).toEqual([recipient.id, sender.id]);
});
