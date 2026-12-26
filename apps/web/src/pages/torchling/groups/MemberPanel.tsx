import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { Badge } from "@rakazo/ui-web/components/ui/badge";
import { useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { Identity } from "../ConversationPanel";
import type { LifecycleDetail } from "./api";
import { changeGroup, leaveGroup, removeMember, revokeMember, setRole } from "./api";
import type { GroupPermissions, Member, Role } from "./types";

function roleBadge(role: Role) {
  return role === "member" ? null : (
    <Badge variant="gold">{role === "owner" ? "群主" : "管理员"}</Badge>
  );
}
export function MemberPanel({
  group,
  members,
  permissions,
  meId,
  groupId,
  uid,
  spaceId,
}: {
  group?: LifecycleDetail["group"];
  members: Member[];
  permissions: GroupPermissions;
  meId: string;
  groupId: string;
  uid: string;
  spaceId: string;
}) {
  const stale = [
    ["torchling", "group", uid, spaceId, groupId],
    ["torchling", "groups", uid, spaceId],
    ["torchling", "group-messages", uid, spaceId, groupId],
    ["torchling", "group-source", uid, spaceId, groupId],
    ["torchling", "search", uid],
  ] as const;

  const leaveSave = useSave<void, unknown>({
    save: () => leaveGroup(groupId),
    stale: [...stale],
    failed: "退出群失败。",
  });

  return (
    <aside
      aria-label="群成员"
      className="w-full xl:w-(--desk-right) max-w-full shrink-0 overflow-y-auto border-s bg-dialog p-4"
    >
      {permissions.canSetRole && group?.myPeriod && (
        <GroupControls
          group={group}
          space={spaceId}
          period={group.myPeriod}
          candidates={members.filter((m) => m.kind === "human" && m.id !== meId)}
          stale={stale}
        />
      )}
      <SectionHeading variant="label">群成员</SectionHeading>
      {members.map((m) => (
        <MemberRow
          key={m.participantId}
          member={m}
          permissions={permissions}
          meId={meId}
          groupId={groupId}
          stale={stale}
        />
      ))}
      {permissions.canLeave && (
        <div className="mt-3 border-t pt-3">
          <Button
            size="sm"
            variant="outline"
            disabled={leaveSave.pending}
            onClick={() => leaveSave.run()}
          >
            {leaveSave.pending ? "退出中…" : "退出群"}
          </Button>
        </div>
      )}
    </aside>
  );
}

function MemberRow({
  member,
  permissions,
  meId,
  groupId,
  stale,
}: {
  member: Member;
  permissions: GroupPermissions;
  meId: string;
  groupId: string;
  stale: readonly (readonly string[])[];
}) {
  const isSelf = member.id === meId;
  const canRemove =
    permissions.canManage &&
    !isSelf &&
    (permissions.canSetRole || member.kind === "bot" || member.role === "member");
  const canRevoke = permissions.canSetRole && member.kind === "human" && !isSelf;
  const canSetRole = permissions.canSetRole && member.kind === "human" && !isSelf;

  const removeSave = useSave<void, unknown>({
    save: () => removeMember(groupId, member.participantId),
    stale: [...stale],
    failed: "移出成员失败。",
  });
  const revokeSave = useSave<void, unknown>({
    save: () => revokeMember(groupId, member.participantId),
    stale: [...stale],
    failed: "撤销成员权限失败。",
  });
  const promoteSave = useSave<void, unknown>({
    save: () => setRole(groupId, member.participantId, { role: "admin" }),
    stale: [...stale],
    failed: "设置管理员失败。",
  });
  const demoteSave = useSave<void, unknown>({
    save: () => setRole(groupId, member.participantId, { role: "member" }),
    stale: [...stale],
    failed: "取消管理员失败。",
  });

  const busy =
    removeSave.pending || revokeSave.pending || promoteSave.pending || demoteSave.pending;

  return (
    <div className="group rounded-xl px-2 py-2.5 hover:bg-accent/50">
      <div className="flex items-center gap-2 text-body-sm">
        <Identity name={member.name} bot={member.kind === "bot"} />
        <span className="flex-1 truncate font-medium">{member.name}</span>
        <Badge variant={member.kind === "human" ? "sky" : "violet"}>
          {member.kind === "human" ? "同事" : "Bot"}
        </Badge>
        {member.kind === "human" && roleBadge(member.role)}
      </div>
      {(canRemove || canRevoke || canSetRole) && (
        <div className="mt-1 flex flex-wrap gap-1 motion-safe:transition-opacity [@media(hover:hover)_and_(pointer:fine)]:opacity-60 group-hover:opacity-100 group-focus-within:opacity-100">
          {canSetRole && member.kind === "human" && member.role === "member" && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => promoteSave.run()}>
              设管理员
            </Button>
          )}
          {canSetRole && member.kind === "human" && member.role === "admin" && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => demoteSave.run()}>
              取消管理员
            </Button>
          )}
          {canRemove && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => removeSave.run()}>
              移出
            </Button>
          )}
          {canRevoke && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => revokeSave.run()}>
              撤权
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function GroupControls({
  group,
  space,
  period,
  candidates,
  stale,
}: {
  group: LifecycleDetail["group"];
  space: string;
  period: string;
  candidates: Member[];
  stale: readonly (readonly string[])[];
}) {
  const [form, open] = useState<{
    action: "rename" | "transfer" | "dissolve";
    requestId: string;
  }>();
  const [text, set] = useState("");
  const [target, choose] = useState<Member>();
  const labels = { rename: "修改群名", transfer: "转让群主", dissolve: "解散群" };
  const change = useSave({
    save: async () => {
      if (!form) throw Error("请重新选择操作");
      return changeGroup(group.groupId, space, {
        ...form,
        period,
        expectedVersion: group.version,
        confirmed: true,
        ...(form.action === "rename"
          ? { title: text.trim() }
          : form.action === "transfer"
            ? { target: target?.participantId }
            : { confirmation: text }),
      });
    },
    stale: [...stale],
    onSaved: () => open(undefined),
    failed: "群信息已变化，请刷新后重试。",
  });
  const action = form?.action;
  return (
    <div className="mb-3 border-b pb-2">
      <div className="flex flex-wrap gap-1">
        {(["rename", "transfer", "dissolve"] as const).map((a) => (
          <Button
            key={a}
            size="xs"
            variant="ghost"
            disabled={a === "transfer" && !candidates.length}
            onClick={() => {
              set(a === "rename" ? group.name : "");
              choose(undefined);
              open({ action: a, requestId: crypto.randomUUID() });
            }}
          >
            {labels[a]}
          </Button>
        ))}
      </div>
      {form && action && (
        <TorchlingModal
          title={labels[action]}
          busy={change.pending}
          onClose={() => open(undefined)}
          size="sm"
          footer={
            <>
              <Button variant="outline" disabled={change.pending} onClick={() => open(undefined)}>
                取消
              </Button>
              <Button
                variant={action === "rename" ? "default" : "destructive"}
                disabled={
                  change.pending ||
                  (action === "transfer"
                    ? !target
                    : action === "rename"
                      ? !text.trim() || text.trim() === group.name
                      : text !== group.name)
                }
                onClick={() => change.run()}
              >
                确认{labels[action]}
              </Button>
            </>
          }
        >
          <div className="space-y-3 wrap-anywhere">
            <strong>{group.name}</strong>
            {action === "transfer" ? (
              <>
                <p>转让后你将成为普通成员。</p>
                {candidates.map((m) => (
                  <Button
                    key={m.participantId}
                    variant="outline"
                    aria-pressed={target === m}
                    onClick={() => choose(m)}
                  >
                    {m.name}
                    {target === m ? " ✓" : ""}
                  </Button>
                ))}
                {target && <p>确认将群主转给 {target.name}？</p>}
              </>
            ) : (
              <>
                <p>
                  {action === "rename"
                    ? "请输入新群名"
                    : "群聊将永久停止发言、邀请和 Bot 回复。仍有权限的成员可以回看记录。请输入群名确认。"}
                </p>
                <Input
                  aria-label={action === "rename" ? "新群名" : "输入群名确认"}
                  value={text}
                  maxLength={80}
                  onChange={(event) => set(event.target.value)}
                />
              </>
            )}
          </div>
        </TorchlingModal>
      )}
    </div>
  );
}
