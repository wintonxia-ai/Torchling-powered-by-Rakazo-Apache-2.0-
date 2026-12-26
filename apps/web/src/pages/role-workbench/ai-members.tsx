import { t } from "@lingui/core/macro";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
} from "@rakazo/ui-web";
import { useId, useState } from "react";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { SpaLink } from "../../components/SpaLink";
import { useSave } from "../../lib/query/query";
import { ConfirmHere } from "../../stage-a/live/AuditCard";
import { memberProposal, memberRequest } from "./member-confirmation";
import { usePosition } from "./private-roles";

const editablePositions = z
  .object({
    kind: z.literal("private"),
    revision: z.int().min(0).max(2147483646),
    roles: z.array(z.string().min(1)).max(100),
    options: z.array(
      z.object({ id: z.string().min(1), name: z.string().min(1), duties: z.string() }),
    ),
  })
  .refine(({ roles, options }) => {
    const allowed = new Set(options.map((role) => role.id));
    return (
      !allowed.has("ROLE-009") &&
      !allowed.has("ROLE-010") &&
      allowed.size === options.length &&
      new Set(roles).size === roles.length &&
      roles.every((role) => allowed.has(role))
    );
  });

type Scope = {
  team: { id: string; space: string; leader: string; revision: number; memberRevision?: number };
  openChat: (space: string, leader: string) => void;
};
type Change =
  | { op: "add"; template: string; name?: string }
  | { op: "remove" | "attach"; bot: string }
  | { op: "assign"; bot: string; roles: string[]; positionRevision: number };
