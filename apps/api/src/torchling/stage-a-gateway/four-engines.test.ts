import type { AgentProbe, RuntimeFacts } from "@rakazo/contracts/stage-a";
import { runtimePolicy } from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import { agentView } from "./catalog.js";
import { executionConfig, ReadonlyOperations } from "./operations.js";

const deviceId = "device",
  version = "3.0.2";
const admission = {
  binaryDigest: "a".repeat(64),
  hostDigest: "b".repeat(64),
  rootRef: "c".repeat(64),
};
const pins = [
  ["codex", "app-server/stdio"],
  ["xiaomi", "acp-v1"],
  ["cursor", "acp-v2"],
  ["dsh", "dsh-headless-jsonl/v1"],
] as const;
const facts: RuntimeFacts = {
  os: { arch: "x64", platform: "win32", release: "10" },
  runtimeVersion: version,
  isolationVerified: true,
  agents: pins.map(
    ([agentId, protocolVersion]): AgentProbe => ({
      agentId,
      protocolVersion,
      admission,
      status: "available",
      binaryVersion: "1.2.3",
      reason: null,
      supportedPermissionModes: ["read_only"],
      models: [
        {
          modelId: "m",
          label: "Model",
          supportedReasoningEfforts: ["default"],
          defaultReasoningEffort: "default",
        },
      ],
    }),
  ),
};
function operations(fields: object) {
  const config = executionConfig({
    STAGE_A_READONLY_DISPATCH: "1",
    STAGE_A_READONLY_HOSTS: JSON.stringify([{ deviceId, version, ...admission, ...fields }]),
  });
  if (!config) throw Error("invalid fixture");
  return new ReadonlyOperations(
    {} as never,
    {} as never,
    config.hosts,
    () =>
      ({
        peer: { policy: runtimePolicy(), clientVersion: version },
        gateway: { online: () => true, facts: () => facts },
      }) as never,
    {} as never,
  );
}
it.each(pins)("isolates %s pins even with identical digests", (agentId, protocolVersion) => {
  const op = operations({ agentId, protocolVersion });
  for (const [id] of pins) {
    expect(op.admitted(deviceId, facts, admission.rootRef, id)).toBe(agentId === id);
    expect(op.chatRoute(deviceId, "bot", id)?.agent.agentId).toBe(id === agentId ? id : undefined);
  }
  for (const field of [
    "deviceId",
    "version",
    "binaryDigest",
    "hostDigest",
    "rootRef",
    "bundleDigest",
  ]) {
    expect(
      operations({
        agentId,
        protocolVersion,
        [field]: field === "version" ? "3.0.3" : "d".repeat(64),
      }).admitted(deviceId),
    ).toBe(false);
  }
});
it("defaults legacy hosts only to Codex and rejects off-protocol profiles", () => {
  const op = operations({});
  expect(op.chatRoute(deviceId, "bot", "codex")).toBeDefined();
  expect(op.chatRoute(deviceId, "bot", "xiaomi")).toBeUndefined();
  expect(() => operations({ agentId: "dsh", protocolVersion: "app-server/stdio" })).toThrow();
  expect(() =>
    operations({ agentId: "cursor", protocolVersion: "acp-v1", binary: "remote.exe" }),
  ).toThrow();
});
it("preserves discovery reasons and omits all installation hashes", () => {
  for (const agent of facts.agents) {
    const view = agentView(
      { ...agent, admission: undefined, status: "not_logged_in", reason: "请先登录" },
      {
        isolationVerified: true,
        platform: "win32",
        online: true,
        enabled: true,
        capabilitiesFresh: true,
      },
    );
    expect(view).toMatchObject({
      status: "not_logged_in",
      reason: "请先登录",
      dispatchable: false,
    });
    expect(view).not.toHaveProperty("admission");
  }
});
