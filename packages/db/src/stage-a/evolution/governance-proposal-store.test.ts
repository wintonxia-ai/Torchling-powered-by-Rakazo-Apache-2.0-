import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  governancePlan,
  requireCharterTarget,
  validateMemberTemplate,
} from "./governance-proposal-store.js";
import type { ProposalContext } from "./proposal-store.js";
import { evolutionDigest, proposalTarget, submitEvolution } from "./proposal-store.js";
import type { EvolutionDB } from "./rollout.js";

const s = {
  orgId: "org",
  spaceId: "home",
  botId: "main",
  threadId: "thread",
  userId: "user",
  channel: "native" as const,
};
const team = {
  personal: true,
  admin: false,
  id: "home",
  leader: "main",
  name: "私人空间治理",
  thread: "thread",
  revision: 0,
  member_revision: 0,
  revoked: false,
  home: "home",
};
function context(query: (sql: string, values?: unknown[]) => Promise<unknown>): ProposalContext {
  return { db: { query } as unknown as EvolutionDB, s, team, policies: {} };
}
const create = {
  orgKind: "custom",
  name: "网站设计中心",
  positioning: "负责网站",
  charter: "澄清目标",
  leader: { templateId: "BOT-004" },
  initialMembers: [],
  summary: "建组织",
};
it("uses one home key even for different targets, before charging quota", async () => {
  const id = randomUUID(),
    key = randomUUID();
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("ai_organizations")
      ? [{ id }]
      : sql.includes("idempotency_key")
        ? [
            {
              id,
              kind: "create_ai_org",
              target_ref: "ai_org:new:728b88bf2b67f79e",
              payload_digest: evolutionDigest(create),
            },
          ]
        : [],
  }));
  const ctx = context(query);
  expect(proposalTarget("create_ai_org", create)).toBe("ai_org:new:728b88bf2b67f79e");
  expect(
    await submitEvolution(
      ctx,
      "create_ai_org",
      { ...create, idempotencyKey: key },
      "r",
      "tool",
      "c",
    ),
  ).toMatchObject({ proposalId: id, replayed: true });
  await expect(
    submitEvolution(
      ctx,
      "org_charter",
      { targetOrgId: id, charter: "新", summary: "改", rationale: "依据", idempotencyKey: key },
      "r",
      "tool",
      "c",
    ),
  ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
  expect(query.mock.calls.some(([sql]) => sql.includes("count(*)"))).toBe(false);
});
it("permits a verified default target and rejects absent or cross-team targets", async () => {
  const id = randomUUID();
  const own = { id, is_default: true };
  const ctx = context(async () => ({ rows: [own] }));
  await expect(requireCharterTarget(ctx, id)).resolves.toEqual(own);
  await expect(
    requireCharterTarget(
      context(async () => ({ rows: [] })),
      id,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    requireCharterTarget({ ...ctx, team: { ...team, personal: false } }, id),
  ).rejects.toMatchObject({ status: 403 });
});
it("withholds standards and protects every reserved skill before parsing", async () => {
  const ctx = context(async () => ({ rows: [] }));
  await expect(
    submitEvolution(ctx, "enterprise_standard", {}, "r", "t", "c"),
  ).rejects.toMatchObject({ status: 403, code: "ENTERPRISE_ADMIN_REQUIRED" });
  for (const input of [{ skillId: "platform:gov:fake" }, { sourceKind: "platform_builtin" }])
    await expect(submitEvolution(ctx, "skill", input, "r", "t", "c")).rejects.toMatchObject({
      status: 403,
      code: "PLATFORM_SKILL_READONLY",
    });
});
it("rechecks quota and rejects forbidden or duplicate members and invalid slots", async () => {
  const ctx = context(async () => ({ rows: [{ used: 32 }] }));
  await expect(governancePlan(ctx, "create_ai_org", create)).rejects.toMatchObject({
    code: "SPACE_LIMIT",
  });
  expect(() => validateMemberTemplate({ templateId: "BOT-001" })).toThrow();
  const open = context(async () => ({ rows: [{ used: 31 }] }));
  await expect(
    governancePlan(open, "create_ai_org", { ...create, initialMembers: [create.leader] }),
  ).rejects.toMatchObject({ code: "DUPLICATE_MEMBER" });
  await expect(
    governancePlan(open, "create_ai_org", {
      ...create,
      initialWorkflowBlueprint: {
        name: "流",
        purpose: "目的",
        nodes: [
          {
            nodeId: "a",
            name: "确认",
            duty: "核对",
            entry: "提交",
            handoff: "验收",
            assigneeSlot: 1,
          },
        ],
      },
    }),
  ).rejects.toMatchObject({ code: "INVALID_BLUEPRINT" });
});
