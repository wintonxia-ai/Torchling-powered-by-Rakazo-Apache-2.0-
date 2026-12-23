import path from "node:path";
import { deferred } from "@rakazo/core/test-async";
import type Docker from "dockerode";
import { describe, expect, it, vi } from "vitest";
import {
  computerBridgeNameFor,
  computerNetworkNameFor,
  computerNetworkNamesForCleanup,
  computerNetworkOwnerFor,
  containerCreateOptions,
  containerNameFor,
  hostComputerUser,
  resolveComputerEgressMode,
  resolveScreenNetworkMode,
} from "./computer-spec.js";
import { dataDir, docker, supervisorToken } from "./context.js";
import { verifyRestrictedEgress } from "./egress-probe.js";
import { HostCapacity, hostLimits, supervisorNamespace } from "./host-capacity.js";
import { isRakazoContainer, safeNativeComputer } from "./identity.js";
import { assertNativeNetwork, namespaceProbe } from "./networks.js";
import { supervisorApp } from "./routes.js";

vi.mock("./home-ownership.js", () => ({ assertComputerHomeWritable: async () => {} }));
vi.mock("node:fs/promises", async (original) => ({ ...(await original()), mkdir: vi.fn() }));

it.each(["create", "resume", "memory"])(
  "refuses %s at the HTTP boundary before Docker mutations",
  async (scenario) => {
    vi.stubEnv("HOSTNAME", "");
    vi.stubEnv("RAKAZO_HOST_MAX_COMPUTERS", "1");
    vi.stubEnv("RAKAZO_HOST_MIN_AVAILABLE_MIB", "999999999");
    const botId = "bot",
      spaceId = "space",
      network = computerNetworkNameFor(botId);
    const info = {
      Image: "image",
      Config: {
        User: hostComputerUser(),
        Labels: { "rakazo.managed": "true", "rakazo.botId": botId, "rakazo.spaceId": spaceId },
      },
      HostConfig: { NetworkMode: network, PortBindings: {} },
      State: { Running: false },
      NetworkSettings: { Networks: { [network]: { NetworkID: "net" } } },
    };
    const start = vi.fn();
    const create = vi
      .spyOn(docker, "createContainer")
      .mockRejectedValue(new Error("unexpected create"));
    const createNetwork = vi
      .spyOn(docker, "createNetwork")
      .mockRejectedValue(new Error("unexpected network"));
    vi.spyOn(docker, "getImage").mockReturnValue({
      inspect: async () => ({ Id: "image" }),
    } as never);
    vi.spyOn(docker, "getNetwork").mockReturnValue({
      inspect: async () => ({ Id: "net", EnableIPv6: true }),
    } as never);
    vi.spyOn(docker, "getContainer").mockReturnValue({
      id: "stopped",
      inspect: async () => info,
      start,
    } as never);
    vi.spyOn(docker, "listContainers")
      .mockResolvedValueOnce((scenario === "resume" ? [{ Id: "stopped" }] : []) as never)
      .mockResolvedValueOnce(
        (scenario === "memory"
          ? []
          : [{ Id: "foreign", State: "running", Labels: { "rakazo.botId": "other" } }]) as never,
      );
    const res = await supervisorApp.request("/computers", {
      method: "POST",
      headers: {
        authorization: `Bearer ${supervisorToken}`,
        "content-type": "application/json",
        "x-rakazo-bot-id": botId,
        "x-rakazo-space-id": spaceId,
      },
      body: JSON.stringify({ botId, spaceId, homePath: path.join(dataDir, "homes", botId) }),
    });
    expect(res.status).toBe(scenario === "memory" ? 503 : 429);
    expect(await res.json()).toMatchObject({
      code: scenario === "memory" ? "HOST_MEMORY_LOW" : "HOST_COMPUTER_LIMIT",
    });
    expect(start).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(createNetwork).not.toHaveBeenCalled();
  },
);

function host(memory = 55000) {
  const containers: Pick<Docker.ContainerInfo, "Id" | "State" | "Labels">[] = [];
  const release = vi.fn();
  const gate = new HostCapacity(
    async () => containers,
    async () => memory,
    () => hostLimits({}),
    async () => release,
  );
  return { containers, gate, release };
}

