import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { Scope } from "@rakazo/contracts/stage-a";
import {
  officeSkillCatalog,
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
  readableProjection,
} from "@rakazo/db/stage-a";
import { afterEach, expect, it, vi } from "vitest";
import type { Deps } from "../../../../../packages/adapters/src/models/torchling-router/turn-routing.js";
import { readThreadHistory } from "../../../../../packages/adapters/src/runs/assembly/run-assembly-history.js";
import {
  historyReplaysOutsideContent,
  keptToolResult,
  keptTurnTranscript,
} from "../../../../../packages/adapters/src/runs/turn/tool-step-calls.js";
import type { Runtime } from "../../../../../packages/adapters/src/stage-a/composition/tenant.js";
import { evolutionGate } from "../../../../../packages/adapters/src/stage-a/evolution/evolution-tools.js";
import { requestPolicies } from "./registry.js";

afterEach(() => vi.unstubAllEnvs());

const home: Scope = {
  orgId: "acme",
  spaceId: "bbbbbbbb-1111-4111-8111-111111111111",
  userId: "member",
  botId: "main",
  threadId: "thread",
  channel: "native",
};
const plan = {
  org: home.orgId,
  billing: { models: [] },
  configuration: {},
  approvals: [],
  approvers: [],
  fragments: [],
  evolutionRollout: {
    mode: "allowlist",
    orgIds: [home.orgId],
    personalSpaceIds: ["a", "b", home.spaceId, "c", "d"],
    personalAllowedKinds: ["create_ai_org"],
  },
};
const guide = officeSkillCatalog.find((s) => s.skill === "builtin:torchling:guide")!;
const creator = readableProjection(
  { ...home, mainBot: true, spaceKind: "private" },
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS,
).find((s) => s.skill === "platform:gov:org-creator")!;

function result(skill: typeof guide | typeof creator) {
  return JSON.stringify({
    source: "skill",
    trust: "approvedSkill",
    body: skill.body,
    content: skill.body,
    skillId: skill.skill,
    version: skill.version,
    digest: skill.version,
    name: skill.name,
  });
}
async function replay(start: number, stored: string, transcriptResult = stored, note?: string) {
  const run = { ...home, trigger: "user", sourceMessageId: "current" };
  const transcript = JSON.stringify({
    version: 1,
    represents: ["earlier"],
    messages: [
      {
        role: "toolResult",
        toolName: "skill_read",
        toolCallId: "read",
        isError: false,
        content: [{ type: "text", text: transcriptResult }],
      },
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
    ],
  });
  const messages = [
    {
      id: "current",
      seq: start === 55 ? 55 : 53,
      role: "user",
      steeringMessages: [],
      blocks: [{ kind: "text", text: "/torchling-org-creator" }],
    },
    {
      id: "earlier",
      seq: 50,
      role: "bot",
      botId: home.botId,
      steeringMessages: [],
      blocks: [
        { kind: "steps", steps: [{ label: "guide", count: 1 }] },
        { kind: "text", text: "ok" },
      ],
      toolHistory: JSON.stringify({
        steps: [
          {
            tool: "skill_read",
            calls: [
              {
                arguments: note,
                result: keptToolResult(
                  {
                    name: "skill_read",
                    executionId: "read",
                    durationMs: 1,
                    result: { content: [{ type: "text", text: stored }] },
                  },
                  [],
                ),
              },
            ],
          },
        ],
        transcript: keptTurnTranscript(transcript, []),
      }),
    },
  ];
  const args = [
    { run, deps: { prisma: { $queryRaw: async () => [{ start_seq: start }] } } },
    {
      records: {
        bot: { id: home.botId },
        thread: { id: home.threadId, ...run },
        topicThread: true,
        replaysToolHistory: true,
        messages,
      },
    },
  ] as unknown as Parameters<typeof readThreadHistory>;
  return (await readThreadHistory(...args)).compactedHistory.history;
}

