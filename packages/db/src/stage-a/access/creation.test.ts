import { expect, it, vi } from "vitest";
import { appointOnCreate, projectBot } from "./creation.js";
import type { AccessTx } from "./positions.js";

const seat = { bot: "same", org: "org", uid: "me", space: "home", role: "ROLE-003" };
for (const kind of ["studio", "import", "registered", "default"] as const)
  it(`confirms the assigned role in the ${kind} transaction`, async () => {
    const $queryRaw = vi.fn(),
      $executeRaw = vi.fn(async () => 1);
    const tx = { $queryRaw, $executeRaw } as unknown as AccessTx;
    const privateSeat = kind === "studio" || kind === "import";
    const roles = privateSeat ? ["ROLE-001", seat.role] : [seat.role];
    if (privateSeat)
      $queryRaw.mockResolvedValueOnce([{ main: true }]).mockResolvedValueOnce([{ revision: 1 }]);
    $queryRaw.mockResolvedValueOnce([{ roles, revision: 1 }]);
    const source = { kind, session: "test" };
    expect(await appointOnCreate(tx, seat, source)).toEqual({ bot: seat.bot, roles, revision: 1 });
    expect($executeRaw).toHaveBeenCalledTimes(kind === "default" ? 1 : 0);
    await expect(appointOnCreate(tx, { ...seat, role: "ROLE-009" }, source)).rejects.toThrow();
    $queryRaw.mockResolvedValue([{ revision: 1, roles: [] }]);
    await expect(appointOnCreate(tx, seat, source)).rejects.toThrow();
  });
it("preserves linked identity, archives original seats and protects leaders", () => {
  const row = { id: "original", roles: [seat.role], kind: "team" as const };
  expect(projectBot({ ...row, linked: true }, "detach")).toEqual({
    id: "original",
    ownership: "personal",
    roles: [],
    archived: false,
  });
  expect(projectBot(row, "detach").archived).toBe(true);
  expect(() => projectBot({ ...row, main: true }, "detach")).toThrow();
  expect(projectBot({ ...row, pending: true }).roles).toEqual([]);
  expect(
    ["private", "project", "public", "team"].map(
      (kind) =>
        projectBot({ ...row, kind: kind as "private" | "public" | "project" | "team" }).ownership,
    ),
  ).toEqual(["personal", "project", "enterprise", "organization"]);
});
