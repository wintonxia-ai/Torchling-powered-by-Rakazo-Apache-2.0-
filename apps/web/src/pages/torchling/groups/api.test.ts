// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  acceptInvite,
  declineInvite,
  leaveGroup,
  listGroups,
  removeMember,
  revokeMember,
  revokeMessage,
  revokeShare,
  sendMessage,
  setActiveSpaceId,
  withdrawInvite,
} from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  setActiveSpaceId(null);
});
it("sends a strict JSON object on all fieldless decisions, including accept, decline, remove and leave", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetcher);
  setActiveSpaceId("team");
  await Promise.all([
    acceptInvite("i"),
    declineInvite("i"),
    withdrawInvite("i"),
    removeMember("g", "m"),
    revokeMember("g", "m"),
    revokeMessage("g", "x"),
    revokeShare("g", "s"),
    leaveGroup("g"),
  ]);
  expect(fetcher).toHaveBeenCalledTimes(8);
  for (const [url, init] of fetcher.mock.calls) {
    expect(String(url)).toMatch(/^\/api\/torchling\/groups\//);
    expect(init).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json", "x-rakazo-space-id": "team" },
      body: "{}",
    });
  }
  const message = { body: "好", requestId: "r" };
  await sendMessage("g", message);
  await listGroups();
  expect(fetcher.mock.calls.at(-2)?.[1]?.body).toBe(JSON.stringify(message));
  expect(fetcher.mock.calls.at(-1)?.[1]?.body).toBeUndefined();
});
it("surfaces permission and stale state responses without retrying writes", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: "DENIED" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ code: "CONFLICT" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(removeMember("g", "m")).rejects.toMatchObject({ status: 403 });
  await expect(acceptInvite("i")).rejects.toMatchObject({ status: 409 });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
