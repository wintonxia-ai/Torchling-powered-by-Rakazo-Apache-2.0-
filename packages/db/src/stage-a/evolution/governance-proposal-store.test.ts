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

it("accepts slug/underscore/unicode/uppercase-UUID idempotencyKey with deterministic UUID normalization and rejects overlong or control chars", async () => {
  const id = randomUUID();
  const seenKeys = new Map<
    string,
    { id: string; kind: string; target_ref: string; payload_digest: string }
  >();
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    if (
      sql.includes("FROM torchling_governance.a_evolution_proposals") &&
      sql.includes("idempotency_key")
    ) {
      const found = seenKeys.get(String(values[4]));
      return {
        rows: found ? [{ ...found, state: "pending", expires_at: "2031-01-01T00:00:00.000Z" }] : [],
      };
    }
    if (sql.includes("FROM torchling_governance.a_evolution_proposals") && sql.includes("count(*)"))
      return { rows: [{ total: 0, same: 0 }] };
    if (sql.includes("FROM public.space_members")) return { rows: [{ used: 4, deleting: false }] };
    if (sql.includes("INSERT INTO torchling_governance.a_evolution_proposals")) {
      const key = String(values[17]);
      seenKeys.set(key, {
        id: String(values[4]),
        kind: String(values[5]),
        target_ref: String(values[10]),
        payload_digest: String(values[12]),
      });
      return { rows: [{ expires_at: "2031-01-01T00:00:00.000Z" }] };
    }
    if (sql.includes("INSERT INTO torchling_governance.a_event"))
      return { rows: [{ event_id: "ev-1" }] };
    if (sql.includes("ai_organizations")) return { rows: [{ id }] };
    return { rows: [] };
  });
  const ctx = context(query);

  // 非 UUID 合理字符串（含下划线、连字符、中文）应可通过并映射为合法 UUID 写入，同键重放命中 replayed，异载重用报 409
  const first = await submitEvolution(
    ctx,
    "create_ai_org",
    { ...create, idempotencyKey: "org_网站设计-01" },
    "run-1",
    "propose_ai_org",
    "call-1",
  );
  expect(first).toMatchObject({ state: "pending", replayed: false });
  const storedKey = [...seenKeys.keys()][0]!;
  expect(storedKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

  const replayed = await submitEvolution(
    ctx,
    "create_ai_org",
    { ...create, idempotencyKey: "org_网站设计-01" },
    "run-1",
    "propose_ai_org",
    "call-2",
  );
  expect(replayed).toMatchObject({ proposalId: first.proposalId, replayed: true });

  await expect(
    submitEvolution(
      ctx,
      "create_ai_org",
      { ...create, summary: "改动后的摘要", idempotencyKey: "org_网站设计-01" },
      "run-1",
      "propose_ai_org",
      "call-3",
    ),
  ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });

  // 大写 UUID 应规范化为小写 UUID 保持幂等
  const upperUuid = randomUUID().toUpperCase();
  const u1 = await submitEvolution(
    ctx,
    "create_ai_org",
    { ...create, idempotencyKey: upperUuid },
    "run-2",
    "propose_ai_org",
    "call-4",
  );
  const u2 = await submitEvolution(
    ctx,
    "create_ai_org",
    { ...create, idempotencyKey: upperUuid.toLowerCase() },
    "run-2",
    "propose_ai_org",
    "call-5",
  );
  expect(u2).toMatchObject({ proposalId: u1.proposalId, replayed: true });
  expect(seenKeys.has(upperUuid.toLowerCase())).toBe(true);

  // 恶意超长、空串与控制字符必须被拒绝
  for (const bad of ["", "   ", "x".repeat(129), "a\nb", "a\0b", "a\rb", "a\x1bb"]) {
    await expect(
      submitEvolution(
        ctx,
        "create_ai_org",
        { ...create, idempotencyKey: bad },
        "run-3",
        "propose_ai_org",
        "call-bad",
      ),
    ).rejects.toThrow();
  }
});
