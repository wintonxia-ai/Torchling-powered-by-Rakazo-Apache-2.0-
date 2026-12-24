import { createHash } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { loadEffectivePositionSix } from "../evolution/position-profile.js";
import type { EvolutionDB } from "../evolution/rollout.js";
import {
  PLATFORM_DEFAULT_GOVERNANCE_SKILLS as builtin,
  governanceSkill,
  isGovernancePrimaryBot,
} from "./platform-default-skills.js";
import { projectSkills, skillIndex } from "./skill-projection.js";
import { readStatuses, recordSkillReadRequired, threadReadStatuses } from "./skill-receipts.js";

const s: Scope = {
  channel: "native",
  orgId: "o",
  spaceId: "h",
  userId: "u",
  threadId: "t",
  botId: "b",
};
const first = builtin[0]!;
it("locks seven UTF-8 documents and rejects empty guides", () => {
  expect(Object.isFrozen(builtin) && builtin.every((x) => Object.isFrozen(x))).toBe(true);
  expect(builtin.map((x) => x.version)).toEqual([
    "3a37b239f2a8251df4c83539325d2749a624166fc047b6217fab3b41505f2a32",
    "eac4cd8e24cdf67cded8233948a3d25657425bd1e96dab48b8bc0737c470301b",
    "44ca1ece768f5e1b7804d34704bea364f9a3d4a0369d9546628f3857d08b7291",
    "1354f3826eb30e6f82f157d5816012c471af49550871b465d5b2fe1d451c12c2",
    "6d803625f2e4a9af3dd75ade8805fd137ffce9e76e40c4bac30fa4cd029d2ad1",
    "825fb0e65e3a6a8560aa03c12742b5eca4e112cd9864e9abf1cda713b9d9f281",
    "cc871605e41069065b64b38165e15c5c9421d02ea235d188e1ac10ee8acd0815",
  ]);
  for (const x of builtin)
    expect(x.version).toBe(createHash("sha256").update(x.body).digest("hex"));
  expect(() => governanceSkill(first.skill, first.name, first.shortPurpose, " ")).toThrow();
  expect(governanceSkill(first.skill, first.name, first.shortPurpose, "改").version).not.toBe(
    first.version,
  );
  expect(builtin[6]?.skill).toBe("platform:gov:structured-decision");
  expect(builtin[6]?.body).toContain("前 6 项治理技能与对应确认卡");
  expect(builtin[6]?.body).toContain(
    "work_request_decision 仅用于业务执行分歧、风险取舍与人工拍板节点，二者不可混用",
  );
  expect(builtin[3]?.body).not.toContain("propose_enterprise_standard_update");
});
const query = async (sql: string) => ({
  rows: sql.includes(" AS eligible") ? [{ eligible: true }] : [],
});
const db = { query } as unknown as EvolutionDB;
it("denies service, consultation, supervision and stale identities", async () => {
  for (const channel of ["consult", "service", "supervision"] as const)
    expect(await isGovernancePrimaryBot(db, { ...s, channel })).toBe(false);
  expect(
    await isGovernancePrimaryBot(
      { query: async () => ({ rows: [{ eligible: false }] }) } as unknown as EvolutionDB,
      s,
    ),
  ).toBe(false);
});
it("preserves seven immutable sources but renders only the authorized router", () => {
  const primary = projectSkills({ ...s, mainBot: true }, builtin);
  const index = skillIndex(primary.governance);
  expect(index).toContain("platform:gov:router");
  expect(index.length).toBeLessThanOrEqual(110);
  expect(index).not.toMatch(/[a-f0-9]{64}|structured-decision/);
  for (const x of builtin) expect(index).not.toContain(x.body);
});
it.each([false, true])(
  "counts Unicode scalars at both edges without dropping boundaries, confirmation %s",
  async (confirmation) => {
    const run = (instructions: string) =>
      loadEffectivePositionSix(db, s, { fallback: { name: "负责人", instructions }, confirmation });
    const n = (await run("")).before.length;
    for (const size of [8191, 8192]) {
      const { before } = await run("🌐".repeat(size - n));
      expect(before.length).toBe(size);
      expect(before.text).toContain("仅在获准的数据范围内工作");
      expect(before.text).toContain("区分已核实信息和未决事项");
    }
    await expect(run("🌐".repeat(8193 - n))).rejects.toMatchObject({
      status: 400,
      code: "INVALID_POSITION",
      message: expect.stringContaining("平台内置索引"),
    });
  },
);
const read = {
  runId: "run",
  callId: JSON.stringify(["run", "call"]),
  skillId: first.skill,
  digest: first.version,
  revision: "1",
  kind: "skill-read-succeeded",
};
it("keeps unrelated failures while clearing only a later matching successful read", () => {
  const required = {
    ...read,
    kind: "skill-read-required",
    callId: JSON.stringify(["run", "required", first.skill, first.version]),
  };
  const failed = {
    ...read,
    kind: "skill-read-failed",
    callId: JSON.stringify(["run", "failure", "failed", first.skill, "READ_FAILED"]),
  };
  const other = { ...required, skillId: "b" };
  const result = readStatuses(["run", "daily"], [required, failed, other, read], builtin);
  expect(result.statuses).toMatchObject([
    { state: "partial", verifiedCount: 1, issues: [{ kind: "required_unmet", skillId: "b" }] },
    { state: "none", verifiedCount: 0, issues: [] },
  ]);
  expect(readStatuses(["run"], [read, failed], builtin).statuses[0]?.state).toBe("partial");
  expect(
    readStatuses(["run"], [read], [{ ...first, revision: "2" }]).statuses[0]?.issues[0]?.kind,
  ).toBe("invalidated");
});
it("still looks up invalidated reads after skill_read is disabled", async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ enabled: false }] })
    .mockResolvedValueOnce({ rows: [read] });
  expect(await threadReadStatuses({ query } as EvolutionDB, s, "session", ["run"])).toMatchObject({
    reads: [],
    statuses: [
      { state: "unverified", issues: [{ kind: "invalidated", expectedDigest: first.version }] },
    ],
  });
  expect(query).toHaveBeenCalledTimes(2);
});
it("records a repeated explicit requirement once", async () => {
  let inserted = 0;
  const query = async (sql: string) => {
    if (sql.startsWith("INSERT")) inserted++;
    return { rowCount: inserted, rows: [{ event_id: "id" }] };
  };
  const ref = { id: first.skill, digest: first.version, rev: "1" };
  for (let i = 0; i < 2; i++)
    await recordSkillReadRequired({ query } as unknown as EvolutionDB, s, "r", [ref]);
  expect(inserted).toBe(1);
});

