import { Trans, useLingui } from "@lingui/react/macro";
import type {
  OrganizationInvitation,
  OrganizationMember,
  OrganizationMembers,
} from "@rakazo/contracts";
import { accountDisplay } from "@rakazo/core";
import {
  Badge,
  Button,
  CopyTextFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import type { Organization } from "../../lib/spaces/organizations";
import { organizationMembersQuery, organizationsQuery } from "../../lib/spaces/organizations";
import { useCopyInviteLink } from "../../lib/spaces/use-copy-invite-link";
import { ConfirmDialog } from "../ConfirmDialog";
import { SettingsPageHeader } from "../settings/SettingsPageHeader";
import { SettingsGroup } from "../settings/SettingsRows";
import { TorchlingModal } from "../TorchlingModal";
import { PersonRow } from "./PersonRow";

type Change =
  | { kind: "role"; member: OrganizationMember; role: "admin" | "member" }
  | { kind: "remove"; member: OrganizationMember }
  | { kind: "cancel"; invitation: OrganizationInvitation };

/** Everyone in the organization; its owner and admins also invite, change roles and remove. */
export function OrganizationMembersSettings({
  lifecycleSpace,
  organization,
  onBack,
}: {
  organization: Organization;
  lifecycleSpace?: string;
  onBack: () => void;
}) {
  const { t } = useLingui();
  const userId = useQueryUserId();
  const organizationId = organization.id;
  const query = useQuery(organizationMembersQuery(userId, organizationId));
  const key = ["torchling", "members", userId, organizationId, lifecycleSpace];
  const status = useQuery({
    queryKey: key,
    enabled: !!lifecycleSpace,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: () => memberAction<{ members: State[] }>(lifecycleSpace ?? "", { action: "status" }),
  });
  const [choice, select] = useState<{ person: State; action: Operation }>();

  // The organization list holds the member count, and its key prefixes this list's.
  const stale = [organizationsQuery(userId).queryKey, key];
  const [email, setEmail] = useState("");
  const [removing, setRemoving] = useState<OrganizationMember | null>(null);
  const { manualLink, copyLink, dismissManualLink } = useCopyInviteLink();

  const invite = useSave({
    save: (address: string, rpc) =>
      rpc.organizations.invitations.create({ organizationId, email: address }),
    stale,
    onSaved: async (sent) => {
      setEmail("");
      if (sent.emailed) toast(t`Invitation sent`);
      else await copyLink(sent.url);
    },
  });
  const change = useSave({
    save: async (ask: Change, rpc) => {
      if (ask.kind === "cancel") {
        await rpc.organizations.invitations.cancel({
          organizationId,
          invitationId: ask.invitation.id,
        });
      } else if (ask.kind === "remove") {
        await rpc.organizations.members.remove({ organizationId, userId: ask.member.userId });
      } else {
        await rpc.organizations.members.setRole({
          organizationId,
          userId: ask.member.userId,
          role: ask.role,
        });
      }
    },
    stale,
    onSaved: () => setRemoving(null),
  });

  const members: OrganizationMembers | undefined = query.data;
  const canManage = members?.canManage === true;
  const removingName = removing ? accountDisplay(removing, removing.email).label : "";

  return (
    <div className="space-y-6" data-testid="organization-members">
      <SettingsPageHeader title={t`Members`} onBack={onBack} />
      {canManage ? (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const address = email.trim();
            if (address) invite.run(address);
          }}
        >
          <Input
            size="lg"
            type="email"
            required
            aria-label={t`Email`}
            placeholder={t`Email`}
            autoComplete="off"
            value={email}
            disabled={invite.pending}
            onChange={(event) => {
              setEmail(event.target.value);
              invite.reset();
            }}
          />
          <Button type="submit" size="lg" disabled={invite.pending || !email.trim()}>
            <Trans>Invite</Trans>
          </Button>
        </form>
      ) : null}
      {invite.error ? (
        <p role="alert" className="-mt-4 text-body-sm text-destructive">
          {errorText(invite.error, t`Could not invite`)}
        </p>
      ) : null}
      {lifecycleSpace && status.isError && (
        <Button variant="outline" onClick={() => void status.refetch()}>
          重试读取成员状态
        </Button>
      )}
      {choice && lifecycleSpace && (
        <MemberDialog
          {...choice}
          space={lifecycleSpace}
          stale={stale}
          close={() => select(undefined)}
        />
      )}
      <SettingsGroup>
        {members ? (
          <ul className="divide-y divide-border" aria-label={t`Members`}>
            {members.members.map((member) => (
              <PersonRow
                key={member.userId}
                person={member}
                badge={
                  <>
                    <RoleBadge role={member.role} />
                    {status.data?.members.find((p) => p.userId === member.userId)?.active ===
                      false && <Badge variant="outline">已停用</Badge>}
                  </>
                }
                trailing={
                  member.manageable ? (
                    <RowMenu label={accountDisplay(member, member.email).label}>
                      {status.data?.members
                        .filter((p) => p.userId === member.userId)
                        .map((person) =>
                          person.allowed ? (
                            <div key={person.userId}>
                              <DropdownMenuItem
                                onClick={() =>
                                  select({
                                    person,
                                    action:
                                      person.active || person.cleanup ? "deactivate" : "reactivate",
                                  })
                                }
                              >
                                {person.cleanup
                                  ? "重试撤销访问"
                                  : person.active
                                    ? "停用账号"
                                    : "恢复账号"}
                              </DropdownMenuItem>
                              {person.active && (person.hasPassword || person.canReset) && (
                                <DropdownMenuItem
                                  disabled={!person.canReset}
                                  onClick={() => select({ person, action: "sendReset" })}
                                >
                                  代发重置密码链接{!person.canReset && "（需先验证邮箱）"}
                                </DropdownMenuItem>
                              )}
                            </div>
                          ) : (
                            <DropdownMenuItem key={person.userId} disabled>
                              {person.managed
                                ? "请在身份目录中管理"
                                : person.multi
                                  ? "多企业账号，只读"
                                  : "不可操作"}
                            </DropdownMenuItem>
                          ),
                        )}
                      {(!lifecycleSpace ||
                        status.data?.members.some(
                          (p) => p.userId === member.userId && p.allowed && p.active,
                        )) && (
                        <>
                          {member.roleChangeable ? (
                            <>
                              <DropdownMenuItem
                                disabled={change.pending}
                                onClick={() =>
                                  change.run({
                                    kind: "role",
                                    member,
                                    role: member.role === "admin" ? "member" : "admin",
                                  })
                                }
                              >
                                {member.role === "admin" ? (
                                  <Trans>Make member</Trans>
                                ) : (
                                  <Trans>Make admin</Trans>
                                )}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                            </>
                          ) : null}
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => {
                              change.reset();
                              setRemoving(member);
                            }}
                          >
                            <Trans>Remove</Trans>
                          </DropdownMenuItem>
                        </>
                      )}
                    </RowMenu>
                  ) : null
                }
              />
            ))}
            {members.invitations.map((invitation) => (
              <PersonRow
                key={invitation.id}
                person={{ name: "", email: invitation.email, image: null }}
                badge={
                  <Badge variant="outline">
                    <Trans>Invited</Trans>
                  </Badge>
                }
                trailing={
                  <RowMenu label={invitation.email}>
                    <DropdownMenuItem onClick={() => void copyLink(invitation.url)}>
                      <Trans>Copy invite link</Trans>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={change.pending}
                      onClick={() => change.run({ kind: "cancel", invitation })}
                    >
                      <Trans>Cancel invitation</Trans>
                    </DropdownMenuItem>
                  </RowMenu>
                }
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-body-sm text-muted-foreground">
            {query.error ? (
              errorText(query.error, t`Could not load members`)
            ) : (
              <Trans>Loading…</Trans>
            )}
          </p>
        )}
      </SettingsGroup>
      {change.error && !removing ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorText(change.error)}
        </p>
      ) : null}
      {removing ? (
        <ConfirmDialog
          onCancel={() => setRemoving(null)}
          title={<Trans>Remove {removingName}?</Trans>}
          description={<Trans>Spaces only they use pass to you.</Trans>}
          error={change.error ? errorText(change.error, t`Could not remove member`) : null}
          busy={change.pending}
          onConfirm={() => change.run({ kind: "remove", member: removing })}
          confirmLabel={<Trans>Remove</Trans>}
        />
      ) : null}
      <CopyTextFallback
        open={manualLink !== null}
        onOpenChange={(open) => {
          if (!open) dismissManualLink();
        }}
        text={manualLink ?? ""}
        label={t`Invite link`}
      />
    </div>
  );
}

