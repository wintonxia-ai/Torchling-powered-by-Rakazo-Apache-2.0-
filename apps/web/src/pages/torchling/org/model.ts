import { t } from "@lingui/core/macro";
import type {
  Composition,
  Id,
  MemberKind,
  OrgMember,
  OrgNode,
  OrgRole,
  OrgStructure,
} from "./types";

export function nodeKindLabel(kind: "root" | "dept" | "ai-org" | "member"): string {
  if (kind === "root") return t`企业组织`;
  if (kind === "ai-org") return t`AI组织`;
  if (kind === "member") return t`成员`;
  return t`部门`;
}

export function compositionLabel(composition: Composition): string {
  return composition === "human" ? t`同事` : composition === "mixed" ? t`混合` : t`AI`;
}

export function compositionDeptLabel(composition: Composition): string {
  return composition === "human"
    ? t`部门（仅同事）`
    : composition === "mixed"
      ? t`混合部门`
      : t`AI组织`;
}

export function memberKindLabel(kind: MemberKind): string {
  return kind === "human" ? t`同事` : t`Bot`;
}

export function holderKindLabel(kind: MemberKind, main: boolean | undefined): string {
  return main && kind === "bot" ? t`主 Bot` : memberKindLabel(kind);
}

export function memberRoleLabel(member: OrgMember): string {
  return member.role.trim() || t`未任命岗位`;
}

/** Enterprise tree: the root, then departments, then each department's members as leaves. */
export type TreeNode = {
  id: Id;
  name: string;
  depth: number;
  kind: "root" | "dept" | "ai-org" | "human" | "bot";
  composition: Composition | null;
  hasChildren: boolean;
  placement?: OrgMember;
};

