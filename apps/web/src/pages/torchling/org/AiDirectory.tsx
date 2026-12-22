import {
  Badge,
  BotAvatar,
  Button,
  Card,
  FieldGroup,
  FieldLabel,
  OptionSelect,
  SectionHeading,
} from "@rakazo/ui-web";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { usePrivateBotCreation } from "../../../shell-v3/workbench/private-bot";
import { useWorkspace } from "../../../shell-v3/workspace-context";
import { AiOrganizations } from "../../role-workbench/ai-organizations";
import { LinkedBots } from "../ledger/LinkedBots";
import { InternalGovernance } from "../workflows/internal-gov";
import { ApplyTemplate } from "./ApplyTemplate";
import { ArchiveAiOrgDialog } from "./ArchiveAiOrgDialog";
import { BotOverlay, useOpenBot } from "./BotCenter";
import { ArchivedBots, BotLifecycle, RetiredServices } from "./BotLifecycle";
import { OwnerTransferPanel } from "./OwnerTransferPanel";
import { Configuration } from "./PublicTemplateDetail";
import type { Instance, Roster, Team, Template } from "./studio";
import {
  botPath,
  groupPath,
  orgRequest,
  roleName,
  useLibrary,
  useRoster,
  useStudio,
} from "./studio";
import { useStructure } from "./useStructure";

export function ManageTeams({ team }: { team?: string }) {
  const { admin, refreshDirectory } = useStudio(),
    navigate = useNavigate();
  if (!admin) return null;
  return (
    <AiOrganizations
      surface="embedded"
      readOnly={false}
      privateTeams={!admin}
      teamId={team}
      refreshSpaces={refreshDirectory}
      onCreated={(id) => navigate(groupPath(id))}
      openChat={(spaceId, id) =>
        navigate(`/app/${encodeURIComponent(id)}?${new URLSearchParams({ spaceId })}`)
      }
    />
  );
}
function Branch({
  id,
  name,
  items,
  selected,
  openBot,
  add,
}: {
  id: string;
  name: string;
  items: Instance[];
  selected: string;
  openBot: (id: string) => void;
  add?: () => void;
}) {
  const [expanded, set] = useState(true);
  const path = groupPath(["private", "public"].includes(id) ? null : id, id);
  return (
    <div className="space-y-1">
      <div
        className="flex items-center rounded-xl px-1 hover:bg-accent aria-current:bg-muted"
        aria-current={selected === id}
      >
        <Button
          aria-expanded={expanded}
          aria-label={(expanded ? "收起" : "展开") + name}
          size="icon-sm"
          variant="ghost"
          onClick={() => set(!expanded)}
        >
          {expanded ? "▾" : "▸"}
        </Button>
        <Link
          className="flex min-w-0 flex-1 items-center gap-2 py-2 pe-2 text-body-sm font-medium"
          to={path}
        >
          <span className="flex-1 truncate">{name}</span>
          <Badge variant="outline">{items.length}</Badge>
        </Link>
      </div>
      {expanded && (
        <div className="ms-4 border-s ps-2">
          {items.map((b) => (
            <Button
              key={b.id}
              variant="ghost"
              title={`${b.name}　${roleName(b)}`}
              className="w-full justify-start"
              onClick={() => openBot(b.id)}
            >
              <BotAvatar size={22} identity={b.id} color={b.color} />
              <span className="min-w-0 flex-1 truncate text-start">{b.name}</span>
              <span
                className="max-w-24 truncate text-caption text-muted-foreground"
                title={roleName(b)}
              >
                {roleName(b)}
              </span>
            </Button>
          ))}
          {add && (
            <Button size="sm" variant="ghost" onClick={add}>
              <Plus />
              添加私人 Bot
            </Button>
          )}
          {!items.length && !add && (
            <p className="p-2 text-body-sm text-muted-foreground">暂无可见 Bot</p>
          )}
        </div>
      )}
    </div>
  );
}
function Transfer({ team, roster, back }: { team: Team; roster: Roster; back: () => void }) {
  const { uid } = useStudio();
  const query = useStructure(uid, "design");
  const t = query.data?.teams.find((row) => row.teamId === team.id && row.spaceId === team.space);
  if (!query.isError && query.isPending) return <p>正在读取权限…</p>;
  if (!t || query.isError)
    return (
      <Notice tone="error">
        当前无法办理换任。<Button onClick={back}>返回</Button>
      </Notice>
    );
  return (
    <OwnerTransferPanel
      key={[uid, t.teamId, t.revision, t.grantRevision].join("/")}
      spaceId={t.spaceId}
      orgId={t.teamId}
      revision={t.revision}
      grantRevision={t.grantRevision}
      leaderId={t.leaderId}
      teamName={t.name}
      currentOwnerName={roster.bots.find((b) => b.id === t.leaderId)?.name ?? "当前负责人"}
      candidates={t.candidates.map((c) => ({
        id: c.botId,
        name: c.name,
        kind: "bot",
        role: "",
        deptId: null,
      }))}
      onRefresh={back}
      onBack={back}
    />
  );
}

