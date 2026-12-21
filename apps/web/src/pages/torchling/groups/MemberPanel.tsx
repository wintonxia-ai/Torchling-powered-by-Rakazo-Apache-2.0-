import { Button, SectionHeading } from "@rakazo/ui-web";
import { Badge } from "@rakazo/ui-web/components/ui/badge";
import { useSave } from "../../../lib/query/query";
import { Identity } from "../ConversationPanel";
import { leaveGroup, removeMember, revokeMember, setRole } from "./api";
import type { GroupPermissions, Member, Role } from "./types";

function roleBadge(role: Role) {
  return role === "member" ? null : (
    <Badge variant="gold">{role === "owner" ? "群主" : "管理员"}</Badge>
  );
}
export function MemberPanel({
  members,
  permissions,
  meId,
  groupId,
  uid,
  spaceId,
}: {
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
    <aside aria-label="群成员" className="w-72 shrink-0 overflow-y-auto border-s bg-dialog p-4">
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
