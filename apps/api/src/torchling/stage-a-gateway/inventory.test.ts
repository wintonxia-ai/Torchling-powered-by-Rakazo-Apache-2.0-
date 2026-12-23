import { randomUUID } from "node:crypto";
import type { LocalRuntimeProtocol } from "@rakazo/contracts/stage-a";
import { DeviceFrameSchema, runtimePolicy } from "@rakazo/contracts/stage-a";
import { runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import { Gateway } from "./gateway.js";

const hdr = { v: 1 as const, connectionId: "current", deviceId: "device" };
const facts = {
  runtimeVersion: "3.0.7",
  os: { platform: "win32", release: "10", arch: "x64" },
  agents: [],
  isolationVerified: false,
};
async function open(saved = true) {
  const frames: LocalRuntimeProtocol[] = [];
  const observe = vi.fn(async () => saved);
  let now = Date.now();
  const gateway = new Gateway(
    {
      ...hdr,
      clientVersion: facts.runtimeVersion,
      userId: "u",
      installationId: "device",
      capabilities: ["runtime.v1"],
      policy: runtimePolicy(),
    },
    {
      authenticate: async () => true,
      reconcile: async () => [],
      observe,
      current: vi.fn(),
      receipt: vi.fn(),
      commit: vi.fn(),
      reserve: vi.fn(),
    },
    (f) => frames.push(f),
    () => now,
    () => true,
  );
  await gateway.receive({ ...hdr, kind: "resume", installationId: "device", cursors: [] });
  const challenge = frames[0];
  if (challenge?.kind !== "inventory_challenge") throw Error("challenge required");
  const inventory = {
    ...hdr,
    ...facts,
    kind: "inventory",
    nodeKind: "local",
    hostname: "test",
    capabilitiesDigest: runtimeDigest(facts),
    challenge: challenge.challenge,
    sequence: challenge.sequence,
    probeMs: 0,
    probedAt: challenge.serverNow,
  };
  return {
    frames,
    inventory,
    gateway,
    observe,
    async beat(ms: number) {
      now += ms;
      await gateway.receive({ ...hdr, kind: "heartbeat", active: [] });
    },
  };
}
it("authenticates before the challenge and rotates it on the five-minute heartbeat", async () => {
  const { frames, gateway, inventory, beat } = await open();
  expect(DeviceFrameSchema.safeParse(frames[0]).success).toBe(false);
  expect(gateway.readyForDispatch(true)).toBe(false);
  await gateway.receive({ ...inventory, clockSkewMs: -600000 });
  expect(gateway.readyForDispatch(true)).toBe(true);
  for (let i = 0; i < 20; i++) await beat(15000);
  const renewed = frames.at(-1);
  if (renewed?.kind !== "inventory_challenge") throw Error("no refresh");
  expect(renewed.sequence).toBe(2);
  expect(renewed.challenge).not.toBe(inventory.challenge);
  expect(() => gateway.requestProbe(randomUUID())).toThrow();
  await gateway.receive({
    ...hdr,
    kind: "inventory_ack",
    capabilitiesDigest: inventory.capabilitiesDigest,
    challenge: renewed.challenge,
    sequence: 2,
    probeMs: 0,
    probedAt: renewed.serverNow,
  });
  expect(frames.at(-1)?.kind).toBe("ready");
});
it.each([
  ["inventory_challenge_invalid", { challenge: undefined }],
  ["inventory_challenge_invalid", { probeRequestId: randomUUID() }],
  ["inventory_out_of_order", { sequence: 2 }],
  ["inventory_clock_skew", { probeMs: 1 }],
  ["inventory_digest_invalid", { capabilitiesDigest: "0".repeat(64) }],
  ["inventory_invalid", { hostname: "" }],
] as const)("closes without observing a rejected report (%s)", async (reason, patch) => {
  const { gateway, inventory, frames, observe } = await open();
  await expect(gateway.receive({ ...inventory, ...patch })).rejects.toThrow(reason);
  expect(frames).toHaveLength(2);
  expect(frames[1]).toEqual({ ...hdr, kind: "inventory_rejected", reason });
  expect(DeviceFrameSchema.safeParse(frames[1]).success).toBe(false);
  expect(observe).not.toHaveBeenCalled();
  expect(gateway.readyForDispatch(true)).toBe(false);
});
it("does not become dispatchable if the transaction updates zero rows", async () => {
  const { gateway, inventory, frames } = await open(false);
  await expect(gateway.receive(inventory)).rejects.toThrow("inventory_unavailable");
  expect(frames.at(-1)?.kind).toBe("inventory_rejected");
  expect(gateway.readyForDispatch(true)).toBe(false);
});
it("never extends challenge freshness by receiving heartbeats", async () => {
  const { gateway, beat, frames } = await open();
  await beat(30000);
  await beat(30000);
  await expect(beat(1)).rejects.toThrow("inventory_stale");
  expect(frames.map((f) => f.kind)).toEqual(["inventory_challenge", "inventory_rejected"]);
  expect(gateway.readyForDispatch(true)).toBe(false);
});