describe("host admission", () => {
  it("reserves only four of six simultaneous starts, including invisible creates and resumes", async () => {
    const { gate, release } = host();
    const wait = deferred<void>();
    const admitted: number[] = [];
    const jobs = Array.from({ length: 6 }, (_, i) =>
      gate.start(i % 2 ? `resume-${i}` : undefined, async () => {
        admitted.push(i);
        await wait.promise;
      }),
    );
    const settled = Promise.allSettled(jobs);
    await expect(jobs[4]).rejects.toMatchObject({ code: "HOST_COMPUTER_LIMIT" });
    await expect(jobs[5]).rejects.toMatchObject({ code: "HOST_COMPUTER_LIMIT" });
    expect(admitted).toEqual([0, 1, 2, 3]);
    expect(release).not.toHaveBeenCalled();
    wait.resolve();
    expect((await settled).filter((j) => j.status === "fulfilled")).toHaveLength(4);
    expect(release).toHaveBeenCalledOnce();
  });
  it("counts legacy, paused, restarting and created computers across spaces until exit", async () => {
    const { gate, containers } = host();
    containers.push(
      ...["running", "paused", "restarting", "created"].map((State, i) => ({
        State,
        Id: String(i),
        Labels: { [i % 2 ? "rakazo.managed" : "rakazo.botId"]: i % 2 ? "true" : "old" },
      })),
    );
    const start = vi.fn(async () => true);
    await expect(gate.start(undefined, start)).rejects.toMatchObject({
      code: "HOST_COMPUTER_LIMIT",
    });
    expect(start).not.toHaveBeenCalled();
    await expect(gate.start("3", start)).resolves.toBe(true);
    containers[0]!.State = "exited";
    await expect(gate.start("stopped", start)).resolves.toBe(true);
  });
  it("releases a failed create and counts a visible pending container only once", async () => {
    const { gate, containers } = host();
    const three = Array.from({ length: 3 }, (_, i) => ({
      State: "running",
      Id: String(i),
      Labels: { "rakazo.botId": "old" },
    }));
    containers.push(...three);
    await expect(
      gate.start(undefined, async () => {
        throw new Error("failed");
      }),
    ).rejects.toThrow("failed");
    containers.pop();
    await gate.start(undefined, async (created) => {
      containers.push({ Id: "new", State: "created", Labels: { "rakazo.botId": "new" } });
      created("new");
      await expect(gate.start(undefined, async () => true)).resolves.toBe(true);
    });
  });
  it("protects the post-start floor including pending memory", async () => {
    const { gate } = host(20480 + 2560);
    await gate.start(undefined, async () => {
      await expect(gate.start("resume", async () => true)).rejects.toMatchObject({
        code: "HOST_MEMORY_LOW",
      });
    });
    await expect(host(20479).gate.start(undefined, async () => true)).rejects.toMatchObject({
      code: "HOST_MEMORY_LOW",
    });
    await expect(host(Number.NaN).gate.start(undefined, async () => true)).rejects.toMatchObject({
      code: "HOST_CAPACITY_UNAVAILABLE",
    });
  });
  it("refuses invalid overrides and unavailable host authority", async () => {
    expect(hostLimits({})).toEqual({ maxComputers: 4, minAvailableMiB: 20480 });
    expect(hostLimits({ RAKAZO_HOST_MAX_COMPUTERS: "12" }).maxComputers).toBe(12);
    expect(() => hostLimits({ RAKAZO_HOST_MAX_COMPUTERS: "13" })).toThrow(
      "RAKAZO_HOST_MAX_COMPUTERS",
    );
    expect(() =>
      hostLimits({ NODE_ENV: "production", RAKAZO_HOST_MIN_AVAILABLE_MIB: "1" }),
    ).toThrow();
    const gate = new HostCapacity(
      async () => [],
      async () => 55000,
      () => hostLimits({}),
      async () => {
        throw new Error("busy");
      },
    );
    await expect(gate.start(undefined, async () => true)).rejects.toMatchObject({
      code: "HOST_CAPACITY_UNAVAILABLE",
    });
  });
});