function Propose({ scope, change, label }: { scope: Scope; change: Change | null; label: string }) {
  const { team, openChat } = scope;
  const [pending, show] = useState<z.infer<typeof memberProposal> | null>(null);
  const save = useSave({
    save: async (input: Change) =>
      memberProposal.parse(
        await memberRequest(team.space, "/api/v1/torchling/ai-organizations", {
          action: "proposeMember",
          id: team.id,
          revision: team.revision,
          memberRevision: team.memberRevision,
          change: input,
        }),
      ),
    stale: [["ai-member-inbox"]],
    onSaved: show,
  });
  if (pending)
    return (
      <div className="space-y-2">
        <p role="status">
          {t`待本人确认，尚未生效。`}
          {pending.summary}
        </p>
        <ConfirmHere
          key={pending.id}
          id={pending.id}
          space={team.space}
          team={team.id}
          kind="member"
        />
        <Button
          size="sm"
          variant="secondary"
          onClick={() => openChat(team.space, team.leader)}
        >{t`去负责人会话确认`}</Button>
      </div>
    );
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={!change || save.pending || !team.memberRevision}
        onClick={() => {
          if (change) save.run(change);
        }}
      >
        {save.pending ? t`提交中…` : label}
      </Button>
      {save.error && <Notice tone="warning">{save.error.message}</Notice>}
    </>
  );
}
export function AddMember({
  scope,
  catalog,
  candidates,
}: {
  scope: Scope;
  catalog: Template[];
  candidates: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [template, pick] = useState(catalog[0]?.id ?? "");
  const [bot, attach] = useState("");
  const uid = useId();
  if (!open)
    return (
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => setOpen(true)}
      >{t`新增组织成员`}</Button>
    );
  return (
    <div className="space-y-2 pb-3">
      <FieldGroup>
        {candidates.length > 0 && (
          <Field>
            <FieldLabel htmlFor={uid + "bot"}>{t`成员来源`}</FieldLabel>
            <OptionSelect
              id={uid + "bot"}
              value={bot || "new"}
              options={[
                { value: "new", label: t`从模板创建` },
                ...candidates.map((m) => ({ value: m.id, label: m.name })),
              ]}
              onValueChange={(value) => attach(value === "new" ? "" : value)}
            />
          </Field>
        )}
        {!bot && (
          <>
            <Field>
              <SpaLink
                className="text-link"
                to={"/w/org/ai-orgs?" + new URLSearchParams({ team: scope.team.id })}
              >
                先选工作方式，再提议编入与派岗
              </SpaLink>
              <FieldLabel htmlFor={uid}>已有专业成员目录（技术准入）</FieldLabel>
              <OptionSelect
                id={uid}
                value={template || null}
                options={catalog.map((t) => ({ value: t.id, label: t.name }))}
                onValueChange={pick}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={uid + "member"}>{t`成员名称（选填）`}</FieldLabel>
              <Input
                id={uid + "member"}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </>
        )}
      </FieldGroup>
      <Propose
        scope={scope}
        label={t`提议加入组织`}
        change={
          bot
            ? candidates.some((m) => m.id === bot)
              ? { op: "attach", bot }
              : null
            : catalog.some((t) => t.id === template)
              ? { op: "add", template, name: name.trim() || undefined }
              : null
        }
      />
      <Button variant="text" size="sm" onClick={() => setOpen(false)}>{t`收起`}</Button>
    </div>
  );
}
function RoleChoice({
  data,
  bot,
  scope,
}: {
  data: z.infer<typeof editablePositions>;
  bot: string;
  scope: Scope;
}) {
  const [selected, pick] = useState(data.roles);
  const changed =
    data.roles.length !== selected.length || selected.some((r) => !data.roles.includes(r));
  return (
    <section className="space-y-2">
      <fieldset className="space-y-1">
        <legend>{t`可选任职岗位`}</legend>
        {data.options.map((role) => (
          <label className="flex items-center gap-2" key={role.id}>
            <input
              type="checkbox"
              checked={selected.includes(role.id)}
              onChange={(e) =>
                pick(
                  e.target.checked
                    ? [...selected, role.id]
                    : selected.filter((id) => id !== role.id),
                )
              }
            />
            {role.name}
          </label>
        ))}
      </fieldset>
      <Propose
        scope={scope}
        label={t`提议调整岗位`}
        change={
          changed && selected.length > 0 && selected.length <= 100
            ? { op: "assign", bot, roles: selected, positionRevision: data.revision }
            : null
        }
      />
    </section>
  );
}
function MemberRoles({ bot, scope }: { bot: { id: string; spaceId: string }; scope: Scope }) {
  const position = usePosition(bot);
  if (position.isError)
    return (
      <Notice tone="error">
        {t`无法读取任职，请检查成员权限。`}
        <Button
          type="button"
          variant="text"
          size="sm"
          disabled={position.isFetching}
          onClick={() => void position.refetch()}
        >{t`重新读取`}</Button>
      </Notice>
    );
  if (!position.isFetchedAfterMount || !position.data)
    return <p role="status">{t`正在核实任职权限…`}</p>;
  if (position.data.kind !== "private")
    return <Notice tone="warning">{t`当前成员不支持直接调整任职。`}</Notice>;
  const checked = editablePositions.safeParse(position.data);
  if (!checked.success)
    return (
      <Notice tone="warning">
        {t`任职记录与可选岗位不一致，请重新读取后核对。`}
        <Button
          type="button"
          size="sm"
          variant="text"
          disabled={position.isFetching}
          onClick={() => void position.refetch()}
        >{t`重新读取`}</Button>
      </Notice>
    );
  return <RoleChoice key={checked.data.revision} bot={bot.id} scope={scope} data={checked.data} />;
}

