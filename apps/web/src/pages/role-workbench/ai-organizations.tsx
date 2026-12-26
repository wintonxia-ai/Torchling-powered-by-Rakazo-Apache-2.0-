import { t } from "@lingui/core/macro";
import { ORG_SKILL_PACKS } from "@rakazo/contracts";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import {
  Badge,
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Empty,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { SpaLink } from "../../components/SpaLink";
import { useTorchlingConfirm } from "../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { selectedSpaceId, withSpaceHeaders } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { EvolutionProposalInbox } from "../../stage-a/evolution/EvolutionProposalInbox";
import { ConfirmHere } from "../../stage-a/live/AuditCard";
import { LinkedBots } from "../torchling/ledger/LinkedBots";
import type { MemberDraft } from "./ai-members";
import { AddMember, AiMembers, MemberAppointment, memberDraft, validRoster } from "./ai-members";

const id = z.string().min(1);

import { TemplateLibraryShell } from "../torchling/org/TemplateLibraryShell";

const kindSchema = z.enum(["custom", "evolution", "coding"]);
type Kind = z.infer<typeof kindSchema>;
const roster = z.object({
  canCreatePrivateTeam: z.boolean().optional(),
  items: z.array(
    z.object({
      id: z.uuid(),
      space: id,
      leader: id,
      name: id,
      kind: kindSchema,
      charter: id,
      revision: z.int().positive(),
      canManageMembers: z.boolean().optional(),
      orgSkillIds: z.array(id).optional(),
      availableOrgSkillIds: z.array(id).optional(),
      orgSkillRecommendation: id.optional(),
      memberRevision: z.int().positive().optional(),
      candidates: z.array(z.object({ id, name: id })).optional(),
      members: z.array(
        z.object({
          id,
          name: id,
          template: id,
          membershipKind: z.enum(["native", "external_link"]).optional(),
          isLead: z.boolean().optional(),
          isPersonalMain: z.boolean().optional(),
          hasActivePublicOrProjectPost: z.boolean().optional(),
          canRemoveOrArchive: z.boolean().optional(),
          applications: z.array(z.string()).optional(),
        }),
      ),
      retrospective: z
        .array(
          z.object({
            workflow: z.string(),
            node: z.string(),
            reason: z.string(),
            failures: z.number(),
            lastFailure: z.string(),
            laterCompletions: z.number(),
          }),
        )
        .optional(),
      pending: z.object({ id: z.uuid(), charter: id }).nullable(),
    }),
  ),
  templates: z.array(
    z.object({
      id,
      name: id,
      role: z.string(),
      skills: z.array(z.string()),
      workflow: z.array(z.string()),
    }),
  ),
});
type Roster = z.infer<typeof roster>;
export function useTeamDirectory(user: string, space: string, enabled = true) {
  return useQuery({
    queryKey: ["ai-organizations", user, space],
    enabled,
    queryFn: async ({ signal }) => roster.parse(await request(space, undefined, signal)),
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}
type Team = Roster["items"][number];
type Command =
  | {
      action: "create";
      requestId: string;
      kind: Kind;
      name: string;
      charter: string;
      members: { name?: string; template: string }[];
    }
  | { action: "propose"; id: string; revision: number; charter: string };
const labels = { custom: "自定义组织", evolution: "进化组织", coding: "软件研发组织" };

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
async function request(
  space: string,
  op?:
    | Command
    | { action: "set_org_skills"; id: string; skillIds: string[]; expectedSkillIds: string[] },
  signal?: AbortSignal,
) {
  const timeout = deadlineSignal(30000, signal);
  const response = await fetch("/api/v1/torchling/ai-organizations", {
    method: op ? "POST" : "GET",
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    signal: timeout,
    headers: withSpaceHeaders(op ? { "content-type": "application/json" } : undefined, space),
    body: op ? JSON.stringify(op) : undefined,
  });
  if (response.status === 401 || response.status === 403)
    throw new Refusal(response.status, t`当前账号无法管理此组织，请检查登录状态和权限。`);
  if (response.status === 409)
    throw new Refusal(409, t`组织状态已变化，请重新读取并核对后再编辑。`);
  if (response.status === 400 || response.status === 413)
    throw new Refusal(response.status, t`请检查名称、纲领和成员模板。`);
  if (!response.ok) throw Error(t`组织服务暂不可用。`);
  return readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, timeout);
}

const orgSeats: Record<string, string> = {
  "builtin:org:evolution-regression-loop": "进化官观察提案 × 进化评测官只读盲审否决",
  "builtin:torchling:dual-bot-red-blue-review": "执行席产出 × 红队席独立盲审挑刺 × 组长收敛",
  "builtin:org:multi-seat-handoff-acceptance": "发起拆解席 × 执行席 × 独立验收席",
};
function OrganizationSkillPacks({
  team,
  user,
  readOnly,
}: {
  team: Team;
  user: string;
  readOnly: boolean;
}) {
  const active = team.orgSkillIds ?? [];
  const available = team.availableOrgSkillIds ?? [];
  const save = useSave({
    save: (skillIds: string[]) =>
      request(team.space, {
        action: "set_org_skills",
        id: team.id,
        skillIds,
        expectedSkillIds: active,
      }),
    stale: [["ai-organizations", user]],
    failed: t`组织技能保存失败，请刷新并核对当前启用项。`,
  });
  if (!team.availableOrgSkillIds) return null;
  return (
    <Collapsible className="rounded-xl bg-muted px-4">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 py-3 text-start">
        组织技能套件（成套加载，不占成员 5 槽）
        <Badge variant="outline">已启用 {active.length} 项</Badge>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 pb-3">
        {available.length ? (
          <>
            <p className="text-body-sm text-muted-foreground">
              {team.orgSkillRecommendation}
              {team.kind === "evolution"
                ? "仅供进化组织使用，评测官保持只读。"
                : "建议三席分工。仅有两席时可兼任协调，执行与验收必须分开。"}
            </p>
            {ORG_SKILL_PACKS.filter((pack) => available.includes(pack.id)).map((pack) => {
              const on = active.includes(pack.id);
              return (
                <div
                  key={pack.id}
                  className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3"
                >
                  <div>
                    <p className="font-medium">{pack.name}</p>
                    <p className="text-body-sm text-muted-foreground">
                      {orgSeats[pack.id] ?? pack.description}
                    </p>
                  </div>
                  {readOnly ? (
                    <Badge variant="outline">{on ? "已启用" : "已停用"}</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant={on ? "outline" : "secondary"}
                      disabled={save.pending}
                      aria-label={(on ? "停用" : "启用") + pack.name}
                      onClick={() =>
                        save.run(on ? active.filter((id) => id !== pack.id) : [...active, pack.id])
                      }
                    >
                      {on ? "停用" : "启用"}
                    </Button>
                  )}
                </div>
              );
            })}
          </>
        ) : (
          <p className="text-body-sm text-muted-foreground">
            组织需正常运行，并至少有两位本空间助手在岗。
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

type Props = {
  blank?: boolean;
  onDismiss?: () => void;
  readOnly?: boolean;
  privateTeams?: boolean;
  teamId?: string;
  openProfile?: (space: string, bot: string) => void;
  onCreated?: (team: string) => void;
  surface?: "embedded" | "dialog";
  templates?: boolean;
  refreshSpaces: () => Promise<void>;
  openChat: (space: string, bot: string) => void;
};
export function AiOrganizations(props: Props) {
  const user = useQueryUserId(),
    bound = useBoundSpaceId();
  const space = bound === undefined ? selectedSpaceId() : bound;
  if (!user || !space) return <Notice tone="error">{t`请先登录并选择工作空间。`}</Notice>;
  return props.templates ? (
    <TemplateLibraryShell family="ai-org-templates" />
  ) : (
    <TeamDirectory
      key={JSON.stringify([user, space, props.readOnly, props.templates, props.privateTeams])}
      {...props}
      user={user}
      space={space}
    />
  );
}
function TeamDirectory({
  openChat,
  refreshSpaces,
  surface,
  blank = false,
  onDismiss,
  readOnly = surface === "embedded",
  templates = false,
  privateTeams = false,
  teamId,
  openProfile,
  onCreated,
  user,
  space,
}: Props & { user: string; space: string }) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const client = useQueryClient();
  const queryKey = ["ai-organizations", user, space];
  const query = useTeamDirectory(user, space);
  const data = query.isFetchedAfterMount && !query.isError ? query.data : undefined;
  const canCreate = !readOnly && data?.canCreatePrivateTeam === true;
  const canEditCharter = (team?: Team) =>
    !readOnly && !!team && (!privateTeams || team.canManageMembers === true);
  const catalog = data?.templates.filter((item) => item.id !== "BOT-001") ?? [];
  const [creating, create] = useState(blank),
    [editing, edit] = useState<Team | null>(null);
  const [kind, setKind] = useState<Kind>("custom"),
    [name, setName] = useState(""),
    [charter, setCharter] = useState("");
  const [members, select] = useState<MemberDraft[]>([]),
    [requestId, setRequest] = useState(() => (blank ? crypto.randomUUID() : ""));
  const [seeded, setSeeded] = useState(false);
  if (blank && !seeded && canCreate && catalog[0]) {
    select([memberDraft(catalog[0].id)]);
    setSeeded(true);
  }
  const [notice, announce] = useState("");
  const current = editing ? data?.items.find((team) => team.id === editing.id) : undefined;
  const changed =
    !!editing &&
    (!current ||
      current.revision !== editing.revision ||
      current.pending?.id !== editing.pending?.id ||
      current.leader !== editing.leader);
  const save = useSave({
    save: async (op: Command) => {
      if (!data || changed || (op.action === "create" ? !canCreate : !canEditCharter(current)))
        throw new Refusal(403, t`无权提交当前变更。`);
      const result = z.object({ id: z.uuid() }).parse(await request(space, op));
      const synced =
        op.action === "propose" ||
        (await refreshSpaces().then(
          () => true,
          () => false,
        ));
      return { ...result, synced };
    },
    stale: [queryKey],
    failed: t`未能确认提交结果，请先核对组织列表。`,
    onSaved: (result, op) => {
      create(false);
      edit(null);
      if (op.action === "create") onCreated?.(result.id);
      const latest = client.getQueryState<Roster>(queryKey);
      const team = latest?.data?.items.find(
        (row) => row.id === (op.action === "create" ? result.id : op.id),
      );
      const synced =
        result.synced &&
        latest?.status === "success" &&
        !!team &&
        (op.action === "create" || team.pending?.id === result.id);
      const message =
        op.action === "create"
          ? t`已创建「${team?.name ?? op.name}」。`
          : t`组织纲领变更草稿已保存，等待本人确认。`;
      announce(synced ? message : message + t`列表未完全刷新，请重新读取，无需重复提交。`);
    },
  });
  const busy = save.pending;
  const locked = save.error instanceof Refusal && [401, 403, 409].includes(save.error.status);
  const uncertain = !!save.error && !(save.error instanceof Refusal);
  const blocked =
    (editing ? !canEditCharter(current) : !canCreate) ||
    !data ||
    busy ||
    query.isFetching ||
    changed ||
    locked ||
    (uncertain && !!editing);
  const canSubmit =
    !blocked &&
    !!charter.trim() &&
    !charter.includes("\0") &&
    (editing
      ? charter.trim() !== (editing.pending?.charter ?? editing.charter).trim()
      : creating && !!name.trim() && !name.includes("\0") && validRoster(members, catalog));
  function submit() {
    if (!canSubmit) return;
    if (editing)
      save.run({
        action: "propose",
        id: editing.id,
        revision: editing.revision,
        charter: charter.trim(),
      });
    else if (uncertain && save.input?.action === "create") save.run(save.input);
    else
      save.run({
        action: "create",
        kind,
        name: name.trim(),
        charter: charter.trim(),
        requestId,
        members: members.map((m) =>
          m.name.trim() ? { template: m.template, name: m.name.trim() } : { template: m.template },
        ),
      });
  }
  function begin(team?: Team) {
    if (!canCreate || busy) return;
    save.reset();
    announce("");
    setName(team ? t`${team.name.slice(0, 55)} 副本` : "");
    setCharter(team?.charter ?? "");
    setKind(team?.kind ?? "custom");
    select(
      team
        ? team.members
            .filter((m) => m.membershipKind !== "external_link")
            .sort((a, b) => Number(b.id === team.leader) - Number(a.id === team.leader))
            .map((m) => memberDraft(m.template, m.name))
        : [memberDraft(catalog[0]?.id ?? "")],
    );
    setRequest(crypto.randomUUID());
    create(true);
  }
  function propose(team: Team) {
    if (!canEditCharter(team) || !data || busy) return;
    save.reset();
    announce("");
    edit(team);
    setCharter(team.pending?.charter ?? team.charter);
  }
  async function reload() {
    const result = await query.refetch();
    if (!result.isError && locked) save.reset();
  }
  return (
    <div
      data-embedded-content=""
      className={
        openProfile || surface === "embedded"
          ? "@container min-w-0 space-y-4 pb-5"
          : "@container min-h-0 min-w-0 flex-1 space-y-5 overflow-auto p-5"
      }
    >
      {confirmationModal}
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        {surface !== "embedded" && (
          <SectionHeading>{templates ? "AI 组织模板" : "我的 AI 组织"}</SectionHeading>
        )}
        {!teamId && canCreate && !creating && !editing && (
          <SpaLink className="text-link" to="/w/org/ai-org-templates">
            从蓝图创建 AI 组织
          </SpaLink>
        )}
        {!teamId && canCreate && !creating && !editing && (
          <Button
            disabled={query.isFetching || !catalog.length}
            onClick={() => begin()}
          >{t`新建 AI 组织`}</Button>
        )}
        {!templates && !creating && !editing && data && (
          <Button
            variant="ghost"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void reload()}
          >{t`刷新`}</Button>
        )}
      </div>
      {notice && (
        <p role="status" className="rounded-lg bg-muted px-4 py-3">
          {notice}
        </p>
      )}
      {query.error && (
        <Notice tone="error">
          {query.error instanceof Refusal ? query.error.message : t`无法读取 AI 组织，请重试。`}
          <Button
            size="xs"
            variant="text"
            disabled={query.isFetching}
            onClick={() => void reload()}
          >{t`重试`}</Button>
        </Notice>
      )}
      {!data && !query.isError && <p role="status">{t`正在读取组织…`}</p>}
      {canCreate && !catalog.length && <Notice tone="warning">{t`暂无可用成员模板。`}</Notice>}
      {blank && (!canCreate || !catalog.length) ? (
        data && !canCreate ? (
          <Notice tone="warning">当前账号没有新建组织权限。</Notice>
        ) : null
      ) : !readOnly && (creating || editing) ? (
        <form
          aria-busy={busy}
          className="torch-card-elevated max-w-4xl space-y-5 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {editing && (
            <SectionHeading>{t`${editing.name}（修订 ${editing.revision}）`}</SectionHeading>
          )}
          {creating && <SectionHeading>{t`新建独立组织`}</SectionHeading>}
          <fieldset disabled={blocked || uncertain} className="min-w-0">
            <FieldGroup>
              {creating && (
                <Field>
                  <FieldLabel htmlFor="team-name">{t`组织名称`}</FieldLabel>
                  <Input
                    id="team-name"
                    required
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="team-charter">{t`组织纲领`}</FieldLabel>
                <Textarea
                  id="team-charter"
                  required
                  maxLength={4000}
                  placeholder="这个组织要完成什么目标？负责人可以协调哪些工作？"
                  value={charter}
                  onChange={(e) => setCharter(e.target.value)}
                />
              </Field>
              {creating && (
                <AiMembers
                  rows={members}
                  catalog={catalog}
                  onChange={select}
                  disabled={blocked || uncertain}
                />
              )}
            </FieldGroup>
          </fieldset>
          {busy && (
            <div role="status" className="space-y-2">
              <p>
                {query.isFetching
                  ? t`正在刷新组织列表…`
                  : editing
                    ? t`正在保存变更草稿…`
                    : t`正在创建独立空间并配置 ${members.length} 名成员…`}
              </p>
              <progress aria-label={t`保存进度`} className="block h-2 w-full accent-primary" />
            </div>
          )}
          {save.error && (
            <Notice tone="error">
              {save.error instanceof Refusal
                ? save.error.message
                : editing
                  ? t`未能确认保存结果，请取消编辑并刷新列表，核对待确认纲领。`
                  : t`创建结果未知。可用原请求重试，请勿重复新建。`}
              {locked && (
                <Button
                  type="button"
                  size="sm"
                  variant="text"
                  disabled={query.isFetching}
                  onClick={() => void reload()}
                >{t`重新读取`}</Button>
              )}
            </Notice>
          )}
          {data && changed && (
            <Notice tone="warning">
              {t`组织信息已变化，当前输入已保留。`}
              {current && (
                <Button
                  type="button"
                  size="sm"
                  variant="text"
                  disabled={busy}
                  onClick={() => {
                    confirmAction(t`放弃当前输入并载入最新纲领？`, () => propose(current));
                  }}
                >{t`载入最新纲领`}</Button>
              )}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!canSubmit}>
              {busy
                ? editing
                  ? t`保存中…`
                  : t`创建中…`
                : editing
                  ? t`保存变更草稿`
                  : uncertain
                    ? t`用原请求重试`
                    : t`创建独立空间及成员`}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                create(false);
                onDismiss?.();
                edit(null);
                save.reset();
              }}
            >{t`取消`}</Button>
          </div>
        </form>
      ) : templates ? null : (
        <>
          {data?.items.length === 0 && (
            <Empty role="status">还没有私人 AI 组织。创建时可选择负责人、成员和岗位模板。</Empty>
          )}
          {data?.items
            .filter((team) => !teamId || team.id === teamId)
            .map((team) => {
              const manage = !readOnly && team.canManageMembers === true;
              const hasLeader = team.members.some((member) => member.id === team.leader);
              return (
                <Card
                  key={JSON.stringify([
                    team.id,
                    team.space,
                    team.leader,
                    team.revision,
                    team.memberRevision,
                  ])}
                  className="gap-4 wrap-anywhere p-5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <SectionHeading variant="title">{team.name}</SectionHeading>
                    <Badge variant="outline">{labels[team.kind]}</Badge>
                    {openProfile && hasLeader && (
                      <Button
                        className="ms-auto"
                        size="sm"
                        variant="outline"
                        onClick={() => openProfile(team.space, team.leader)}
                      >
                        负责人 Bot 档案
                      </Button>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap">{team.charter}</p>
                  <OrganizationSkillPacks
                    team={team}
                    user={user}
                    readOnly={readOnly || !hasLeader || query.isFetching}
                  />
                  {manage && hasLeader && (
                    <EvolutionProposalInbox
                      user={user}
                      space={team.space}
                      teamId={team.id}
                      refresh={refreshSpaces}
                    />
                  )}

                  {!hasLeader && (
                    <Notice tone="warning">{t`无法核实当前负责人，请刷新组织信息。`}</Notice>
                  )}
                  <Collapsible className="rounded-xl bg-muted px-4">
                    <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 py-3 text-start">
                      成员与初始能力
                      <Badge variant="violet">{team.members?.length ?? 0} 位成员</Badge>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      {!readOnly &&
                        hasLeader &&
                        (manage && team.memberRevision ? (
                          team.members.length < 16 ? (
                            <AddMember
                              scope={{ team, openChat }}
                              catalog={catalog}
                              candidates={team.candidates ?? []}
                            />
                          ) : (
                            <p>{t`成员已达上限`}</p>
                          )
                        ) : (
                          <Notice tone="warning">{t`当前仅可查看成员。`}</Notice>
                        ))}
                      {manage && hasLeader && (
                        <LinkedBots
                          ctx={{ uid: user, home: space, team: team.id }}
                          space={team.space}
                        />
                      )}
                      {team.members?.map((m) => {
                        const t = catalog.find((x) => x.id === m.template);
                        return (
                          <div className="space-y-1 border-t py-3 text-body-sm" key={m.id}>
                            <strong>
                              {m.name}
                              {m.id === team.leader ? (
                                <Badge variant="gold" className="ms-2">
                                  负责人
                                </Badge>
                              ) : null}
                            </strong>
                            {openProfile && m.membershipKind !== "external_link" && (
                              <Button
                                variant="text"
                                size="sm"
                                onClick={() => openProfile(team.space, m.id)}
                              >
                                Bot 档案
                              </Button>
                            )}
                            {m.membershipKind === "external_link" ? (
                              <p>外链成员，保留私人空间身份</p>
                            ) : (
                              <>
                                <p>初始岗位　{t?.role}</p>
                                <p>推荐技能　{t?.skills.join("、")}</p>
                                <p>工作流建议　{t?.workflow.join(" → ")}</p>
                              </>
                            )}
                            {manage && hasLeader && team.memberRevision && (
                              <MemberAppointment scope={{ team, openChat }} member={m} />
                            )}
                          </div>
                        );
                      })}
                    </CollapsibleContent>
                  </Collapsible>
                  <Collapsible className="rounded-xl bg-muted px-4">
                    <CollapsibleTrigger className="w-full py-3 text-start">
                      工作流复盘　近 30 天
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pb-3">
                      {team.retrospective?.length ? (
                        <>
                          <p className="mt-2 text-body-sm text-muted-foreground">
                            按最近失败时间列出最多 5
                            个节点。限制生效也可能产生失败记录，请核对后再决定是否调整。
                          </p>
                          {team.retrospective.map((row) => (
                            <div
                              className="mt-2 border-t pt-2"
                              key={JSON.stringify([row.workflow, row.node, row.lastFailure])}
                            >
                              <strong>
                                {row.workflow}　{row.node}
                              </strong>
                              <p>
                                {row.reason}　失败 {row.failures} 次　此后完成{" "}
                                {row.laterCompletions} 次
                              </p>
                              <p className="text-body-sm text-muted-foreground">
                                最近失败于 {new Date(row.lastFailure).toLocaleString()}。
                                {row.failures > 1 ? "建议复核重复失败的输入和授权。" : ""}
                                复盘不会自动修改技能或权限。
                              </p>
                            </div>
                          ))}
                        </>
                      ) : (
                        <p className="mt-2 text-body-sm text-muted-foreground">
                          {team.retrospective ? "近 30 天未记录失败节点。" : "暂无复盘数据。"}
                        </p>
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                  {canEditCharter(team) && hasLeader && team.pending && (
                    <aside className="rounded-lg bg-muted p-3">
                      <p>待确认纲领　{team.pending.charter}</p>
                      <details>
                        <summary>提案记录</summary>确认组织纲领 {team.pending.id}
                      </details>
                      <ConfirmHere
                        key={team.pending.id}
                        id={team.pending.id}
                        space={team.space}
                        team={team.id}
                        kind="charter"
                      />
                    </aside>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={!hasLeader || query.isFetching}
                      onClick={() => openChat(team.space, team.leader)}
                    >
                      进入负责人会话
                    </Button>
                    {canEditCharter(team) && hasLeader && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={query.isFetching}
                        onClick={() => propose(team)}
                      >{t`编辑组织纲领`}</Button>
                    )}
                    {canCreate && hasLeader && !privateTeams && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={query.isFetching || !catalog.length}
                        onClick={() => begin(team)}
                      >{t`以此为模板新建`}</Button>
                    )}
                  </div>
                </Card>
              );
            })}
        </>
      )}
    </div>
  );
}
