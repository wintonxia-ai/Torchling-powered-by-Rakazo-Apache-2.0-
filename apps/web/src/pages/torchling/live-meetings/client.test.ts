// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  meFlag,
  probeLiveMeetingsEnabled,
  readLiveMeetingsEnabled,
  rememberLiveMeetingsEnabled,
  setLiveMeetingsEnabledForTest,
} from "./client";

beforeEach(() => {
  setLiveMeetingsEnabledForTest(null);
  sessionStorage.clear();
});

afterEach(() => {
  setLiveMeetingsEnabledForTest(null);
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("reads liveMeetingsEnabled from oRPC json, nested me, and the root payload", () => {
  expect(meFlag({ json: { liveMeetingsEnabled: true } })).toBe(true);
  expect(meFlag({ json: { liveMeetingsEnabled: false } })).toBe(false);
  expect(meFlag({ liveMeetingsEnabled: true })).toBe(true);
  expect(meFlag({ me: { liveMeetingsEnabled: true } })).toBe(true);
  expect(meFlag({ json: { me: { liveMeetingsEnabled: false } } })).toBe(false);
  expect(meFlag({ json: { liveMeetingsEnabled: "true" } })).toBeNull();
  expect(meFlag({ json: {} })).toBeNull();
  expect(meFlag({})).toBeNull();
  expect(meFlag(null)).toBeNull();
});

it("keeps a strict false from /rpc/me instead of falling back to a cached true", async () => {
  const spaceId = "space-flag-false";
  rememberLiveMeetingsEnabled(spaceId, true);
  expect(readLiveMeetingsEnabled(spaceId)).toBe(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ json: { liveMeetingsEnabled: false } })),
  );
  await expect(probeLiveMeetingsEnabled(spaceId)).resolves.toBe(false);
  expect(readLiveMeetingsEnabled(spaceId)).toBe(false);
});

it("accepts the oRPC json true payload and does not treat a missing flag as false", async () => {
  const spaceId = "space-flag-true";
  rememberLiveMeetingsEnabled(spaceId, false);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ json: { liveMeetingsEnabled: true } })),
  );
  await expect(probeLiveMeetingsEnabled(spaceId)).resolves.toBe(true);
  expect(readLiveMeetingsEnabled(spaceId)).toBe(true);

  rememberLiveMeetingsEnabled(spaceId, true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ json: { meetingsEnabled: true } })),
  );
  await expect(probeLiveMeetingsEnabled(spaceId)).resolves.toBe(true);
  expect(readLiveMeetingsEnabled(spaceId)).toBe(true);
});