it("clears both version issues only after a valid same-turn reread", () => {
  const required = {
    ...read,
    kind: "skill-read-required",
    callId: JSON.stringify(["run", "required", first.skill, first.version]),
  };
  const failed = {
    ...read,
    kind: "skill-read-failed",
    callId: JSON.stringify(["run", "failure", "old", first.skill, "VERSION_CHANGED"]),
  };
  const events = [required, failed];
  expect(
    readStatuses(["run"], events, builtin).statuses[0]?.issues.map((i) => [
      i.kind,
      i.expectedDigest,
    ]),
  ).toEqual([
    ["required_unmet", first.version],
    ["failed", first.version],
  ]);
  expect(readStatuses(["run"], [...events, read], builtin).statuses[0]).toMatchObject({
    state: "verified",
    issues: [],
  });
});

it.each([
  ["ROLE-001", 4, 1],
  ["ROLE-011", 2, 2],
  ["ROLE-012", 3, 0],
  ["ROLE-015", 3, 0],
] as const)(
  "uses the same authorized %s role at management and fresh read time",
  async (role, count, governance) => {
    const { liveSkillProjection, botSkillCommand } = await import("./bot-skills.js");
    const query = async (sql: string) => {
      if (sql.includes(" AS value"))
        return { rows: [{ value: { revision: 1, items: [], catalog: [] } }] };
      if (sql.includes(" AS ready")) return { rows: [{ ready: true }] };
      if (sql.includes("membership_kind") && role !== "ROLE-001")
        return { rows: [{ team: "team", name: "助手", disabled: false }] };
      if (sql.includes(" AS eligible"))
        return { rows: [{ eligible: role === "ROLE-001" || role === "ROLE-011" }] };
      if (sql.includes("position_revision"))
        return { rows: [{ bot: s.botId, roles: [role], disabledBuiltinTools: [] }] };
      return { rows: [] };
    };
    const db = { query } as unknown as EvolutionDB;
    const result = await liveSkillProjection(db, s);
    expect(result.projection.active).toHaveLength(count);
    expect(result.projection.governance).toHaveLength(governance);
    const listing = await botSkillCommand(db, s, "session", null);
    expect(listing).toMatchObject({
      projection: {
        active: result.projection.active.map((x) => ({ skill: x.skill })),
        limit: role === "ROLE-011" ? 4 : role === "ROLE-012" ? 3 : 5,
      },
    });
    expect(JSON.stringify(listing)).not.toMatch(/"body"|"content"/);
    if (role === "ROLE-012")
      expect(result.readable.some((x) => x.skill.startsWith("platform:gov:"))).toBe(false);
  },
);
it("rejects forged mutations of all seven originals, the router and virtual default aliases", async () => {
  const { botSkillCommand } = await import("./bot-skills.js");
  const db = {
    query: async () => ({ rows: [{ value: { revision: 0, items: [], catalog: [] } }] }),
  } as unknown as EvolutionDB;
  for (const skill of [
    ...builtin.map((x) => x.skill),
    "platform:gov:router",
    "builtin:Rakazo",
    "builtin:Interrogate",
  ]) {
    for (const action of ["mount", "pause", "resume", "update_params", "unbind"])
      expect(
        await botSkillCommand(db, s, "session", {
          action,
          skill,
          sourceKind: "custom",
          version: "1",
          expectedRevision: 0,
        }),
      ).toMatchObject({
        code: skill.startsWith("builtin:") ? "SKILL_UNAVAILABLE" : "PLATFORM_SKILL_READONLY",
      });
  }
});
