import { officeSkillCatalog, officeSkillsFor } from "@rakazo/db/stage-a";
import { expect, it } from "vitest";
import { skillReadTool } from "../intent/skill-read.tool-definition.js";
import { resolveSkill } from "./runtime.js";
import { officeSkillIndex, skillProcedure } from "./skill-version.prompt.js";

const catalog = ["s1", "s2"].map((id) => ({
  name: "同名技能",
  ref: { id, rev: "1", digest: "b".repeat(64) },
}));
it("resolves an exact ID and pinned content version", () => {
  expect(resolveSkill({ skillId: "s2", version: "b".repeat(64) }, catalog)).toEqual(catalog[1]);
});
it.each([
  { skillId: "s3" },
  { name: "同名技能" },
  { skillId: "s1", version: "c".repeat(64) },
  { skillId: "s1", name: "别名" },
  { file: "x" },
  {},
  null,
])("rejects unavailable or ambiguous reads %j", (args) => {
  expect(() => resolveSkill(args, catalog)).toThrow();
});

const shortName = "换版真读校验技能";
const current = {
  name: `[R23-实网复验] ${shortName}`,
  ref: { id: "mounted", rev: "2", digest: "a".repeat(64) },
};
const another = {
  name: "【本地】其他校验技能",
  ref: { id: "second", rev: "1", digest: "b".repeat(64) },
};
const mounted = [current, another];

it("prefers a mounted ID over an identical full name and an exact name over substrings", () => {
  const collision = { ...another, name: current.ref.id };
  expect(resolveSkill({ name: current.ref.id }, [collision, current])).toBe(current);
  const exact = { ...another, name: " 校验技能 " };
  expect(resolveSkill({ name: " 校验技能" }, [current, exact])).toBe(exact);
});
it("accepts the full trimmed title, bracket-free names and unique inner text", () => {
  expect(resolveSkill({ name: ` ${current.name} ` }, mounted)).toBe(current);
  expect(resolveSkill({ name: "其他校验技能" }, mounted)).toBe(another);
  expect(resolveSkill({ name: "真读" }, mounted)).toBe(current);
  expect(() => resolveSkill({ name: "R23-实网复验" }, mounted)).toThrow();
});
const tagged = { ...current, name: `[组别87]【次签87】${shortName}` };
it.each([
  ["[A][B]名", "B"],
  [tagged.name, "组别87"],
  [tagged.name, "次签87"],
  ["[A] 【B】 名", "B"],
  ["【A】 [B] 【C】名", "C"],
  ["[A]【B】", "B"],
])("excludes every leading tag in %s from shorthand lookup of %s", (title, name) => {
  expect(() => resolveSkill({ name, version: "最新" }, [{ ...current, name: title }])).toThrow(
    "技能未挂载",
  );
});
it("resolves the title after all tags and prioritizes the full name and ID over aliases", () => {
  const sameTitle = { ...another, name: `【另组】${shortName}` };
  expect(resolveSkill({ name: shortName, version: "最新" }, [tagged])).toBe(tagged);
  expect(resolveSkill({ name: tagged.name }, [tagged, sameTitle])).toBe(tagged);
  expect(resolveSkill({ name: tagged.ref.id }, [tagged, sameTitle])).toBe(tagged);
  expect(() =>
    resolveSkill({ name: shortName, version: tagged.ref.digest }, [tagged, sameTitle]),
  ).toThrow("有歧义");
});
it.each([
  ["[组别87]技能（终版）", "技能（终版）"],
  ["[A]【B】技能[试用]说明", "[试用]"],
  ["【A】 [B] 技能【终版】", "【终版】"],
])("keeps brackets inside the title of %s searchable as %s", (name, query) => {
  const item = { ...current, name };
  expect(resolveSkill({ name: query }, [item])).toBe(item);
});
it("rejects ambiguous suffixes even with a valid digest and exposes only mounted IDs and titles", () => {
  const candidates = mounted.map(({ name, ref }) => ({ skillId: ref.id, name }));
  const withBodies = mounted.map((item) => ({ ...item, body: "private body" }));
  for (const name of ["校验技能", "不存在"]) {
    expect(() => resolveSkill({ name, version: current.ref.digest }, withBodies)).toThrow(
      new Error(
        `${name === "校验技能" ? "技能名称有歧义" : "技能未挂载或编号与名称不符"}，请使用 skillId 或完整名称。当前已挂载候选 ${JSON.stringify(candidates)}`,
      ),
    );
  }
});
it("never broadens an explicit ID or guesses a missing, blank or non-string name", () => {
  for (const args of [
    { skillId: "mount" },
    { skillId: "second", name: shortName },
    { name: " " },
    { name: null },
    { name: 42 },
  ])
    expect(() => resolveSkill(args, mounted)).toThrow();
  expect(() => resolveSkill({ name: shortName }, [])).toThrow(/候选 \[\]$/);
});
it.each([
  undefined,
  "",
  "  ",
  "最新",
  "最新版",
  "当前",
  "当前版本",
  "latest",
  "  LaTeSt ",
  "CURRENT",
  current.ref.digest,
])("returns the mounted version for a unique abbreviated name with version %j", (version) => {
  const args = version === undefined ? { name: shortName } : { name: shortName, version };
  expect(resolveSkill(args, mounted)).toBe(current);
});
it.each([
  "b".repeat(64),
  "b".repeat(12),
  "a".repeat(12),
  `${"a".repeat(63)}b`,
  "v1",
  "deadbeef",
  "latest-v1",
  null,
  1,
])("rejects stale, incomplete or invalid version %j without falling back", (version) => {
  expect(() => resolveSkill({ name: shortName, version }, mounted)).toThrow(
    "版本已变更，请省略 version 或使用当前已挂载新摘要重读",
  );
});
it("requires a complete mounted SHA-256 even when the version is omitted", () => {
  expect(() =>
    resolveSkill({ name: shortName }, [
      { ...current, ref: { ...current.ref, digest: "deadbeef" } },
    ]),
  ).toThrow();
});
it("offers the same version pinning guidance on the tool and on replacement", () => {
  const prompt = skillProcedure(mounted, new Map([[current.ref.id, "b".repeat(64)]]), [], null);
  expect(prompt).toContain(current.ref.digest);
  for (const text of [prompt, skillReadTool.description]) {
    expect(text).toContain("name 可传已挂载技能的 skillId 或完整名称");
    expect(text).toContain("省略 version");
    expect(text).toContain("完整 64 位 SHA-256");
  }
  expect(prompt).toContain("当用户请求命中已挂载技能的名称或适用场景时，先调用 skill_read");
});

