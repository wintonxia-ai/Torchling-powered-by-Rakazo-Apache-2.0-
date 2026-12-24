import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope as BoundScope } from "@rakazo/contracts/stage-a";
import { EvolutionError, evolutionKinds, proposalInputs } from "@rakazo/db/stage-a";
import { expect, it, vi } from "vitest";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import type { Runtime } from "../composition/tenant.js";
import { directEvolution, evolutionGate } from "./evolution-tools.js";
import {
  evolutionDefinition,
  evolutionFailure,
  inspectName,
  proposalNames,
} from "./tool-definitions.js";

const scope = {
  trigger: "user",
  allowHandoff: true,
  cleanOwnerTurn: async () => true,
  botId: "b",
  spaceId: "s",
  userId: "u",
  messageRef: "msg",
  taskId: "task",
};
it.each(["supervision", "service", "consult", "workflow", "group", "external"])(
  "strips tools on %s",
  (channel) => {
    expect(directEvolution(scope, channel)).toBe(false);
  },
);
it.each([
  { trigger: "follow_up" },
  { allowHandoff: false },
  { order: {} },
  { publicConversation: true },
  { peerMessage: {} },
  { supervision: true },
  { skillCase: {} },
])("denies non-direct authority %j", (patch) => {
  expect(directEvolution({ ...scope, ...patch } as Scope, "native")).toBe(false);
});
it("offers exactly five definitions with valid minimal examples", () => {
  expect(new Set([inspectName, ...Object.values(proposalNames)]).size).toBe(5);
  expect(evolutionDefinition().readOnly).toBe(true);
  for (const k of evolutionKinds) {
    const tool = evolutionDefinition(k);
    expect(tool.readOnly).toBe(false);
    expect(tool.inputSchema).toMatchObject({ type: "object" });
    expect(
      proposalInputs[k].safeParse(JSON.parse(tool.description.split("示例 ")[1]!)).success,
    ).toBe(true);
  }
});
it("distinguishes new work orders and ordinary tasks in workflow guidance", () => {
  const { description } = evolutionDefinition("workflow");
  expect(description).toContain("工作单用 order");
  expect(description).toContain("普通任务用 task");
});

it("does not accept a default route or feedback for a new workflow", () => {
  const p = JSON.parse(evolutionDefinition("workflow").description.split("示例 ")[1]!);
  expect(proposalInputs.workflow.safeParse({ ...p, routeSource: "default" }).success).toBe(false);
  expect(proposalInputs.workflow.safeParse({ ...p, feedbackId: "secret" }).success).toBe(false);
});
it("reports schema fields without returning private text or query details", () => {
  const error = proposalInputs.skill.safeParse({ mode: "create", body: "private text" });
  const response = evolutionFailure(error.error);
  expect(response).toMatchObject({ ok: false, status: 400, field: "name", retryable: true });
  expect(JSON.stringify(response)).not.toContain("private text");
  expect(JSON.stringify(evolutionFailure(Error("private SQL")))).not.toContain("SQL");
  expect(
    evolutionFailure(new EvolutionError(429, "PROPOSAL_RATE_LIMIT", "本轮已满")),
  ).toMatchObject({ status: 429, retryable: false });
});
function fixture() {
  const bound: BoundScope = {
    orgId: "o",
    userId: "u",
    spaceId: "s",
    botId: "b",
    channel: "native",
    threadId: "thread",
  };
  const request = {
    botId: "b",
    runId: "run",
    threadId: "thread",
    tools: [],
  } as unknown as AgentRunRequest;
  const team = { id: "team", leader: "b", thread: "thread", revoked: false };
  const policy = {
    mode: "allowlist",
    orgIds: ["o"],
    spaceIds: ["s"],
    aiOrgIds: ["team"],
    allowedKinds: ["workflow", "skill"],
  };
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("current_user as role"))
      return { rows: [{ role: "rakazo_app", zone: "UTC" }] };
    if (sql.includes("FROM torchling_governance.ai_organizations a")) return { rows: [team] };
    if (sql.includes("allowed_kinds FROM"))
      return { rows: [{ allowed_kinds: ["skill", "position"] }] };
    return { rows: [], rowCount: 1 };
  });
  const runtime = {
    pool: { connect: async () => ({ query, release: () => undefined }) },
    signal: new AbortController().signal,
    policies: { evolutionRollout: policy },
  } as unknown as Runtime;
  const deps = {
    runLease: { runId: "run", owner: "owner", fence: 1 },
    runtime: { describe: () => ({ id: "pi" }) },
  } as unknown as Deps;
  return { gate: evolutionGate(runtime, bound, "run"), team, policy, deps, request, query };
}
it("keeps workflow and member proposals on the authorized organization leader only", async () => {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  const { gate, deps, request, policy, query } = fixture();
  policy.allowedKinds = ["workflow", "member_bot", "create_ai_org"];
  const original = query.getMockImplementation()!;
  query.mockImplementation(async (sql) =>
    sql.includes("allowed_kinds FROM")
      ? { rows: [{ allowed_kinds: policy.allowedKinds }] }
      : original(sql),
  );
  const result = await gate.equip(deps, scope, request);
  expect(result.tools.map((t) => t.name)).toEqual([
    inspectName,
    "propose_org_workflow",
    "propose_org_member_assign",
  ]);
});
it("rejects a member Bot, another organization and an expired Pi lease", async () => {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  const { gate, team, deps, request, policy } = fixture();
  team.leader = "other";
  expect(await gate.equip(deps, scope, request)).toBe(request);
  team.leader = "b";
  policy.orgIds = [];
  expect(await gate.equip(deps, scope, request)).toBe(request);
  expect(await gate.equip({ ...deps, runLease: undefined }, scope, request)).toBe(request);
});
it("verifies identity and rollout again at execution and refuses injected definitions", async () => {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  const { gate, team, deps, request } = fixture();
  const equipped = await gate.equip(deps, scope, request);
  expect(equipped.tools.map((t) => t.name)).toEqual([inspectName, proposalNames.skill]);
  expect(await gate.fresh({ ...equipped.tools[0]! })).toBe(false);
  expect(await gate.fresh(equipped.tools[0]!)).toBe(true);
  team.revoked = true;
  expect(await equipped.executeTool!(proposalNames.skill, {}, "call")).toMatchObject({
    ok: false,
    status: 403,
  });
  team.revoked = false;
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "0");
  expect(gate.permitted(equipped.tools[0]!)).toBe(false);
  expect(await equipped.executeTool!(inspectName, {}, "call")).toMatchObject({
    code: "FEATURE_DISABLED",
  });
});
