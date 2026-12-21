import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { loadEffectivePositionSix, modelCostBoundary } from "./position-profile.js";
import {
  evolutionDigest,
  lineChanges,
  proposalInputs,
  proposalKey,
  proposalTarget,
  submitEvolution,
} from "./proposal-store.js";
import type { EvolutionDB } from "./rollout.js";
import { evolutionRollout, evolutionTeam } from "./rollout.js";

const s = {
  channel: "native" as const,
  orgId: "o",
  spaceId: "s",
  userId: "u",
  botId: "b",
  threadId: "t",
};
const team = {
  id: "team",
  leader: "b",
  thread: "t",
  name: "组织",
  revoked: false,
  home: null,
  revision: 3,
  member_revision: 4,
};
const policies = {
  evolutionRollout: {
    mode: "allowlist",
    orgIds: ["o"],
    spaceIds: ["s"],
    aiOrgIds: ["team"],
    allowedKinds: ["skill", "position"],
  },
};
const flag = "TORCHLING_AI_ORG_EVOLUTION_PROPOSALS";
const dbOf = (query: unknown) => ({ query }) as EvolutionDB;
describe("signed organization bounds", () => {
  it("intersects the database with signed kinds and the live flag", async () => {
    const query = vi.fn(async () => ({ rows: [{ allowed_kinds: ["workflow", "position"] }] }));
    const db = dbOf(query);
    vi.stubEnv(flag, "0");
    expect(await evolutionRollout(db, s, "team", policies)).toEqual([]);
    vi.stubEnv(flag, "1");
    for (const changed of [{ orgId: "other" }, { spaceId: "other" }])
      expect(await evolutionRollout(db, { ...s, ...changed }, "team", policies)).toEqual([]);
    expect(await evolutionRollout(db, s, "other", policies)).toEqual([]);
    expect(await evolutionRollout(db, s, "team", {})).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect(await evolutionRollout(db, s, "team", policies)).toEqual(["position"]);
  });
  it("closes unsigned, revoked and expired lease contexts", async () => {
    const db = dbOf(async () => ({ rows: [team], rowCount: 0 }));
    await expect(evolutionTeam(db, s, {})).rejects.toMatchObject({ status: 403 });
    const run = { id: "r", owner: "worker", fence: "4", taskId: "task" };
    await expect(evolutionTeam(db, s, { run })).rejects.toMatchObject({ code: "ACCESS_REVOKED" });
    await expect(
      evolutionTeam(
        dbOf(async () => ({ rows: [{ ...team, revoked: true }] })),
        s,
        { run },
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});
it("derives stable UUIDv8 keys and independent new names", () => {
  const ref = proposalTarget("workflow", { name: "  Ａ " });
  expect(ref).toEqual(proposalTarget("workflow", { name: "a" }));
  expect(ref).not.toEqual(proposalTarget("workflow", { name: "b" }));
  const key = proposalKey("r", "tool", ref, evolutionDigest({ a: 1, b: 2 }));
  expect(z.uuid().parse(key)[14]).toBe("8");
  expect(key).toEqual(proposalKey("r", "tool", ref, evolutionDigest({ b: 2, a: 1 })));
});
const input = { targetBotId: "b", changes: { positioning: "项目负责人" }, rationale: "岗位职责" };
it("locks per run before replay and never charges a duplicate", async () => {
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("idempotency_key")
      ? [{ kind: "position", id: "saved", payload_digest: evolutionDigest(input) }]
      : [],
  }));
  const ctx = { db: dbOf(query), team, s, policies };
  await expect(submitEvolution(ctx, "position", input, "run", "post", "id")).resolves.toMatchObject(
    { proposalId: "saved", replayed: true },
  );
  expect(query.mock.calls[0]?.[0]).toContain("pg_advisory_xact_lock");
  expect(query.mock.calls.some(([sql]) => sql.includes("count(*)"))).toBe(false);
  await expect(
    submitEvolution(ctx, "position", { ...input, rationale: "更新" }, "run", "post", "id"),
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
});
it.each([
  [4, 1],
  [2, 2],
])("rejects a full run (%i total, %i same kind)", async (total, same) => {
  const db = dbOf(async (sql: string) => ({
    rows: sql.includes("count(*)") ? [{ total, same }] : [],
  }));
  await expect(
    submitEvolution({ db, s, team, policies }, "position", input, "run", "tool", "id"),
  ).rejects.toMatchObject({ status: 429 });
});
it("permits exactly five authored position fields", () => {
  expect(() =>
    proposalInputs.position.parse({ ...input, changes: { skills: ["grant"] } }),
  ).toThrow();
  expect(() => proposalInputs.position.parse({ ...input, changes: {} })).toThrow();
});
it("pins the membership instance even when both links are revision zero", async () => {
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("membership_instance_id")
      ? [
          {
            membership_instance_id: "second",
            link_revision: 0,
            team: "team",
            name: "成员",
            link_duties: "第二次任职",
            membership_kind: "external_link",
            disabled: true,
            instructions: "私人内容",
          },
        ]
      : [],
  }));
  const p = await loadEffectivePositionSix(dbOf(query), s, { teamId: "team" });
  expect(query.mock.calls[0]?.[0]).toContain(
    "p.membership_instance_id=m.membership_instance_id AND p.link_revision=m.link_revision",
  );
  expect(p.before.six[1]).toEqual(["第二次任职"]);
  expect(p.before.six[5]).toBe("");
  expect(p.revision).toBe(0);
});
it("includes the live digest in the immutable fifth field and rejects duplicate headers and overflow", async () => {
  const db = dbOf(async (sql: string) => ({
    rows: sql.includes("membership_instance_id")
      ? [{ team: "team", name: "成员", sent_revision: 5, sent_digest: "old" }]
      : sql.includes("bot_skill_rows")
        ? [
            {
              name: "核验",
              skill: "id",
              body: "abc",
              version: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            },
          ]
        : [],
  }));
  const p = await loadEffectivePositionSix(db, s, { teamId: "team", changes: input.changes });
  expect(p.sixFieldsDiff[4]).toMatchObject({ readonly: true, changed: false });
  expect(p.before.six[4][0]?.purpose).toContain("ba7816bf");
  for (const changes of [
    { positioning: "【岗位定位】" },
    { boundaries: Array(20).fill("人".repeat(400)), supplement: "人".repeat(500) },
  ])
    await expect(loadEffectivePositionSix(db, s, { changes })).rejects.toMatchObject({
      code: "INVALID_POSITION",
    });
});
it("distinguishes inherited quotas from exact signed caps", () => {
  expect(modelCostBoundary("组", {}).quotaPolicy.mode).toBe("inherited_org_limits");
  expect(
    modelCostBoundary("组", {
      billing: {
        caps: {
          root: { tokens: 99, costMicros: "10", currency: "USD" },
          payerDay: { costMicros: "20" },
          payerMonth: { costMicros: "30" },
        },
      },
    }).quotaPolicy,
  ).toMatchObject({ tokensCap: 99, payerMonthCostMicrosCap: "30", mode: "explicit_caps" });
});
it("retains complete unchanged context around a skill replacement", () => {
  expect(lineChanges("a\nb\nc", "a\nd\nc").map((h) => h.op)).toEqual(["ctx", "del", "add", "ctx"]);
});