export function MemberAppointment({
  scope,
  member,
}: {
  scope: Scope;
  member: {
    id: string;
    name: string;
    membershipKind?: "native" | "external_link";
    canRemoveOrArchive?: boolean;
  };
}) {
  const [editing, edit] = useState(false);
  const [removing, remove] = useState(false);
  if (member.id === scope.team.leader) return null;
  const linked = member.membershipKind === "external_link";
  return (
    <div className="space-y-2">
      {!linked && (
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={editing}
          onClick={() => edit(!editing)}
        >
          {editing ? t`收起任职` : t`调整${member.name}的任职`}
        </Button>
      )}
      {member.canRemoveOrArchive !== false && (
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={removing}
          onClick={() => remove(!removing)}
        >
          {removing ? t`取消移除` : t`移除${member.name}`}
        </Button>
      )}
      {!linked && editing && (
        <MemberRoles scope={scope} bot={{ spaceId: scope.team.space, id: member.id }} />
      )}
      {member.canRemoveOrArchive !== false && removing && (
        <div>
          <p>
            {linked
              ? t`仅解除该 Bot 与当前 AI 组织的成员关系，保留该 Bot 本体、配置与所有历史记录。`
              : t`确认后将归档该成员并停止后续派工，保留历史记录。`}
          </p>
          <Propose
            scope={scope}
            change={{ op: "remove", bot: member.id }}
            label={t`提议移除成员`}
          />
        </div>
      )}
    </div>
  );
}

export type Template = {
  id: string;
  name: string;
  role: string;
  skills: string[];
  workflow: string[];
};
export type MemberDraft = { key: string; template: string; name: string };
export const memberLimit = 16;
export function memberDraft(template: string, name = ""): MemberDraft {
  return { template, name, key: crypto.randomUUID() };
}
export function validRoster(rows: MemberDraft[], catalog: Template[]) {
  return (
    rows.length >= 1 &&
    rows.length <= memberLimit &&
    rows.every(
      (m) =>
        m.name.trim().length <= 80 &&
        !m.name.includes("\0") &&
        m.template !== "BOT-001" &&
        catalog.some((item) => item.id === m.template),
    )
  );
}
export function AiMembers({
  rows,
  catalog,
  onChange,
  disabled,
}: {
  rows: MemberDraft[];
  catalog: Template[];
  onChange: (rows: MemberDraft[]) => void;
  disabled: boolean;
}) {
  const id = useId();
  const choices = catalog.map((item) => ({ value: item.id, label: item.name }));
  const next = catalog.find((item) => !rows.some((m) => m.template === item.id)) ?? catalog[0];
  const update = (key: string, patch: Partial<Pick<MemberDraft, "name" | "template">>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  return (
    <section className="space-y-3">
      <SectionHeading>{t`组织成员（${rows.length}/16）`}</SectionHeading>
      {rows.map((row, index) => {
        const item = catalog.find((x) => x.id === row.template);
        const label = index === 0 ? t`负责人` : t`成员 ${index}`;
        const field = `${id}-${index}`;
        return (
          <div key={row.key} className="space-y-2 rounded-xl border p-3">
            <FieldGroup className="grid gap-3 @xl:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={field}>{t`${label}模板`}</FieldLabel>
                <OptionSelect
                  id={field}
                  value={item?.id ?? null}
                  placeholder={t`请选择可用模板`}
                  options={choices}
                  disabled={disabled}
                  onValueChange={(template) => update(row.key, { template })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={field + "-name"}>{t`${label}名称（选填）`}</FieldLabel>
                <Input
                  id={field + "-name"}
                  maxLength={80}
                  placeholder={item?.name}
                  value={row.name}
                  disabled={disabled}
                  onChange={(e) => update(row.key, { name: e.target.value })}
                />
              </Field>
            </FieldGroup>
            {item ? (
              <p className="text-body-sm text-muted-foreground">{t`初始岗位　${item.role}`}</p>
            ) : (
              <Notice tone="warning">{t`模板已不可用，请重新选择。`}</Notice>
            )}
            {index > 0 && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => onChange([row, ...rows.filter((r) => r.key !== row.key)])}
                >{t`设为负责人`}</Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
                >{t`移除此成员`}</Button>
              </div>
            )}
          </div>
        );
      })}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={disabled || rows.length >= memberLimit || !next}
        onClick={() => {
          if (next && rows.length < memberLimit) onChange([...rows, memberDraft(next.id)]);
        }}
      >{t`添加成员`}</Button>
    </section>
  );
}