function RoleBadge({ role }: { role: OrganizationMember["role"] }) {
  if (role === "member") return null;
  return (
    <Badge variant="secondary">
      {role === "owner" ? <Trans>Owner</Trans> : <Trans>Admin</Trans>}
    </Badge>
  );
}

function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const { t } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t`Actions for ${label}`}
        render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Operation = "deactivate" | "reactivate" | "sendReset";
type State = {
  userId: string;
  name: string;
  active: boolean;
  allowed: boolean;
  version: string;
  managed: boolean;
  multi: boolean;
  hasPassword?: boolean;
  canReset: boolean;
  cleanup: boolean;
};
async function memberAction<T>(space: string, body: object): Promise<T> {
  const r = await fetch("/api/v1/torchling/workspaces/members/lifecycle", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "content-type": "application/json", "x-rakazo-space-id": space },
    body: JSON.stringify(body),
  });
  if (!r.ok)
    throw Error(
      r.status === 429
        ? "发送过于频繁，请稍后重试。"
        : r.status === 409
          ? "状态已变化，请刷新。"
          : "操作未完成，请核对权限或重试。",
    );
  return r.json();
}
export function MemberDialog({
  person,
  action,
  space,
  stale,
  close,
}: {
  person: State;
  action: Operation;
  space: string;
  stale: readonly (readonly unknown[])[];
  close: () => void;
}) {
  const [reason, set] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const title = {
    deactivate: person.cleanup ? "重试撤销访问" : "停用账号",
    reactivate: "恢复账号",
    sendReset: "代发重置密码链接",
  }[action];
  const save = useSave({
    save: () =>
      memberAction(space, {
        action,
        requestId,
        expectedVersion: person.version,
        userId: person.userId,
        reason,
      }),
    stale: [...stale],
    onSaved: () => {
      toast.success(action === "sendReset" ? "邮件服务已接受发送请求" : "成员状态已更新");
      close();
    },
    failed: "操作未完成，请刷新核对。",
  });
  return (
    <TorchlingModal
      size="sm"
      title={title}
      onClose={close}
      busy={save.pending}
      footer={
        <>
          <Button variant="outline" disabled={save.pending} onClick={close}>
            取消
          </Button>
          <Button
            variant={action === "deactivate" ? "destructive" : "default"}
            disabled={save.pending || !reason.trim()}
            onClick={() => save.run()}
          >
            确认{title}
          </Button>
        </>
      }
    >
      <div className="space-y-3 wrap-anywhere">
        <strong>
          {person.name} · {person.active ? "使用中" : "已停用"}
        </strong>
        <p>
          {action === "sendReset"
            ? "仅发送到已验证邮箱。链接 15 分钟内有效，仅限使用一次。重置后需重新登录。"
            : action === "reactivate"
              ? "恢复后需重新登录。原配对和已撤销的权限不会恢复。"
              : "将注销所有会话、解除设备配对并终止派生访问。"}
        </p>
        <Input
          value={reason}
          aria-label="操作原因"
          placeholder="操作原因"
          onChange={(event) => set(event.target.value)}
          maxLength={240}
        />
      </div>
    </TorchlingModal>
  );
}