export function enterpriseTree(structure: OrgStructure): TreeNode[] {
  const rows: TreeNode[] = [
    {
      id: structure.orgId,
      name: structure.orgName,
      depth: 0,
      kind: "root",
      composition: "mixed",
      hasChildren: true,
    },
  ];
  const departments = new Map(
    structure.nodes.filter((n) => n.kind === "dept").map((n) => [n.id, n]),
  );
  const children = new Map<Id, OrgNode[]>(),
    people = new Map<Id, OrgMember[]>();
  function append<T>(map: Map<Id, T[]>, parent: Id | null, item: T) {
    const key = parent && departments.has(parent) ? parent : structure.orgId;
    const group = map.get(key) ?? [];
    group.push(item);
    map.set(key, group);
  }
  for (const node of departments.values()) append(children, node.parentId, node);
  for (const member of structure.members) append(people, member.deptId, member);
  for (const group of children.values()) group.sort((a, b) => a.name.localeCompare(b.name));
  const seen = new Set<string>();
  const stack = [rows[0]!];
  while (stack.length) {
    const node = stack.pop()!;
    const key = JSON.stringify([node.kind, node.id, node.placement?.deptId]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (node.kind !== "root") rows.push(node);
    if (node.kind !== "dept" && node.kind !== "root") continue;
    const depth = node.depth + 1;
    node.hasChildren = people.has(node.id) || children.has(node.id);
    for (const member of (people.get(node.id) ?? []).slice().reverse())
      stack.push(memberLeaf(member, depth));
    for (const dept of (children.get(node.id) ?? []).slice().reverse())
      stack.push({
        id: dept.id,
        kind: "dept",
        depth,
        name: dept.name,
        composition: dept.composition,
        hasChildren: false,
      });
  }
  return rows;
}

export function aiOrgTree(structure: OrgStructure): TreeNode[] {
  const rows: TreeNode[] = [
    {
      id: "ai-orgs",
      name: t`AI 组织`,
      depth: 0,
      kind: "root",
      composition: "ai",
      hasChildren: structure.aiOrgs.length > 0,
    },
  ];
  for (const org of structure.aiOrgs) {
    rows.push({
      id: org.id,
      name: org.name,
      depth: 1,
      kind: "ai-org",
      composition: "ai",
      hasChildren: org.members.length > 0,
    });
  }
  return rows;
}

export function roleTree(structure: OrgStructure): TreeNode[] {
  const rows: TreeNode[] = [
    {
      id: "ai-roles",
      name: t`AI 岗位`,
      depth: 0,
      kind: "root",
      composition: "ai",
      hasChildren: structure.roles.length > 0,
    },
  ];
  for (const role of structure.roles) {
    rows.push({
      id: role.id,
      name: role.title,
      depth: 1,
      kind: "ai-org",
      composition: "ai",
      hasChildren: false,
    });
  }
  return rows;
}

function memberLeaf(member: OrgMember, depth: number): TreeNode {
  return {
    id: member.id,
    placement: member,
    name: member.name,
    depth,
    kind: member.kind,
    composition: null,
    hasChildren: false,
  };
}

/** One row in the right pane: a person, or a department that lists its members. */
export type PaneRow =
  | {
      type: "member";
      member: OrgMember;
      depth: number;
    }
  | {
      type: "dept";
      node: OrgNode;
      depth: number;
      members: readonly OrgMember[];
    };

export function enterprisePaneRows(structure: OrgStructure, selectedId: Id): PaneRow[] {
  const picked = structure.members.find((m) => m.id === selectedId);
  if (picked) return [{ type: "member", member: picked, depth: 0 }];
  const tree = enterpriseTree(structure);
  const start = tree.findIndex((row) => row.id === selectedId);
  const depth = tree[start]?.depth;
  if (depth === undefined) return [];
  const rows: PaneRow[] = [];
  const included = new Set<string>();
  const departments = new Map(structure.nodes.map((n) => [n.id, n]));
  let group: OrgMember[] = [];
  for (const row of tree.slice(start + 1)) {
    if (row.depth <= depth) break;
    if (row.kind === "dept") {
      const node = departments.get(row.id);
      if (node && row.depth === depth + 1) {
        group = [];
        rows.push({ type: "dept", node, depth: 0, members: group });
      }
    } else {
      const member = row.placement;
      const key = JSON.stringify([row.kind, row.id]);
      if (!member || included.has(key)) continue;
      included.add(key);
      if (row.depth === depth + 1) rows.push({ type: "member", member, depth: 0 });
      else group.push(member);
    }
  }
  return rows;
}

export function aiOrgPaneRows(structure: OrgStructure, selectedId: Id): readonly OrgMember[] {
  const org = structure.aiOrgs.find((o) => o.id === selectedId);
  return org ? org.members : [];
}

export function findRole(structure: OrgStructure, selectedId: Id): OrgRole | null {
  return structure.roles.find((r) => r.id === selectedId) ?? null;
}

export function findMember(structure: OrgStructure, memberId: Id): OrgMember | null {
  for (const org of structure.aiOrgs) {
    const found = org.members.find((m) => m.id === memberId);
    if (found) return found;
  }
  return structure.members.find((m) => m.id === memberId) ?? null;
}

/** The pane header label for the selection. */
export function paneTitle(
  structure: OrgStructure,
  selectedId: Id,
): { title: string; kind: string } {
  if (selectedId === structure.orgId) {
    return { title: structure.orgName, kind: nodeKindLabel("root") };
  }
  if (selectedId === "ai-orgs") return { title: t`AI 组织`, kind: t`列表` };
  if (selectedId === "ai-roles") return { title: t`AI 岗位`, kind: t`列表` };
  const node = structure.nodes.find((n) => n.id === selectedId);
  if (node) {
    return {
      title: node.name,
      kind:
        node.kind === "ai-org" ? nodeKindLabel("ai-org") : compositionDeptLabel(node.composition),
    };
  }
  const aiOrg = structure.aiOrgs.find((o) => o.id === selectedId);
  if (aiOrg) return { title: aiOrg.name, kind: nodeKindLabel("ai-org") };
  const role = structure.roles.find((r) => r.id === selectedId);
  if (role) return { title: role.title, kind: t`AI 岗位` };
  const member = findMember(structure, selectedId);
  if (member) {
    return {
      title: member.name,
      kind: member.kind === "human" ? t`同事` : t`Bot`,
    };
  }
  return { title: "", kind: "" };
}

export function transferEffectRows(): { key: string; state: string; tone: "ok" | "danger" }[] {
  return [
    { key: t`负责人唯一`, state: t`是`, tone: "ok" },
    { key: t`旧确认与旧指令`, state: t`失效`, tone: "danger" },
    { key: t`任务历史`, state: t`保留`, tone: "ok" },
    { key: t`前任私人记忆`, state: t`不继承`, tone: "ok" },
    { key: t`公共任命`, state: t`仍待最高管理员批准`, tone: "ok" },
  ];
}

export function transferConfirmWarning(): string {
  return t`确认后旧指令不可再作为有效授权。在途任务历史保留，新指令由新负责人发出。`;
}

export function ownerEntryDeniedCopy(): { title: string; body: string; meta: string } {
  return {
    title: t`无法读取历史消息`,
    body: t`负责人身份已撤权。原入口失效，旧消息对当前访问者不可见。`,
    meta: t`新负责人须使用新入口，不继承本旧链接的可读权。`,
  };
}