describe("native supervisor isolation", () => {
  it("pins compute, logs and loopback, refuses unsafe starts and mounts", () => {
    vi.stubEnv("RAKAZO_SUPERVISOR_NAMESPACE", "one");
    vi.stubEnv("RAKAZO_COMPUTER_MEMORY", "unlimited");
    vi.stubEnv("RAKAZO_COMPUTER_SWAP", "unlimited");
    const input = {
      botId: "bot",
      spaceId: "space",
      image: "image",
      name: containerNameFor("bot"),
      networkMode: computerNetworkNameFor("bot"),
      homePath: "/data/homes/bot",
    };
    const config = containerCreateOptions(input);
    expect(config.HostConfig).toMatchObject({
      Memory: 2147483648,
      MemorySwap: 2147483648,
      NanoCpus: 2000000000,
      PidsLimit: 2048,
      Privileged: false,
      CgroupParent: "torchling3computers.slice",
      LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } },
    });
    expect(() => containerCreateOptions({ ...input, networkMode: "host" })).toThrow();
    expect(() => containerCreateOptions({ ...input, homePath: "/var/run/docker.sock" })).toThrow();
    expect(() =>
      containerCreateOptions({
        ...input,
        mounts: [{ source: "/etc", target: "/mnt/extra", readOnly: true }],
      }),
    ).toThrow();
    const unsafe = (extra: object) =>
      safeNativeComputer(
        { HostConfig: { ...config.HostConfig, ...extra } } as Docker.ContainerInspectInfo,
        "bot",
      );
    expect(unsafe({})).toBe(true);
    expect(unsafe({ Privileged: true })).toBe(false);
    expect(unsafe({ NetworkMode: "host" })).toBe(false);
    expect(unsafe({ MemorySwap: 0 })).toBe(false);
    expect(unsafe({ PortBindings: { port: [{ HostIp: "0.0.0.0" }] } })).toBe(false);
  });
  it("rejects shared networks and fallback to open in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SANDBOX_COMPUTER_EGRESS", undefined);
    expect(resolveComputerEgressMode()).toBe("restricted");
    expect(() => resolveComputerEgressMode("auto")).toThrow();
    expect(() => resolveComputerEgressMode("open")).toThrow();
    expect(() => resolveScreenNetworkMode("internal")).toThrow();
  });
  it("never adopts another home or installation or visits legacy network names", () => {
    vi.stubEnv("RAKAZO_SUPERVISOR_NAMESPACE", "one");
    const name = computerNetworkNameFor("bot");
    const bridge = computerBridgeNameFor("bot");
    expect(bridge).toMatch(/^rakazo-ct[0-9a-f]{6}$/);
    expect(computerNetworkNamesForCleanup("bot")).toEqual([name]);
    const info = {
      Id: "id",
      Name: `/${containerNameFor("bot")}`,
      Config: {
        Labels: {
          "rakazo.managed": "true",
          "rakazo.botId": "bot",
          "rakazo.spaceId": "s",
          "rakazo.supervisorNamespace": supervisorNamespace(),
        },
      },
      Mounts: [
        { Source: path.join(dataDir, "homes", "bot"), Destination: "/home/rakazo", Type: "bind" },
      ],
    } as unknown as Docker.ContainerInspectInfo;
    expect(isRakazoContainer(info, "bot", "s")).toBe(true);
    expect(isRakazoContainer({ ...info, Mounts: [] }, "bot", "s")).toBe(false);
    const net = {
      Id: "n",
      Name: name,
      Driver: "bridge",
      EnableIPv6: false,
      Labels: {
        "rakazo.computerOwner": computerNetworkOwnerFor(dataDir, undefined),
        "rakazo.botId": "bot",
      },
      Options: { "com.docker.network.bridge.name": bridge },
    } as unknown as Docker.NetworkInspectInfo;
    expect(() => assertNativeNetwork(net, "bot")).not.toThrow();
    expect(() => assertNativeNetwork({ ...net, Labels: {} }, "bot")).toThrow();
    vi.stubEnv("RAKAZO_SUPERVISOR_NAMESPACE", "two");
    expect(computerBridgeNameFor("bot")).not.toBe(bridge);
    expect(computerNetworkNameFor("bot")).not.toBe(name);
    expect(isRakazoContainer(info, "bot", "s")).toBe(false);
    expect(() => assertNativeNetwork(net, "bot")).toThrow();
    delete info.Config.Labels["rakazo.supervisorNamespace"];
    expect(isRakazoContainer(info, "bot", "s")).toBe(false);
  });
  it("runs the shared verifier on its own bridge and never cleans up a name collision", async () => {
    const remove = vi.fn(async () => {});
    const getNetwork = vi.fn();
    const createNetwork = vi.fn(async (opts: Docker.NetworkCreateOptions) => ({
      id: "private-id",
      remove,
      inspect: async () => ({
        ...opts,
        Id: "private-id",
        IPAM: { Config: [{ Gateway: "172.20.0.1" }] },
      }),
    }));
    const createContainer = vi.fn(async () => ({
      start: async () => {},
      wait: async () => ({ StatusCode: 0 }),
      remove: async () => {},
    }));
    const client = { createNetwork, getNetwork, createContainer } as unknown as Docker;
    namespaceProbe(client, "abcdef123");
    await verifyRestrictedEgress(client, "image");
    expect(createNetwork).toHaveBeenCalledWith(
      expect.objectContaining({
        Name: "torchling3-probe-abcdef123",
        Options: { "com.docker.network.bridge.name": "rakazo-cpabcdef" },
      }),
    );
    expect(createContainer).toHaveBeenCalledWith(
      expect.objectContaining({
        HostConfig: expect.objectContaining({ NetworkMode: "private-id" }),
      }),
    );
    createNetwork.mockRejectedValueOnce(new Error("already exists"));
    await expect(verifyRestrictedEgress(client, "image")).rejects.toThrow("private egress probe");
    expect(getNetwork).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();
  });
});