async function mount(
  history: AgentRunRequest["history"],
  options: {
    policy?: unknown;
    leader?: string;
    clean?: boolean;
    channel?: Scope["channel"];
    enabled?: boolean;
    live?: boolean;
  } = {},
) {
  const scope = { ...home, channel: options.channel ?? home.channel };
  const query = async (sql: string, args: unknown[]) => {
    if (sql.includes("current_user as role"))
      return { rows: [{ role: "rakazo_app", zone: "UTC" }] };
    if (sql.includes("FROM torchling_governance.personal_workspaces"))
      return {
        rows: [
          {
            id: home.spaceId,
            personal: true,
            leader: options.leader ?? home.botId,
            thread: home.threadId,
            admin: false,
            revoked: false,
          },
        ],
      };
    if (sql.includes("FROM public.runs"))
      return { rows: [], rowCount: options.live === false ? 0 : 1 };
    if (sql.includes("a_governance_rollout"))
      return {
        rows:
          options.enabled === false || args[0] !== home.orgId || args[1] !== home.spaceId
            ? []
            : [{ allowed_kinds: ["create_ai_org"] }],
      };
    return { rows: [] };
  };
  const runtime = {
    pool: { connect: async () => ({ query, release: () => undefined }) },
    signal: new AbortController().signal,
    policies: requestPolicies(home.orgId, options.policy ?? plan),
  } as unknown as Runtime;
  const deps = {
    runtime: { describe: () => ({ id: "pi" }) },
    runLease: { runId: "run", owner: "api", fence: 1 },
  } as unknown as Deps;
  const request = {
    runId: "run",
    threadId: home.threadId,
    botId: home.botId,
    prompt: "/torchling-org-creator",
    history,
    tools: [{ name: "skill_read" }],
    executeTool: async () => JSON.parse(result(creator)),
  } as unknown as AgentRunRequest;
  const gate = evolutionGate(runtime, scope, "run");
  const equipped = await gate.equip(
    deps,
    {
      ...scope,
      trigger: "user",
      messageRef: "current",
      taskId: "task",
      allowHandoff: true,
      cleanOwnerTurn: async () => options.clean !== false && !historyReplaysOutsideContent(history),
    },
    request,
  );
  return { gate, equipped, names: equipped.tools.map((t) => t.name) };
}

it.each([45, 55])(
  "equips the member's own main bot on a billing plan without review rules at topic boundary %i",
  async (start) => {
    vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", home.orgId);
    const history = await replay(start, result(guide));
    const { gate, equipped, names } = await mount(history);
    expect(names).toEqual(["skill_read", "inspect_personal_governance_state", "propose_ai_org"]);
    expect(history.some((m) => m.content === "ok")).toBe(start === 45);
    expect(history.every((m) => !m.segments && !m.transcript)).toBe(true);
    await equipped.executeTool!("skill_read", { skillId: creator.skill }, "read");
    expect(await gate.fresh(equipped.tools[2]!)).toBe(true);
  },
);
it("limits a billing-only plan to personal creation even if additional team kinds are signed", () => {
  const policy = requestPolicies(home.orgId, {
    ...plan,
    evolutionRollout: {
      ...plan.evolutionRollout,
      mode: "org_owned_teams",
      allowedKinds: ["member_bot", "workflow"],
      personalAllowedKinds: ["create_ai_org", "org_charter", "enterprise_standard"],
    },
  });
  expect(policy).toStrictEqual({
    org: home.orgId,
    billing: plan.billing,
    evolutionRollout: plan.evolutionRollout,
  });
});
it("refuses a changed guide, untrusted transcript, secondary bot, stale lease, group and revoked rollout", async () => {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", home.orgId);
  const changed = result(guide).replace("approvedSkill", "outside");
  for (const history of [
    await replay(45, changed),
    await replay(45, result(guide), changed),
    await replay(45, result(guide), result(guide), '{"note":"UntrustedMailRef"}'),
    await replay(45, result(guide).replace(guide.name, "altered")),
  ]) {
    expect(historyReplaysOutsideContent(history)).toBe(true);
    expect((await mount(history)).names).not.toContain("propose_ai_org");
  }
  for (const patch of [
    { clean: false },
    { leader: "other" },
    { live: false },
    { enabled: false },
    { channel: "group" as const },
    { channel: "service" as const },
    { policy: { ...plan, org: "other" } },
    { policy: { ...plan, standards: false } },
    { policy: { ...plan, privateGoal: {} } },
    ...[
      { orgIds: ["other"] },
      { personalSpaceIds: [`prefix:${home.spaceId}`] },
      { personalAllowedKinds: ["org_charter"] },
      { unrecognized: true },
    ].map((delta) => ({
      policy: { ...plan, evolutionRollout: { ...plan.evolutionRollout, ...delta } },
    })),
  ])
    expect((await mount([], patch)).names).toEqual(["skill_read"]);
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "0");
  expect((await mount([])).names).toEqual(["skill_read"]);
});