describe("effective position with all four live skill sources", () => {
  const lesson = "11111111-1111-4111-8111-111111111111";
  function sample(skill: string, name: string, revision = "1") {
    const body = "正文·" + name + " ☕";
    return {
      skill,
      name,
      body,
      version: createHash("sha256").update(body).digest("hex"),
      revision,
    };
  }
  const taught = sample(lesson, "对话示教"),
    inherited = sample("inherited", "岗位继承"),
    direct = sample("direct", "直挂"),
    shared = sample("shared", "共享");
  const changes = {
    positioning: "负责人",
    responsibilities: ["执行"],
    boundaries: ["只读"],
    acceptanceCriteria: ["核验"],
    supplement: "补充",
  };
  function fixture(without?: string) {
    const rows = [taught, direct, { ...direct, revision: "2" }, inherited].filter(
      (x) => x.skill !== without,
    );
    return dbOf(async (sql: string) => {
      if (sql.includes("membership_instance_id"))
        return {
          rows: [{ team: "team", name: "原职责", membership_instance_id: "m", link_revision: 0 }],
        };
      if (sql.includes("evolution_position_skills"))
        return {
          rows: rows.map(({ skill, name, revision, version }) => ({
            skill,
            name,
            revision,
            version,
          })),
        };
      if (sql.includes("bot_skill_rows")) return { rows };
      if (sql.includes("WITH latest AS"))
        return {
          rows: [
            shared,
            { ...shared, skill: "changed", body: "漂移" },
            { ...shared, skill: "empty", body: "  " },
          ],
        };
      if (sql.includes("object_ref"))
        return { rows: [{ ...shared, detail: '{"state":"enabled"}' }] };
      if (sql.includes("agent_skill_spaces")) return { rows: [shared] };
      throw Error("unexpected position query");
    });
  }
  it("matches app order and last valid row semantics, keeps real references and counts the live fifth field", async () => {
    const db = fixture();
    const first = await loadEffectivePositionSix(db, s, { changes });
    const next = await loadEffectivePositionSix(db, s, { changes, confirmation: true });
    expect(next.skills.map((x) => [x.skill, x.revision])).toEqual([
      [lesson, "1"],
      ["direct", "2"],
      ["inherited", "1"],
      ["shared", "1"],
    ]);
    expect(next.before).toEqual(first.before);
    expect(next.after).toEqual(first.after);
    expect(next.after.six[4]).toHaveLength(4);
    expect(next.after.text).not.toContain(lesson);
    for (const obj of [direct, shared, taught, inherited])
      expect(next.after.text).toContain(obj.version);
    expect(next.sixFieldsDiff.map((f) => f.changed)).toEqual([true, true, true, true, false, true]);
    expect(next.after.length).toBeLessThanOrEqual(8192);
    for (const confirmation of [false, true]) {
      const edge = {
        ...changes,
        responsibilities: Array(19).fill("责".repeat(400)),
        supplement: "",
      };
      const base = await loadEffectivePositionSix(db, s, { changes: edge, confirmation });
      edge.supplement = "补".repeat(8192 - base.after.length);
      expect(
        (await loadEffectivePositionSix(db, s, { changes: edge, confirmation })).after.length,
      ).toBe(8192);
      edge.supplement += "补";
      await expect(
        loadEffectivePositionSix(db, s, { changes: edge, confirmation }),
      ).rejects.toMatchObject({ code: "INVALID_POSITION" });
    }
  });
  it.each([lesson, "inherited"])("detects a missing live %s binding", async (removed) => {
    const first = await loadEffectivePositionSix(fixture(), s, { changes });
    const next = await loadEffectivePositionSix(fixture(removed), s, {
      changes,
      confirmation: true,
    });
    expect(next.after.contentDigest).not.toBe(first.after.contentDigest);
    expect(next.before.contentDigest).not.toBe(first.before.contentDigest);
  });
});
