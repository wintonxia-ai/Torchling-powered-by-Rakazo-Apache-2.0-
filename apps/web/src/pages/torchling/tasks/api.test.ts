// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { getOptions, listWork, setActiveSpaceId, WorkConflictError } from "./api";

vi.mock("../../../lib/query/rpc", () => ({ recheckSessionOnUnauthorized: vi.fn() }));
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset());
});
afterEach(() => {
  setActiveSpaceId(null);
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("resolves active space, spaceId and legacy space in order for group options", async () => {
  request.mockImplementation(async () => Response.json({}));
  window.history.replaceState(null, "", "/?spaceId=project&space=legacy");
  setActiveSpaceId("active");
  const source = { threadId: "tlt_x", messageId: "tlm_y" };
  await getOptions(source);
  setActiveSpaceId(null);
  await getOptions(source);
  window.history.replaceState(null, "", "/?space=legacy");
  await getOptions(source);
  expect(
    request.mock.calls.map(([, options]) => new Headers(options?.headers).get("x-rakazo-space-id")),
  ).toEqual(["active", "project", "legacy"]);
  for (const [url] of request.mock.calls)
    expect(url).toBe("/api/torchling/work/options?threadId=tlt_x&messageId=tlm_y");
});

it("rechecks once before parsing a non-JSON 401 and does not retry", async () => {
  request.mockResolvedValueOnce(new Response("expired", { status: 401 }));
  await expect(listWork()).rejects.toMatchObject({ status: 401 });
  expect(recheckSessionOnUnauthorized).toHaveBeenCalledWith(401);
  expect(request).toHaveBeenCalledTimes(1);
});

it("passes a deadline signal through the fetch and body reader", async () => {
  const controller = new AbortController();
  const deadline = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  request.mockImplementationOnce(async () => {
    controller.abort();
    return Response.json({});
  });
  await expect(listWork()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(deadline).toHaveBeenCalledWith(20000);
  expect(request.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  expect(request).toHaveBeenCalledTimes(1);
});

it("rejects an oversized success response without replaying it", async () => {
  request.mockResolvedValueOnce(Response.json({}, { headers: { "content-length": "4194305" } }));
  await expect(listWork()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps the conflict status even when the failure body exceeds its bound", async () => {
  request.mockResolvedValueOnce(
    Response.json({ error: "too large" }, { status: 409, headers: { "content-length": "65537" } }),
  );
  await expect(listWork()).rejects.toBeInstanceOf(WorkConflictError);
  expect(request).toHaveBeenCalledTimes(1);
});
