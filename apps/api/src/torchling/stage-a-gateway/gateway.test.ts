import { DeviceFrameSchema, incompatibleRuntime, runtimePolicy } from "@rakazo/contracts/stage-a";
import { runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { expect, it, vi } from "vitest";
import type { Authority } from "./gateway.js";
import { Gateway } from "./gateway.js";

it("dispatches only authorized gaps and rejects incomplete cursor sets before sending", async () => {
  const c = {
    userId: "u",
    deviceId: "d",
    installationId: "i",
    connectionId: "cx",
    capabilities: ["runtime.v1"],
    v: 1 as const,
  };
  const h = { v: 1, connectionId: "cx", deviceId: "d" };
  const gap = { ...h, kind: "gap", runId: "r", fromSeq: "1" };
  const resume = {
    ...h,
    kind: "resume",
    installationId: "i",
    cursors: [
      { runId: "r", ack: "0" },
      { runId: "second", ack: "0" },
    ],
  };
  const frames: unknown[] = [];
  const unexpected = async (): Promise<never> => {
    throw Error("unexpected");
  };
  let installationId = "i";
  const authority: Authority = {
    authenticate: async () => true,
    reconcile: async () => [
      { runId: "r", ack: "1" },
      { runId: "other", ack: "0" },
    ],
    current: async () => ({
      bindingId: "b",
      bindingRevision: "1",
      installationId,
      deviceId: "d",
      accountRef: "a",
      scopeDigest: "a".repeat(64),
      fence: "1",
      expiresAt: "2060-01-01T00:00:00.000Z",
    }),
    commit: unexpected,
    receipt: unexpected,
    reserve: unexpected,
  };
  const g = new Gateway(c, authority, (f) => frames.push(f));
  await expect(g.deliver(gap)).rejects.toThrow();
  await expect(g.receive(resume)).rejects.toThrow();
  expect(g.online()).toBe(false);
  expect(frames).toEqual([]);
  authority.reconcile = async () => [];
  await g.receive({ ...resume, kind: "hello", cursors: [] });
  await expect(g.deliver({ ...gap, fromSeq: "0" })).rejects.toThrow();
  await g.deliver(gap);
  installationId = "other";
  await expect(g.deliver(gap)).rejects.toThrow();
  expect(frames).toEqual([gap]);
});
it("expires after three missing heartbeats and rejects old connection, role and install", async () => {
  const c = {
    userId: "u",
    deviceId: "d",
    installationId: "i",
    connectionId: "cx",
    capabilities: ["runtime.v1"],
    v: 1 as const,
  };
  const h = { v: 1, connectionId: "cx", deviceId: "d" };
  const hello = { ...h, kind: "hello", installationId: "i", cursors: [] };
  const beat = { ...h, kind: "heartbeat", active: [] };
  let time = 0;
  const unexpected = async (): Promise<never> => {
    throw Error("unexpected authority operation");
  };
  const authority: Authority = {
    authenticate: async () => true,
    reconcile: async () => true,
    current: unexpected,
    commit: unexpected,
    receipt: unexpected,
    reserve: unexpected,
  };
  const g = new Gateway(
    c,
    authority,
    () => {},
    () => time,
  );
  await expect(g.receive({ ...hello, installationId: "other" })).rejects.toThrow();
  await g.receive(hello);
  await expect(g.receive({ ...beat, connectionId: "old" })).rejects.toThrow();
  await expect(g.receive({ ...h, kind: "ack", runId: "r", throughSeq: "99" })).rejects.toThrow();
  time = 15000;
  await g.receive(beat);
  time += 44999;
  expect(g.online()).toBe(true);
  time++;
  expect(g.online()).toBe(false);
  await expect(g.receive(beat)).rejects.toThrow();
});
it("admits version one only after the declared full inventory has been persisted", async () => {
  const policy = runtimePolicy(["3.1.0"]);
  expect(incompatibleRuntime(1, "3.0.1-stage-a", policy)).toBeNull();
  expect(incompatibleRuntime(1, "3.0.1", policy)).toBeNull();
  expect(incompatibleRuntime(1, "3.0.1-stage", policy)).toBe("client_too_old");
  expect(incompatibleRuntime(1, "3.1.0", policy)).toBe("client_withdrawn");
  expect(incompatibleRuntime(1, "3.0.1-beta.2", runtimePolicy([], "3.0.1-beta.10"))).toBe(
    "client_too_old",
  );
  expect(incompatibleRuntime(2, "4.0.0", policy)).toBe("protocol_incompatible");
  const deviceId = "dev",
    connectionId = "c",
    header = { deviceId, connectionId, v: 1 as const };
  const client = {
    ...header,
    userId: "u",
    installationId: deviceId,
    capabilities: ["runtime.v1"],
    clientVersion: "3.0.1-stage-a",
    policy,
  };
  const send = vi.fn(),
    observe = vi.fn(async () => true);
  const g = new Gateway(
    client,
    {
      authenticate: async () => true,
      reconcile: async () => [],
      observe,
      current: vi.fn(),
      commit: vi.fn(),
      receipt: vi.fn(),
      reserve: vi.fn(),
    },
    send,
  );
  await g.receive({ ...header, kind: "hello", cursors: [], installationId: deviceId });
  expect(g.online()).toBe(false);
  const facts = {
    ...header,
    kind: "inventory",
    nodeKind: "local",
    hostname: "local",
    os: { platform: "win32", release: "10", arch: "x64" },
    runtimeVersion: client.clientVersion,
    isolationVerified: false,
    agents: [],
    probedAt: new Date().toISOString(),
    capabilitiesDigest: runtimeDigest({
      os: { platform: "win32", release: "10", arch: "x64" },
      runtimeVersion: client.clientVersion,
      isolationVerified: false,
      agents: [],
    }),
  };
  expect(observe).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  await g.receive(facts);
  expect(g.online()).toBe(true);
  expect(send).toHaveBeenCalledWith({
    ...header,
    kind: "ready",
    policy,
    capabilitiesDigest: facts.capabilitiesDigest,
  });
  expect(DeviceFrameSchema.safeParse(send.mock.calls[0]?.[0]).success).toBe(false);
  await expect(g.receive({ ...facts, runtimeVersion: "3.1.0" })).rejects.toThrow(
    "inventory_version_mismatch",
  );
  expect(observe).toHaveBeenCalledTimes(1);
  expect(g.online()).toBe(false);
});