import { combineUsage } from "./billing.js";

const first = { id: "a", tokens: 122, cost: null, placeholder: false };
const second = { id: "b", tokens: 129, cost: 0.000001, placeholder: false };
it("charges both the tool call and the response once", () => {
  expect(combineUsage([first, second], 2, 2)).toMatchObject({ tokens: 251, micros: 245 });
});
it.each([
  { rows: [first] },
  { rows: [first, first] },
  { rows: [first, { ...second, placeholder: true }] },
  { rows: [first, { ...second, tokens: null }] },
])("keeps incomplete or ambiguous charges pending", ({ rows }) => {
  expect(combineUsage(rows, 2, 2)).toBeNull();
});

it("仅为允许读取的原生会话提供紧凑办公索引，保留挂载技能和版本约束", () => {
  for (const channel of ["consult", "supervision", "service"] as const)
    expect(officeSkillsFor(channel, false, [])).toEqual([]);
  expect(officeSkillsFor("native", true, [])).toEqual([]);
  expect(officeSkillIndex([])).toBe("");
  const defaults = officeSkillsFor("native", false, []);
  const skills = defaults.map((s) => ({
    name: s.name,
    ref: { id: s.skill, rev: s.revision, digest: s.version },
  }));
  const index = officeSkillIndex(skills);
  expect(skills).toHaveLength(2);
  expect(index.length).toBeLessThanOrEqual(500);
  expect(index).toContain("skill_read");
  expect(index).not.toMatch(/builtin:|https:|---|[a-f0-9]{64}/);
  for (const entry of officeSkillCatalog.filter((x) => defaults.some((y) => y.skill === x.id))) {
    expect(index).toContain(entry.name);
    expect(index).not.toContain(entry.content);
    expect(resolveSkill({ name: entry.name }, skills).ref.id).toBe(entry.id);
    expect(resolveSkill({ skillId: entry.id }, skills).ref.id).toBe(entry.id);
  }
  const aliases = officeSkillCatalog
    .filter((x) => ["builtin:torchling:guide", "builtin:office:plan-review"].includes(x.id))
    .map((x) => ({
      name: x.name,
      ref: {
        id: x.id.endsWith("guide") ? "builtin:Rakazo" : "builtin:Interrogate",
        rev: x.revision,
        digest: x.version,
      },
    }));
  for (const name of ["Interrogate", "~interrogate"])
    expect(resolveSkill({ name }, aliases).ref.id).toBe("builtin:Interrogate");
  for (const name of ["Torchling", "Rakazo"])
    expect(resolveSkill({ name }, aliases).ref.id).toBe("builtin:Rakazo");
  expect(officeSkillsFor("native", false, [{ name: "炬灵使用指南", skill: "saved" }])).toHaveLength(
    2,
  );
  expect(() => resolveSkill({ name: "Torchling", version: "0".repeat(64) }, aliases)).toThrow(
    "版本已变更",
  );
  expect(() => resolveSkill({ name: "Interrogate", skillId: "builtin:Rakazo" }, skills)).toThrow();
});
