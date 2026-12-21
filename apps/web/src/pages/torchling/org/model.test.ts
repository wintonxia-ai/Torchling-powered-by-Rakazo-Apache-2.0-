import { expect, it } from "vitest";
import {
  aiOrgPaneRows,
  aiOrgTree,
  enterprisePaneRows,
  enterpriseTree,
  findRole,
  paneTitle,
  roleTree,
  transferConfirmWarning,
  transferEffectRows,
} from "./model";
import type { OrgStructure } from "./types";

const structure: OrgStructure = {
  orgId: "org-1",
  orgName: "组织甲",
  nodes: [
    { id: "dept-1", name: "部门甲", kind: "dept", composition: "mixed", parentId: "org-1" },
    { id: "dept-2", name: "部门乙", kind: "dept", composition: "human", parentId: "org-1" },
    { id: "ai-1", name: "AI 组织甲", kind: "ai-org", composition: "ai", parentId: "org-1" },
  ],
  members: [
    { id: "m-1", name: "成员甲", kind: "human", role: "岗位甲", deptId: null },
    { id: "m-2", name: "Bot甲", kind: "bot", role: "岗位乙", main: true, deptId: "dept-1" },
    { id: "m-3", name: "成员乙", kind: "human", role: "", deptId: "dept-1" },
  ],
  aiOrgs: [
    {
      id: "ai-org-1",
      name: "AI 组织甲",
      members: [{ id: "m-4", name: "Bot乙", kind: "bot", role: "岗位丙", deptId: null }],
    },
  ],
  roles: [
    {
      id: "role-1",
      title: "岗位甲",
      duty: "职责甲",
      requirement: "要求甲",
      orgLabel: "组织甲",
      holder: { id: "m-4", name: "Bot乙", kind: "bot", roleLabel: "岗位丙" },
    },
    {
      id: "role-2",
      title: "岗位丁",
      duty: "职责丁",
      requirement: "要求丁",
      orgLabel: "组织甲",
      holder: null,
    },
  ],
};

it("builds the enterprise tree with people and Bots on one tree", () => {
  const rows = enterpriseTree(structure);
  expect(rows.map((r) => r.name)).toEqual([
    "组织甲",
    "部门甲",
    "Bot甲",
    "成员乙",
    "部门乙",
    "成员甲",
  ]);
  expect(rows.find((r) => r.name === "Bot甲")?.kind).toBe("bot");
  expect(rows.find((r) => r.name === "部门甲")?.composition).toBe("mixed");
});

it("nests child departments under their parent and lists their members", () => {
  const nested: OrgStructure = {
    ...structure,
    nodes: [
      ...structure.nodes,
      { id: "dept-3", name: "子部门", kind: "dept", composition: "ai", parentId: "dept-1" },
    ],
    members: [
      ...structure.members,
      { id: "m-5", name: "成员丙", kind: "human", role: "", deptId: "dept-3" },
    ],
  };
  const rows = enterpriseTree(nested);
  const child = rows.find((row) => row.id === "dept-3");
  const parent = rows.find((row) => row.id === "dept-1");
  expect(parent?.depth).toBe(1);
  expect(child?.depth).toBe(2);
  expect(child?.composition).toBe("ai");
  expect(rows.find((row) => row.name === "成员丙")?.depth).toBe(3);
  expect(parent?.hasChildren).toBe(true);
  expect(
    enterprisePaneRows(nested, "dept-1").map((row) =>
      row.type === "dept" ? row.node.id : row.member.id,
    ),
  ).toContain("dept-3");
});

it("lists the selection's own members and child departments in the pane", () => {
  const atRoot = enterprisePaneRows(structure, "org-1");
  expect(atRoot.map((r) => (r.type === "member" ? r.member.name : r.node.name))).toEqual([
    "部门甲",
    "部门乙",
    "成员甲",
  ]);
  const atDept = enterprisePaneRows(structure, "dept-1");
  expect(atDept.map((r) => (r.type === "member" ? r.member.name : r.node.name))).toEqual([
    "Bot甲",
    "成员乙",
  ]);
});

it("shows a single member row when a member is selected", () => {
  const rows = enterprisePaneRows(structure, "m-2");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ type: "member", member: { id: "m-2" } });
});

it("keeps AI orgs and roles on their own trees", () => {
  expect(aiOrgTree(structure).map((r) => r.name)).toEqual(["AI 组织", "AI 组织甲"]);
  expect(roleTree(structure).map((r) => r.name)).toEqual(["AI 岗位", "岗位甲", "岗位丁"]);
  expect(aiOrgPaneRows(structure, "ai-org-1").map((m) => m.name)).toEqual(["Bot乙"]);
  expect(findRole(structure, "role-2")?.holder).toBeNull();
});

it("labels the pane header per selection kind", () => {
  expect(paneTitle(structure, "org-1")).toEqual({ title: "组织甲", kind: "企业组织" });
  expect(paneTitle(structure, "dept-2").kind).toBe("部门（仅同事）");
  expect(paneTitle(structure, "m-1").kind).toBe("同事");
  expect(paneTitle(structure, "role-1").kind).toBe("AI 岗位");
  expect(paneTitle(structure, "ai-orgs")).toEqual({ title: "AI 组织", kind: "列表" });
});

it("lists the owner transfer effects and the confirmation warning", () => {
  const effects = transferEffectRows();
  expect(effects.map((e) => e.key)).toEqual([
    "负责人唯一",
    "旧确认与旧指令",
    "任务历史",
    "前任私人记忆",
    "公共任命",
  ]);
  expect(effects.find((e) => e.key === "旧确认与旧指令")?.state).toBe("失效");
  expect(transferConfirmWarning()).toContain("旧指令不可再作为有效授权");
});

it("counts every descendant once while keeping same-id identities of different kinds", () => {
  const nested: OrgStructure = {
    ...structure,
    nodes: [
      ...structure.nodes,
      ...Array.from({ length: 50 }, (_, i) => ({
        kind: "dept" as const,
        composition: "mixed" as const,
        id: `g${i}`,
        parentId: i ? `g${i - 1}` : "dept-1",
        name: `研发${i}`,
      })),
    ],
    members: (["bot", "human", "bot"] as const).map((kind) => ({
      id: "x",
      name: "同名",
      kind,
      role: "",
      deptId: "g49",
    })),
  };
  for (const key of ["org-1", "dept-1", "g0"]) {
    const result = enterprisePaneRows(nested, key).flatMap((r) =>
      r.type === "member" ? [r.member] : r.members,
    );
    expect(result.map((m) => m.kind)).toEqual(["bot", "human"]);
  }
});

it("keeps placements in both branches and counts each identity once in their parent", () => {
  const nested = {
    ...structure,
    members: ["dept-1", "dept-2"].flatMap((deptId) =>
      (["human", "bot"] as const).map((kind) => ({
        deptId,
        id: "same",
        name: "同名",
        role: "",
        kind,
      })),
    ),
  };
  expect(enterpriseTree(nested).filter((n) => n.id === "same")).toHaveLength(4);
  for (const node of ["org-1", "dept-1", "dept-2"]) {
    const rows = enterprisePaneRows(nested, node).flatMap((r) =>
      r.type === "member" ? [r.member] : r.members,
    );
    expect(rows.map((r) => r.kind).sort()).toEqual(["bot", "human"]);
    if (node !== "org-1") expect(rows.every((r) => r.deptId === node)).toBe(true);
  }
});
