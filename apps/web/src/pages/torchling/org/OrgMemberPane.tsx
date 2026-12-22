import { useLingui } from "@lingui/react/macro";
import { Badge, Button, Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@rakazo/ui-web";
import { Identity } from "../ConversationPanel";
import type { PaneRow } from "./model";
import { compositionLabel, holderKindLabel, memberRoleLabel } from "./model";
import type { OrgMember } from "./types";

const columns = "lg:grid lg:grid-cols-[1.3fr_1fr_1fr_1fr_minmax(9rem,0.8fr)] lg:gap-4";

export function OrgMemberPane({
  rows,
  departments,
  group,
  onOpenPersona,
  onOpenRole,
}: {
  rows: readonly PaneRow[];
  departments?: ReadonlyMap<string, string>;
  group?: string;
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
  const department = (member: OrgMember) =>
    group ?? (member.deptId ? departments?.get(member.deptId) : "企业直属");
  return (
    <ul className="flex min-w-0 flex-col">
      <li
        className={
          columns + " flex items-center bg-muted/60 px-4 py-2.5 text-label text-muted-foreground"
        }
      >
        <span className="flex items-center gap-2">
          成员{" "}
          <Badge variant="jade">
            {rows.reduce((count, row) => count + (row.type === "dept" ? row.members.length : 1), 0)}
          </Badge>
        </span>
        <span className="hidden lg:block">业务岗位</span>
        <span className="hidden lg:block">角色</span>
        <span className="hidden lg:block">{departments ? "所属部门" : "归属"}</span>
        <span className="hidden lg:block">协作身份</span>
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
                  department={department(member)}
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
            department={department(row.member)}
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
  department,
  onOpenPersona,
  onOpenRole,
}: {
  member: OrgMember;
  department?: string;
  onOpenPersona?: (memberId: string) => void;
  onOpenRole?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  return (
    <li
      className={
        columns +
        " grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b px-4 py-2 text-body-sm wrap-anywhere last:border-0 hover:bg-accent"
      }
    >
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <Identity name={member.name} bot={member.kind === "bot"} />
        {member.name}
      </span>
      <span className="max-lg:col-span-2 max-lg:text-label">
        {member.businessTitle ? (
          <>
            <span className="lg:sr-only">{t`业务岗位：`}</span>
            {member.businessTitle}
          </>
        ) : (
          <span className="hidden text-muted-foreground lg:inline">未填写</span>
        )}
      </span>
      <span className="text-muted-foreground max-lg:text-label">{memberRoleLabel(member)}</span>
      <span className="text-muted-foreground max-lg:text-end max-lg:text-label">
        {department ?? "未标明"}
      </span>
      <span className="flex flex-wrap items-center gap-1 max-lg:col-start-2 max-lg:row-start-1 max-lg:justify-end">
        <Badge variant={member.kind === "human" ? "sky" : "violet"}>
          {holderKindLabel(member.kind, member.main)}
        </Badge>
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
