import { useLingui } from "@lingui/react/macro";
import { Button, FieldError, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { addNode, adjustNode, deleteNode } from "./api";
import { memberKindLabel } from "./model";
import type { Composition, MemberKind, NodeChange, OrgStructure } from "./types";

export type NodeActionMode = "add-bot" | "add-member" | "add-dept" | "adjust" | "delete";

const COMPOSITIONS: { value: Composition; label: string }[] = [
  { value: "human", label: "部门（仅同事）" },
  { value: "mixed", label: "混合部门" },
  { value: "ai", label: "AI 组织" },
];

function rawMemberId(member: { id: string; kind: MemberKind }): string {
  const prefix = `${member.kind}/`;
  return member.id.startsWith(prefix) ? member.id.slice(prefix.length) : member.id;
}

function descendantIds(structure: OrgStructure, id: string): Set<string> {
  const found = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of structure.nodes) {
      if (node.kind !== "dept" || !node.parentId || found.has(node.id)) continue;
      if (found.has(node.parentId)) {
        found.add(node.id);
        grew = true;
      }
    }
  }
  return found;
}

/** Structural design actions of the admin page: add, adjust, remove. */
export function NodeActionDialog({
  mode,
  structure,
  selection,
  onClose,
  onSaved,
}: {
  mode: NodeActionMode;
  structure: OrgStructure & { revision?: number };
  selection: { id: string; title: string };
  onClose: () => void;
  onSaved: (change: NodeChange) => void;
}) {
  const { t } = useLingui();
  const placing = mode === "add-member" || mode === "add-bot";
  const choices = Array.from(
    new Map(
      structure.members
        .filter((m) => m.kind === (mode === "add-bot" ? "bot" : "human"))
        .map((m) => [m.id, m]),
    ).values(),
  );
  const departments = useMemo(
    () =>
      structure.nodes
        .filter((node) => node.kind === "dept")
        .map((node) => ({ value: node.id, label: node.name })),
    [structure.nodes],
  );
  const selectedDept = structure.nodes.find(
    (node) => node.kind === "dept" && node.id === selection.id,
  );
  const selectedMember = structure.members.find((member) => member.id === selection.id);
  const initialParent =
    mode === "adjust" && selectedDept
      ? (selectedDept.parentId ?? structure.orgId)
      : selectedDept && !(mode === "add-bot" && selectedDept.composition === "human")
        ? selectedDept.id
        : structure.orgId;
  const [name, setName] = useState(mode === "adjust" ? selection.title : "");
  const [memberNodeId, setMemberNodeId] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [composition, setComposition] = useState<Composition>(
    mode === "adjust" ? (selectedDept?.composition ?? "mixed") : "mixed",
  );
  const [parentId, setParentId] = useState(initialParent);
  const revision = structure.revision ?? 1;
  const blockedParents =
    mode === "adjust" ? descendantIds(structure, selection.id) : new Set<string>();
  const parentOptions = useMemo(
    () => [
      { value: structure.orgId, label: structure.orgName },
      ...departments.filter((option) => !blockedParents.has(option.value)),
    ],
    [blockedParents, departments, structure.orgId, structure.orgName],
  );
  const targetOptions = useMemo(
    () => [
      ...departments.filter(
        (d) =>
          mode !== "add-bot" ||
          structure.nodes.find((n) => n.id === d.value)?.composition !== "human",
      ),
      { value: structure.orgId, label: t`不归属部门（企业根）` },
    ],
    [departments, structure.orgId, structure.nodes, mode, t],
  );

  const save = useSave<void, NodeChange>({
    save: () => {
      const requestId = crypto.randomUUID();
      if (placing) {
        const member = choices.find((item) => item.id === memberNodeId);
        if (!member) throw new Error(t`请选择本组织的在职成员或 Bot。`);
        return addNode({
          parentId,
          name: undefined,
          composition: undefined,
          memberKind: member.kind,
          memberId: rawMemberId(member),
          role: role.trim() || undefined,
          requestId,
        });
      }
      if (mode === "add-dept") {
        return addNode({
          parentId,
          name: name.trim(),
          composition,
          requestId,
        });
      }
      if (mode === "adjust") {
        return adjustNode({
          nodeId: selection.id,
          name: name.trim(),
          parentId,
          composition,
          expectedRevision: revision,
          requestId,
        });
      }
      return deleteNode({
        nodeId: selection.id,
        expectedRevision: revision,
        requestId,
      });
    },
    stale: [],
    failed: t`操作未完成，请重试。`,
    onSaved: (change) => {
      onSaved(change);
      onClose();
    },
  });
  const label = placing
    ? mode === "add-bot"
      ? t`添加 Bot`
      : t`调配成员`
    : mode === "add-dept"
      ? t`添加部门`
      : mode === "adjust"
        ? t`调整部门`
        : t`删除部门`;
  const nameReady =
    mode === "delete" ? true : placing ? Boolean(memberNodeId) : name.trim().length > 0;
  if (mode === "delete") {
    const childCount = structure.nodes.filter(
      (node) => node.kind === "dept" && node.parentId === selection.id,
    ).length;
    const memberCount = structure.members.filter((member) => member.deptId === selection.id).length;
    return (
      <ConfirmDialog
        title={t`删除「${selection.title}」`}
        description={
          selectedDept
            ? childCount > 0 || memberCount > 0
              ? t`该部门下仍有 ${childCount} 个子部门、${memberCount} 名成员。请先迁移子部门和成员后再删除；非空部门将被拒绝。任务历史保留。`
              : t`删除后该部门从组织结构移除。任务历史保留。`
            : t`企业根节点不可删除。`
        }
        confirmLabel={label}
        busy={save.pending}
        confirmDisabled={!nameReady || !selectedDept}
        error={save.error?.message}
        onCancel={onClose}
        onConfirm={() => save.run()}
      />
    );
  }
  return (
    <TorchlingModal
      title={label}
      busy={save.pending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t`取消`}
          </Button>
          <Button
            disabled={!nameReady || save.pending || (mode === "adjust" && !selectedDept)}
            onClick={() => save.run()}
          >
            {label}
          </Button>
        </>
      }
    >
      <FieldGroup>
        {placing ? (
          <>
            <p className="text-body-sm text-muted-foreground">
              编入新部门会保留已有部门归属。已有归属不能在这里改为企业直属。
            </p>
            <FieldLabel>{t`成员`}</FieldLabel>
            <OptionSelect
              aria-label={t`成员`}
              value={memberNodeId}
              placeholder={choices.length ? t`选择本组织成员` : t`暂无可调配的成员或 Bot`}
              disabled={choices.length === 0 || save.pending}
              options={choices.map((member) => ({
                value: member.id,
                label: `${member.name}（${memberKindLabel(member.kind)}）`,
              }))}
              onValueChange={setMemberNodeId}
            />
            <FieldLabel>{t`目标部门`}</FieldLabel>
            <OptionSelect
              aria-label={t`目标部门`}
              value={parentId}
              options={targetOptions}
              onValueChange={setParentId}
            />
            {mode !== "add-bot" && (
              <>
                <FieldLabel>{t`业务岗位`}</FieldLabel>
                <Input
                  value={role}
                  onChange={(e) => setRole(e.currentTarget.value)}
                  aria-label={t`业务岗位`}
                  maxLength={120}
                />
              </>
            )}
          </>
        ) : (
          <>
            <FieldLabel>{t`名称`}</FieldLabel>
            <Input
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              aria-label={t`名称`}
              maxLength={80}
            />
            <FieldLabel>{t`构成`}</FieldLabel>
            <OptionSelect
              aria-label={t`构成`}
              value={composition}
              options={COMPOSITIONS.map((item) => ({ value: item.value, label: item.label }))}
              onValueChange={(v) => setComposition(v as Composition)}
            />
          </>
        )}
        {!placing ? (
          <>
            <FieldLabel>{t`上级节点`}</FieldLabel>
            <OptionSelect
              aria-label={t`上级节点`}
              value={parentId}
              options={parentOptions}
              onValueChange={setParentId}
            />
          </>
        ) : null}
        {mode === "adjust" && selectedMember ? (
          <p className="text-body-sm text-muted-foreground">
            {t`当前选择的是成员节点，仅可调整部门节点。`}
          </p>
        ) : null}
      </FieldGroup>
      {save.error ? <FieldError>{save.error.message}</FieldError> : null}
    </TorchlingModal>
  );
}
