// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getTeamLeaderEntry, setActiveSpaceId, transferOwner } from "./index";

const request = vi.fn<typeof fetch>();
const teamId = "55555555-5555-4555-8555-555555555555";
const confirmationId = "66666666-6666-4666-8666-666666666666";
const team = {
  teamId,
  name: "项目助手组",
  spaceId: "s1",
  leaderId: "b0",
  revision: 3,
  grantRevision: 9,
  candidates: [{ botId: "b1", name: "乙" }],
};
const preview = {
  teamId,
  confirmationId,
  previousLeaderId: "b0",
  nextLeaderId: "b1",
  revision: 3,
  grantRevision: 9,
};
const input = { orgId: teamId, newOwnerId: "b1", expectedRevision: 3, requestId: "choice" };
beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset());
  setActiveSpaceId(team.spaceId);
});
afterEach(() => {
  setActiveSpaceId(null);
  vi.unstubAllGlobals();
});

it("refuses the legacy shortcut and missing grant without preparing or confirming", async () => {
  await expect(transferOwner({ ...input, expectedGrantRevision: 9 })).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    transferOwner(input, { ...preview, expiresAt: new Date(Date.now() + 60000).toISOString() }),
  ).rejects.toMatchObject({ status: 409 });
  expect(request).not.toHaveBeenCalled();
});

it("maps a closed service to a refusal distinct from an obsolete entry", async () => {
  request.mockResolvedValueOnce(Response.json({ code: "CLOSED" }, { status: 503 }));
  await expect(getTeamLeaderEntry(teamId, 3, 9)).rejects.toMatchObject({ status: 503 });
});
it("does not confirm a preview which has expired or changed its grant", async () => {
  await expect(
    transferOwner(
      { ...input, expectedGrantRevision: 9 },
      { ...preview, expiresAt: new Date(0).toISOString() },
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    transferOwner(
      { ...input, expectedGrantRevision: 10 },
      { ...preview, expiresAt: new Date(Date.now() + 60000).toISOString() },
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(request).not.toHaveBeenCalled();
});
it("refuses a leader response for another grant revision and does not retry an old URL after revocation", async () => {
  request
    .mockResolvedValueOnce(Response.json({ ...team, grantRevision: 10, messages: [] }))
    .mockResolvedValueOnce(
      Response.json({ code: "FORBIDDEN", error: "无权访问" }, { status: 403 }),
    );
  await expect(getTeamLeaderEntry(teamId, 3, 9)).rejects.toThrow("未能核实负责人入口");
  await expect(getTeamLeaderEntry(teamId, 3, 9)).rejects.toMatchObject({ status: 403 });
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe(`/api/v1/torchling/org/teams/${teamId}/leader/3/9`);
    expect(options?.cache).toBe("no-store");
    expect(new Headers(options?.headers).get("x-rakazo-space-id")).toBe("s1");
  }
});