function DispatchBot({
  roster,
  selected,
  team,
  close,
}: {
  roster: Roster;
  selected?: Instance;
  team?: Team;
  close: () => void;
}) {
  const { uid } = useStudio();
  const client = useQueryClient();
  const [id, set] = useState(team?.id);
  const target =
    roster.teams.find((t) => t.edit && t.id === id) ?? roster.teams.find((t) => t.edit);
  const botLabel = useBotLabel(roster);
  const sources = roster.bots.filter(
    (b) =>
      b.edit &&
      ((b.kind === "private" && !b.main && !roster.bots.some((m) => m.linked && m.id === b.id)) ||
        (b.team === target?.id && b.pending)),
  );
  const [source, choose] = useState(selected?.id);
  const bot = sources.find((b) => b.id === source) ?? sources[0];

  const mutation = useMutation({
    mutationFn: async () => {
      if (!target || !bot) throw Error("请先选择 Bot 和目标组织。");
      const context = {
        id: target.id,
        revision: target.revision,
        memberRevision: target.memberRevision,
      };
      await orgRequest("ai-organizations", target.space, {
        action: "proposeMember",
        ...context,
        change: { op: bot.pending ? "attach" : "link", bot: bot.id },
      });
      await client.invalidateQueries({ queryKey: ["org-studio", uid] });
      return (
        "/app/" +
        encodeURIComponent(target.leader) +
        "?" +
        new URLSearchParams({ spaceId: target.space })
      );
    },
  });
  return (
    <TorchlingModal title="编入/调配组织" busy={mutation.isPending} onClose={close}>
      {mutation.data ? (
        <Link className="text-link" to={mutation.data}>
          提案已提交，进入负责人会话确认
        </Link>
      ) : (
        <FieldGroup>
          <p className="text-body-sm">
            仅有组织和成员管理权限的负责人可发起。进化组织按任职规则编入，不能直接调入独立成员。
          </p>
          {(!target || !bot) && (
            <p role="status">
              {!roster.teams.length
                ? "暂无目标组织，请先创建组织。"
                : !target
                  ? "没有可管理的组织，请联系组织负责人。"
                  : !sources.length
                    ? "暂无可调配成员，请先添加可管理的独立 Bot。"
                    : "请重新选择成员。"}
              <Link className="text-link" to="/w/org/ai-orgs">
                查看组织与成员
              </Link>
            </p>
          )}
          <FieldLabel>目标 AI 组织</FieldLabel>
          <OptionSelect
            aria-label="目标 AI 组织"
            value={target?.id ?? null}
            options={roster.teams
              .filter((t) => t.edit)
              .map((t) => ({ value: t.id, label: t.name }))}
            onValueChange={set}
          />
          <FieldLabel>选择独立 Bot</FieldLabel>
          <OptionSelect
            aria-label="调配 Bot"
            value={bot?.id ?? null}
            options={sources.map((b) => ({ value: b.id, label: botLabel(b) }))}
            onValueChange={choose}
          />
          <p className="text-body-sm text-muted-foreground">
            {bot?.pending
              ? "本空间实例经负责人确认后正式入组。"
              : "负责人确认后关联原 Bot，身份和历史保留。私人会话、记忆、应用和设备授权不随组织关系共享。"}
          </p>
          {mutation.isError && <Notice tone="error">{mutation.error.message}</Notice>}
          <Button
            disabled={!bot || !target || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            提交编入提案
          </Button>
        </FieldGroup>
      )}
    </TorchlingModal>
  );
}

export function AiDirectory() {
  return (
    <>
      <DirectoryPage />
      <BotOverlay />
    </>
  );
}
function useBotLabel(roster: Roster) {
  const { data } = useWorkspace();
  return (b: Roster["bots"][number]) =>
    b.name +
    "　" +
    (roster.teams.find((t) => t.id === b.team)?.name ??
      data.spaces.find((s) => s.id === b.space)?.name ??
      { private: "私人空间", project: "项目空间", public: "企业公共", team: "AI 组织" }[b.kind]);
}
function DirectoryPage() {
  const roster = useRoster();
  const [params] = useSearchParams();
  const selected = params.get("team") ?? params.get("group") ?? "private";
  if (roster.isError)
    return (
      <Notice tone="error">
        {roster.error.message}
        <Button onClick={() => void roster.refetch()}>重试</Button>
      </Notice>
    );
  if (!roster.data) return <p className="p-5">正在读取 Bot…</p>;
  const explicit = params.get("capability-bot") ?? params.get("botId");
  if (explicit !== null) {
    const found = roster.data.bots.find(
      (b) => b.id === explicit && b.edit && !b.pending && !(b.kind === "team" && b.main),
    );
    if (!found)
      return (
        <Notice tone="error">
          指定 Bot 不存在或无权设岗。<Link to="/w/org/ai-orgs">返回 AI 组织</Link>
        </Notice>
      );
    const group = found.team ?? (found.kind === "project" ? "public" : found.kind);
    return (
      <Directory key={JSON.stringify([group, explicit])} selected={group} roster={roster.data} />
    );
  }
  return (
    <Directory
      key={JSON.stringify([selected, params.get("panel") === "transfer"])}
      selected={selected}
      roster={roster.data}
    />
  );
}
function Directory({ selected, roster }: { selected: string; roster: Roster }) {
  const { admin, uid, home: rosterHome, refreshDirectory } = useStudio();
  const client = useQueryClient(),
    library = useLibrary();
  const creation = usePrivateBotCreation();
  const [expanded, fold] = useState(true);
  const [params] = useSearchParams();
  const [action, setAction] = useState<
    "assign" | "dispatch" | "transfer" | "manage" | "archive" | undefined
  >(
    admin && params.get("panel") === "positions"
      ? "assign"
      : params.get("panel") === "transfer" && admin
        ? "transfer"
        : undefined,
  );
  const [template, apply] = useState<Template>();
  const [choosing, setChoosing] = useState(false);
  const [target, setTarget] = useState<string>();
  const [chosen, choose] = useState<string | undefined>(
    params.get("capability-bot") ?? params.get("botId") ?? undefined,
  );
  const [position, pick] = useState<string>();
  const navigate = useNavigate();
  const team = roster.teams.find((t) => t.id === selected);
  const items = (id: string) =>
    roster.bots.filter(
      (b) => b.kind === id || b.team === id || (id === "public" && b.kind === "project"),
    );
  const botLabel = useBotLabel(roster);
  const list = items(selected);
  const bot =
    chosen !== undefined
      ? list.find((b) => b.edit && b.id === chosen)
      : (list.find((b) => b.edit && !b.pending && !(b.main && b.kind === "team")) ??
        list.find((b) => b.edit));
  const options = [
    ...(library.data?.items.filter((t) => !t.archived) ?? []),
    ...(library.data?.platform ?? []),
  ];
  const botTemplates = options.filter((o) => o.family === "bot-templates");
  const roles = options.filter((t) => t.family === "role-templates");
  const role = roles.find((t) => t.id === position);
  const openBot = useOpenBot();
  function add(group: string) {
    setTarget(group);
    setChoosing(true);
  }
  function back() {
    setAction(undefined);
    if (params.get("panel") === "transfer") navigate(groupPath(team?.id), { replace: true });
    void refreshDirectory();
    for (const key of [
      ["org-studio", uid],
      ["torchling", "org-structure", uid],
      ["torchling", "internal-governance", uid],
      ["ai-organizations", uid],
    ])
      void client.invalidateQueries({ queryKey: key });
  }
  if (!team && !["private", "public"].includes(selected))
    return (
      <Notice tone="error">
        无法访问此组织。<Link to="/w/org/ai-orgs">返回 AI 组织</Link>
      </Notice>
    );
  if (team?.edit && admin && action === "transfer")
    return <Transfer team={team} roster={roster} back={back} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto md:flex-row">
      {creation.dialog}
      <nav
        aria-label="独立 Bot 目录"
        className="shrink-0 space-y-3 overflow-y-auto border-e bg-dialog p-4 md:w-[344px]"
      >
        <Branch
          id="private"
          selected={selected}
          name="我的私人 Bot"
          items={items("private")}
          openBot={openBot}
          add={selected === "private" ? undefined : creation.open}
        />
        <Branch
          id="public"
          selected={selected}
          name="企业公共服务 Bot"
          items={items("public")}
          openBot={openBot}
        />
        <Button
          className="w-full justify-start"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => fold(!expanded)}
        >
          {expanded ? "▾" : "▸"} AI 进化组织
        </Button>
        {expanded && (
          <div className="ms-2 border-s ps-1">
            {roster.teams.map((t) => (
              <Branch
                key={t.id}
                id={t.id}
                selected={selected}
                name={t.name}
                items={items(t.id)}
                openBot={openBot}
              />
            ))}
            {admin && (
              <Link className="block p-3 text-link" to="/w/org/ai-org-templates">
                从蓝图创建 AI 组织
              </Link>
            )}
          </div>
        )}
      </nav>
      <div className="min-w-0 shrink-0 space-y-3 p-4 md:flex-1 md:overflow-y-auto xl:p-5">
        <header className="flex flex-wrap items-center gap-3">
          <SectionHeading variant="heading">
            {team?.name ?? (selected === "public" ? "企业公共服务 Bot" : "我的私人 Bot")}
          </SectionHeading>
          <Badge variant="outline">{list.length} 台</Badge>
          {selected === "private" && creation.open && (
            <Button onClick={creation.open}>
              <Plus aria-hidden="true" />
              添加 Bot
            </Button>
          )}
        </header>
        {admin && (
          <>
            {team?.edit && library.data?.writes && (
              <Configuration key={`config-${team.id}`} team={team} />
            )}
            {choosing && (
              <TorchlingModal title="选择 Bot 模板" onClose={() => setChoosing(false)}>
                {!botTemplates.length && <p role="status">暂无可用的 Bot 模板。</p>}
                <div className="flex flex-wrap gap-2">
                  {botTemplates.map((t) => (
                    <Button
                      variant="secondary"
                      key={t.id}
                      onClick={() => {
                        setChoosing(false);
                        apply(t);
                      }}
                    >
                      {t.design.name}
                    </Button>
                  ))}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setChoosing(false)}>
                  取消
                </Button>
              </TorchlingModal>
            )}
            {team && <InternalGovernance key={team.id} teamId={team.id} />}
            {library.isError && (
              <Notice tone="error">
                模板读取失败。<Button onClick={() => void library.refetch()}>重试</Button>
              </Notice>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {selected === "private"
                ? creation.home &&
                  botTemplates.length > 0 && (
                    <Button variant="outline" onClick={() => add(selected)}>
                      从模板添加
                    </Button>
                  )
                : (!team || team.edit) && (
                    <Button disabled={!library.data} onClick={() => add(selected)}>
                      <Plus />
                      添加 Bot
                    </Button>
                  )}
              {(!team || team.edit) && (
                <Button variant="outline" onClick={() => setAction("dispatch")}>
                  编入/调配组织
                </Button>
              )}
              {bot?.edit && (
                <Button variant="outline" onClick={() => setAction("assign")}>
                  设置/变更岗位与职责
                </Button>
              )}
              {team && admin && team.edit && (
                <Button variant="outline" onClick={() => setAction("transfer")}>
                  负责人换任
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => setAction(action === "manage" ? undefined : "manage")}
              >
                {action === "manage" ? "收起组织管理" : team ? "纲领与成员管理" : "新建 AI 组织"}
              </Button>
              {team?.edit && !team.isDefault && (
                <Button variant="outline" onClick={() => setAction("archive")}>
                  归档 AI 组织
                </Button>
              )}
            </div>
            {action === "archive" && team?.edit && !team.isDefault && (
              <ArchiveAiOrgDialog team={team} onClose={() => setAction(undefined)} />
            )}
            {action === "assign" && (
              <Card className="gap-3 p-4">
                <FieldGroup>
                  <FieldLabel>选择 Bot</FieldLabel>
                  <OptionSelect
                    aria-label="选择 Bot"
                    value={bot?.id ?? null}
                    onValueChange={choose}
                    options={list
                      .filter((b) => b.edit && !(b.main && b.kind === "team"))
                      .map((b) => ({ value: b.id, label: botLabel(b) }))}
                  />
                  <FieldLabel>岗位模板</FieldLabel>
                  <OptionSelect
                    aria-label="岗位模板"
                    value={role?.id ?? null}
                    onValueChange={pick}
                    options={roles.map((r) => ({ value: r.id, label: r.design.name }))}
                  />
                  {bot?.pending ? (
                    <p>请先在负责人会话确认入组。</p>
                  ) : (
                    <Button disabled={!role || !bot} onClick={() => apply(role)}>
                      微调职责并设岗
                    </Button>
                  )}
                </FieldGroup>
              </Card>
            )}
            {action === "dispatch" && (
              <DispatchBot roster={roster} team={team} selected={bot} close={back} />
            )}
            {action === "manage" && <ManageTeams team={team?.id} />}
            {team && (
              <Link
                className="inline-block text-body-sm text-link"
                to={
                  "/app/" +
                  encodeURIComponent(team.leader) +
                  "?" +
                  new URLSearchParams({ spaceId: team.space })
                }
              >
                进入负责人会话确认提案
              </Link>
            )}
          </>
        )}
        <div className="flex flex-wrap items-stretch gap-3">
          {list.map((b) => (
            <Card className={`min-w-0 grow gap-2 p-4 ${team ? "basis-48" : "basis-64"}`} key={b.id}>
              <div className="flex items-center gap-3">
                <BotAvatar size={40} identity={b.id} color={b.color} />
                <strong className="truncate">{b.name}</strong>
              </div>
              <span className="text-body-sm text-muted-foreground">{roleName(b)}</span>
              {team && b.kind === "team" && (
                <Badge variant="outline" className="self-start">
                  组织私密 · 仅本组可见
                </Badge>
              )}
              <Link
                className="text-link"
                to={botPath(b.id)}
                aria-haspopup="dialog"
                onClick={(event) => {
                  if (
                    event.button ||
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.shiftKey
                  )
                    return;
                  event.preventDefault();
                  openBot(b.id);
                }}
              >
                {admin && b.edit ? "配置 Bot" : "查看公开档案"}
              </Link>
              {admin && (
                <div className="mt-auto border-t pt-2">
                  <BotLifecycle item={b} roster={roster} transfer={() => setAction("transfer")} />
                </div>
              )}
            </Card>
          ))}
        </div>
        {!list.length && (
          <p className="rounded-xl border border-dashed p-5 text-muted-foreground">
            该组暂无可见的独立 Bot。
          </p>
        )}
        {admin && (
          <>
            {team && action !== "manage" && (
              <LinkedBots
                key={`sources-${team.id}`}
                ctx={{ uid, home: rosterHome, team: team.id }}
                space={team.space}
              />
            )}
            {selected === "private" && <ArchivedBots />}
            {selected === "public" && !!roster.retired?.length && (
              <RetiredServices items={roster.retired} />
            )}
            {selected === "public" && (
              <Link to="/w/org/appointments?scope=public" className="text-link">
                公共岗位任命与审批记录
              </Link>
            )}
            {template && (
              <ApplyTemplate
                item={template}
                initialBot={bot?.linked ? `linked/${bot.team}/${bot.id}` : bot?.id}
                initialTarget={target}
                onClose={() => apply(undefined)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
