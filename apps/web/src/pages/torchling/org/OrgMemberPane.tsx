import { useLingui } from "@lingui/react/macro";
import { Badge, Button, Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@rakazo/ui-web";
import { Identity } from "../ConversationPanel";
import type { PaneRow } from "./model";
import { compositionLabel, holderKindLabel, memberRoleLabel } from "./model";
import type { OrgMember } from "./types";

export function OrgMemberPane({
  rows,
  onOpenPersona,
  onOpenRole,
}: {
  rows: readonly PaneRow[];
  onOpenPersona?: (memberId: string) => void;
  onOpenRole?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  if (rows.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t`暂无成员`}</EmptyTitle>
          <EmptyDescription>{t`当前节点下还没有成员或部门。`}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <ul className="flex flex-col">
      <li className="flex items-center justify-between bg-muted/60 px-4 py-3 text-label text-muted-foreground">
        成员{" "}
        <Badge variant="jade">
          {rows.reduce((count, row) => count + (row.type === "dept" ? row.members.length : 1), 0)}
        </Badge>
      </li>
      {rows.map((row) =>
        row.type === "dept" ? (
          <li key={row.node.id}>
            <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-body-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{row.node.name}</span>
              <Badge variant="outline">{row.members.length} 位</Badge>
              <Badge variant="ghost">{compositionLabel(row.node.composition)}</Badge>
            </div>
            <ul>
              {row.members.map((member) => (
                <MemberRow
                  key={`${member.kind}/${member.id}`}
                  member={member}
                  depth={1}
                  onOpenPersona={onOpenPersona}
                  onOpenRole={onOpenRole}
                />
              ))}
            </ul>
          </li>
        ) : (
          <MemberRow
            key={`${row.member.kind}/${row.member.id}`}
            member={row.member}
            depth={0}
            onOpenPersona={onOpenPersona}
            onOpenRole={onOpenRole}
          />
        ),
      )}
    </ul>
  );
}

function MemberRow({
  member,
  depth,
  onOpenPersona,
  onOpenRole,
}: {
  member: OrgMember;
  depth: number;
  onOpenPersona?: (memberId: string) => void;
  onOpenRole?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  return (
    <li
      className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-4 py-3 last:border-0 hover:bg-tone-jade/5"
      style={{ paddingInlineStart: `${16 + depth * 18}px` }}
    >
      <Identity name={member.name} bot={member.kind === "bot"} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex min-w-0 max-w-full items-center gap-2 sm:w-56">
          <span className="min-w-0 text-body font-medium wrap-anywhere">{member.name}</span>
          <Badge variant={member.kind === "human" ? "sky" : "violet"}>
            {holderKindLabel(member.kind, member.main)}
          </Badge>
        </div>
        {member.businessTitle ? (
          <Badge variant="outline" className="max-w-full whitespace-normal wrap-anywhere">
            {t`业务岗位：${member.businessTitle}`}
          </Badge>
        ) : null}
        <span className="max-w-full wrap-anywhere rounded-full bg-muted px-3 py-1 text-label text-muted-foreground">
          {memberRoleLabel(member)}
        </span>
      </div>
      <span className="flex shrink-0 items-center gap-1.5 motion-safe:transition-opacity pointer-fine:opacity-90 group-hover:opacity-100 group-focus-within:opacity-100">
        {member.kind === "bot" && onOpenPersona ? (
          <Button variant="text" size="xs" onClick={() => onOpenPersona(member.id)}>
            {t`Bot 档案`}
          </Button>
        ) : null}
        {member.kind === "bot" && onOpenRole ? (
          <Button variant="text" size="xs" onClick={() => onOpenRole(member.id)}>
            {t`岗位`}
          </Button>
        ) : null}
      </span>
    </li>
  );
}
