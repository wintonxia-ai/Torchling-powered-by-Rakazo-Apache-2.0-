import {
  Badge,
  BotAvatar,
  Button,
  Card,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  toast,
} from "@rakazo/ui-web";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@rakazo/ui-web/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web/components/ui/popover";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Pencil, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import type { Directory as WorkspaceDirectory } from "../../../shell-v3/directory";
import { OrgCreator } from "../../../shell-v3/workbench/OrgCreator";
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
import type { EvolutionInitState, Instance, Roster, Team, Template } from "./studio";
import {
  botPath,
  canManageOrgLifecycle,
  groupPath,
  isEvolutionOrg,
  isTeamPaused,
  orgRequest,
  roleName,
  useLibrary,
  useRoster,
  useStudio,
} from "./studio";
import { useStructure } from "./useStructure";

export function ManageTeams({
  team,
  blank,
  onDismiss,
}: {
  team?: string;
  blank?: boolean;
  onDismiss?: () => void;
}) {
  const { admin, refreshDirectory } = useStudio(),
    navigate = useNavigate();
  const client = useQueryClient();
  if (!admin) return null;
  return (
    <AiOrganizations
      surface="embedded"
      blank={blank}
      onDismiss={onDismiss}
      readOnly={false}
      privateTeams={!admin}
      teamId={team}
      refreshSpaces={refreshDirectory}
      onCreated={(id) => {
        onDismiss?.();
        void client.invalidateQueries({ queryKey: ["org-studio"] });
        navigate(groupPath(id));
      }}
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
  paused,
}: {
  id: string;
  name: string;
  items: Instance[];
  selected: string;
  openBot: (id: string) => void;
  paused?: boolean;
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
          title={name}
          to={path}
        >
          <span
            className="line-clamp-2 min-w-0 flex-1 break-words text-start leading-snug"
            title={name}
          >
            {name}
          </span>
          {paused && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
              已暂停
            </span>
          )}
          <Badge className="shrink-0" variant="outline">
            {items.length}
          </Badge>
        </Link>
      </div>
      {expanded && (
        <div className="ms-4 border-s ps-2">
          {items.map((b) => {
            const roleLabel =
              b.main && !b.pending ? (b.kind === "private" ? "主 Bot" : "负责人") : roleName(b);
            return (
              <Button
                key={b.id}
                variant="ghost"
                title={`${b.name}　${roleName(b)}`}
                className="h-auto min-h-9 w-full items-start justify-start gap-2 whitespace-normal px-1.5 py-1.5"
                onClick={() => openBot(b.id)}
              >
                <span className="mt-0.5 shrink-0">
                  <BotAvatar size={22} identity={b.id} color={b.color} avatarSet={b.avatarSet} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-start">
                  <span
                    className="line-clamp-2 w-full break-words text-body-sm leading-snug"
                    title={b.name}
                  >
                    {b.name}
                  </span>
                  <span
                    className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground"
                    title={roleName(b)}
                  >
                    {roleLabel}
                  </span>
                </span>
              </Button>
            );
          })}
          {!items.length && <p className="p-2 text-body-sm text-muted-foreground">暂无可见 Bot</p>}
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
  const bot = source === undefined ? sources[0] : sources.find((b) => b.id === source);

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
  const [archiveHold, setArchiveHold] = useState(false);
  const heldKey = useRef<string | undefined>(undefined);
  const selectedKey = JSON.stringify([selected, params.get("panel") === "transfer"]);
  if (!archiveHold) heldKey.current = undefined;
  else if (!heldKey.current) heldKey.current = selectedKey;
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
      key={heldKey.current ?? selectedKey}
      selected={selected}
      roster={roster.data}
      onArchiveHold={setArchiveHold}
    />
  );
}
function RenameOrganization({ team, close }: { team: Team; close: () => void }) {
  const { uid, home } = useStudio();
  const client = useQueryClient();
  const [original] = useState(team);
  const [draft, setDraft] = useState(original.name);
  const name = draft.trim();
  const size = Array.from(name).length;
  const valid = size > 0 && size <= 60 && !name.includes("\0") && name !== original.name;
  const rosterKey = ["org-studio", uid, home, "roster"];
  const directoryKey = ["torchling", "directory", uid];
  const save = useMutation({
    mutationFn: () =>
      orgRequest<Pick<Team, "name" | "id" | "revision"> & { spaceId: string }>(
        "ai-organizations",
        original.space,
        {
          action: "rename",
          id: original.id,
          expectedRevision: original.revision,
          name,
        },
      ),
    onError: () => client.invalidateQueries({ queryKey: rosterKey }),
    onSuccess: async (updated) => {
      await Promise.all(
        [rosterKey, directoryKey].map((queryKey) =>
          client.cancelQueries({ queryKey, exact: true }),
        ),
      );
      client.setQueryData<Roster>(
        rosterKey,
        (data) =>
          data && {
            ...data,
            teams: data.teams.map((t) =>
              t.id === updated.id && t.revision <= updated.revision
                ? { ...t, name: updated.name, revision: updated.revision }
                : t,
            ),
          },
      );
      client.setQueryData<WorkspaceDirectory>(
        directoryKey,
        (data) =>
          data && {
            ...data,
            spaces: data.spaces.map((s) =>
              s.id === updated.spaceId ? { ...s, name: updated.name } : s,
            ),
          },
      );
      for (const queryKey of [
        directoryKey,
        ["torchling", "workbench", uid],
        ["org-studio", uid],
        ["torchling", "org-structure", uid],
        ["ai-organizations", uid],
        ["torchling", "internal-governance", uid],
      ])
        void client.invalidateQueries({ queryKey });
      close();
      toast.success("已修改组织名称");
    },
  });
  return (
    <TorchlingModal
      title="修改组织名称"
      size="sm"
      busy={save.isPending}
      onClose={close}
      footer={
        <>
          <Button variant="outline" disabled={save.isPending} onClick={close}>
            取消
          </Button>
          <Button type="submit" form="rename-organization" disabled={!valid || save.isPending}>
            {save.isPending ? "正在保存…" : "保存"}
          </Button>
        </>
      }
    >
      <form
        id="rename-organization"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !save.isPending) save.mutate();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="team-name">组织名称（最多 60 个字符）</FieldLabel>
            <Input
              id="team-name"
              value={draft}
              disabled={save.isPending}
              onChange={(event) => setDraft(event.target.value)}
            />
          </Field>
          {size > 60 && <Notice tone="error">请将组织名称缩短至 60 个字符以内。</Notice>}
          {save.error && <Notice tone="error">{save.error.message}</Notice>}
        </FieldGroup>
      </form>
    </TorchlingModal>
  );
}

function EvolutionRebuild() {
  const { home, uid, refreshDirectory } = useStudio();
  const client = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const rebuild = useMutation({
    mutationFn: () =>
      orgRequest<{ teamId: string; spaceId: string; evolutionInitState: "active" }>(
        "ai-organizations",
        home,
        { action: "rebuild_evolution", requestId },
      ),
    onSuccess: async () => {
      toast.success("已重新建立我的 AI 进化组织");
      await refreshDirectory();
      await Promise.all(
        [
          ["org-studio", uid],
          ["ai-organizations", uid],
          ["torchling", "directory", uid],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  return (
    <div className="rounded-xl bg-muted/60 px-4 py-4">
      <p className="text-body-sm text-muted-foreground">
        我的 AI 进化组织已解散，系统不会自动重建。
      </p>
      <Button className="mt-3" disabled={rebuild.isPending} onClick={() => rebuild.mutate()}>
        {rebuild.isPending ? "正在重新建立…" : "重新建立我的 AI 进化组织"}
      </Button>
      {rebuild.error && (
        <div className="mt-3">
          <Notice tone="error">{rebuild.error.message}</Notice>
        </div>
      )}
    </div>
  );
}

function Directory({
  selected,
  roster,
  onArchiveHold,
}: {
  selected: string;
  roster: Roster;
  onArchiveHold?: (hold: boolean) => void;
}) {
  const { admin, uid, home: rosterHome, refreshDirectory } = useStudio();
  const client = useQueryClient(),
    library = useLibrary();
  const creation = usePrivateBotCreation();
  const [expanded, fold] = useState(true);
  const [params] = useSearchParams();
  const [action, setAction] = useState<
    | "rename"
    | "assign"
    | "dispatch"
    | "transfer"
    | "manage"
    | "archive"
    | "create"
    | "tools"
    | undefined
  >(
    admin && params.get("panel") === "positions"
      ? "assign"
      : params.get("panel") === "transfer" && admin
        ? "transfer"
        : undefined,
  );
  const [archiveTeam, setArchiveTeam] = useState<Team>();
  useEffect(() => {
    onArchiveHold?.(action === "archive");
    return () => onArchiveHold?.(false);
  }, [action, onArchiveHold]);
  const [template, apply] = useState<Template>();
  const [choosing, setChoosing] = useState(false);
  const [target, setTarget] = useState<string>();
  const [chosen, choose] = useState<string | undefined>(
    params.get("capability-bot") ?? params.get("botId") ?? undefined,
  );
  const [position, pick] = useState<string>();
  const navigate = useNavigate();
  const team = roster.teams.find((t) => t.id === selected);
  const canLifecycle = canManageOrgLifecycle(team);
  const pause = useMutation({
    mutationFn: async (action: "pause" | "resume") => {
      if (!team) throw Error("请先选择组织。");
      return orgRequest<{
        id: string;
        revision: number;
        pausedAt: string | null;
        evolutionInitState?: EvolutionInitState;
      }>("ai-organizations", team.space, { action, id: team.id, expectedRevision: team.revision });
    },
    onSuccess: async (updated, action) => {
      toast.success(action === "pause" ? "已暂停组织" : "已恢复组织运行");
      client.setQueryData<Roster>(["org-studio", uid, rosterHome, "roster"], (data) =>
        data
          ? {
              ...data,
              evolutionInitState:
                updated.evolutionInitState ??
                (team && isEvolutionOrg(team)
                  ? action === "pause"
                    ? "paused"
                    : "active"
                  : data.evolutionInitState),
              teams: data.teams.map((item) =>
                item.id === updated.id
                  ? { ...item, pausedAt: updated.pausedAt ?? null, revision: updated.revision }
                  : item,
              ),
            }
          : data,
      );
      await refreshDirectory();
      await Promise.all(
        [
          ["org-studio", uid],
          ["ai-organizations", uid],
          ["torchling", "directory", uid],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const items = (id: string) =>
    roster.bots.filter(
      (b) => b.kind === id || b.team === id || (id === "public" && b.kind === "project"),
    );
  const main = items("private").find(
    (b) => b.main && b.space === rosterHome && !b.pending && !b.linked,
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
  const dissolved =
    roster.evolutionInitState === "dissolved" && !roster.teams.some((item) => isEvolutionOrg(item));
  if (!team && !["private", "public"].includes(selected) && action !== "archive")
    return (
      <Notice tone="error">
        无法访问此组织。<Link to="/w/org/ai-orgs">返回 AI 组织</Link>
      </Notice>
    );
  if (team?.edit && admin && action === "transfer")
    return <Transfer team={team} roster={roster} back={back} />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto md:flex-row">
      {creation.dialog}
      <nav
        aria-label="独立 Bot 目录"
        className="w-full min-w-0 shrink-0 space-y-2 border-b bg-dialog p-3 md:w-[300px] md:overflow-y-auto md:border-e md:border-b-0 lg:w-[320px] xl:w-[340px]"
      >
        <Branch
          id="private"
          selected={selected}
          name="我的私人 Bot"
          items={items("private")}
          openBot={openBot}
        />
        <Branch
          id="public"
          selected={selected}
          name="企业公共服务 Bot"
          items={items("public")}
          openBot={openBot}
        />
        <div className="flex items-center justify-between gap-1">
          <Button
            size="sm"
            className="min-w-0 px-1"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => fold(!expanded)}
          >
            {expanded ? "▾" : "▸"} 我的 AI 组织
          </Button>
          {admin && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button size="xs" variant="outline">
                    <Plus />
                    新建 AI 组织
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setAction("create")}>空白新建</DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate("/w/org/ai-org-templates")}>
                  从模板创建
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {expanded && (
          <div className="ms-2 border-s ps-1">
            {main && (
              <OrgCreator
                botId={main.id}
                openChat={() => navigate(`/w/workbench/${encodeURIComponent(main.id)}`)}
              />
            )}
            {roster.teams.map((t) => (
              <Branch
                key={t.id}
                id={t.id}
                selected={selected}
                name={t.name}
                items={items(t.id)}
                openBot={openBot}
                paused={isTeamPaused(t)}
              />
            ))}
          </div>
        )}
      </nav>
      <div className="min-w-0 shrink-0 space-y-3 p-4 md:flex-1 md:overflow-y-auto xl:p-5">
        <header className="flex min-w-0 items-center gap-1 sm:gap-2">
          <div className="me-auto flex min-w-0 items-center gap-2">
            <SectionHeading className="truncate" variant="heading">
              {team?.name ??
                (selected === "public" ? (
                  <>
                    <span className="sm:hidden">公共服务</span>
                    <span className="hidden sm:inline">企业公共服务 Bot</span>
                  </>
                ) : (
                  "我的私人 Bot"
                ))}
            </SectionHeading>
            {team && isTeamPaused(team) && (
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                已暂停
              </span>
            )}
          </div>
          {team?.edit && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="修改组织名称"
              title="修改组织名称"
              onClick={() => setAction("rename")}
            >
              <Pencil />
            </Button>
          )}
          {selected === "private" && creation.open && (
            <Button size="sm" onClick={creation.open}>
              <Plus />
              添加 Bot
            </Button>
          )}
          {selected === "public" && (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link to="/w/org/appointments?scope=public" />}
            >
              公共 AI 岗位申请
            </Button>
          )}
          {admin && (
            <>
              {selected === "private"
                ? creation.home &&
                  botTemplates.length > 0 && (
                    <Button variant="outline" size="sm" onClick={() => add(selected)}>
                      从模板添加
                    </Button>
                  )
                : (!team || team.edit) && (
                    <Button
                      size="sm"
                      aria-label="添加 Bot"
                      disabled={!library.data}
                      onClick={() => add(selected)}
                    >
                      <Plus />
                      <span className="hidden sm:inline">添加 Bot</span>
                    </Button>
                  )}
              {team && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAction(action === "manage" ? undefined : "manage")}
                >
                  {action === "manage" ? "收起管理" : "组织管理"}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button size="icon-sm" variant="ghost" aria-label="更多分组操作">
                      <Ellipsis />
                    </Button>
                  }
                />
                <DropdownMenuContent className="w-48" align="end">
                  {team?.edit && (
                    <DropdownMenuItem onClick={() => setAction("transfer")}>
                      负责人换任
                    </DropdownMenuItem>
                  )}
                  {team && (
                    <DropdownMenuItem
                      onClick={() =>
                        navigate(
                          "/app/" +
                            encodeURIComponent(team.leader) +
                            "?" +
                            new URLSearchParams({ spaceId: team.space }),
                        )
                      }
                    >
                      进入负责人会话
                    </DropdownMenuItem>
                  )}
                  {selected === "public" && (
                    <DropdownMenuItem onClick={() => navigate("/w/org/appointments?scope=public")}>
                      任命与审批记录
                    </DropdownMenuItem>
                  )}
                  {(selected !== "public" || !!roster.retired?.length) && (
                    <DropdownMenuItem
                      onClick={() => setAction(action === "tools" ? undefined : "tools")}
                    >
                      {action === "tools"
                        ? "收起"
                        : team
                          ? "组织流程与配置"
                          : selected === "private"
                            ? "归档记录"
                            : "已卸任服务"}
                    </DropdownMenuItem>
                  )}
                  {canLifecycle && (
                    <DropdownMenuItem
                      disabled={pause.isPending}
                      onClick={() => pause.mutate(isTeamPaused(team!) ? "resume" : "pause")}
                    >
                      {isTeamPaused(team!) ? "恢复运行" : "暂停组织"}
                    </DropdownMenuItem>
                  )}
                  {canLifecycle && (
                    <DropdownMenuItem
                      onClick={() => {
                        setArchiveTeam(team);
                        setAction("archive");
                      }}
                    >
                      解散 AI 组织
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
          {!admin && canLifecycle && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button size="icon-sm" variant="ghost" aria-label="更多分组操作">
                    <Ellipsis />
                  </Button>
                }
              />
              <DropdownMenuContent className="w-48" align="end">
                <DropdownMenuItem
                  disabled={pause.isPending}
                  onClick={() => pause.mutate(isTeamPaused(team!) ? "resume" : "pause")}
                >
                  {isTeamPaused(team!) ? "恢复运行" : "暂停组织"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    setArchiveTeam(team);
                    setAction("archive");
                  }}
                >
                  解散 AI 组织
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>
        {action === "rename" && team?.edit && (
          <RenameOrganization key={team.id} team={team} close={() => setAction(undefined)} />
        )}
        {admin && (
          <>
            {action === "create" && (
              <TorchlingModal size="lg" title="空白新建 AI 组织" onClose={back}>
                <ManageTeams blank onDismiss={back} />
              </TorchlingModal>
            )}
            {action === "tools" && team?.edit && library.data?.writes && (
              <Configuration key={team.id} team={team} />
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
            {action === "tools" && team && <InternalGovernance key={team.id} teamId={team.id} />}
            {library.isError && (
              <Notice tone="error">
                模板读取失败。<Button onClick={() => void library.refetch()}>重试</Button>
              </Notice>
            )}
            {action === "assign" && !template && (
              <TorchlingModal title="设置岗位与职责" onClose={back}>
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
                    <Button
                      disabled={!role || !bot}
                      onClick={() => {
                        setAction(undefined);
                        apply(role);
                      }}
                    >
                      微调职责并设岗
                    </Button>
                  )}
                </FieldGroup>
              </TorchlingModal>
            )}
            {action === "dispatch" && (
              <DispatchBot roster={roster} team={team} selected={bot} close={back} />
            )}
            {action === "manage" && <ManageTeams team={team?.id} />}
          </>
        )}
        {action === "archive" && archiveTeam && (admin || canManageOrgLifecycle(archiveTeam)) && (
          <ArchiveAiOrgDialog
            key={`${archiveTeam.space}:${archiveTeam.id}`}
            team={archiveTeam}
            onClose={() => {
              setArchiveTeam(undefined);
              setAction(undefined);
            }}
          />
        )}
        {dissolved && selected !== "public" && <EvolutionRebuild key={`${uid}:${rosterHome}`} />}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {list.map((b) => (
            <Card className="min-w-0 gap-2 p-4" key={b.id}>
              <div className="flex items-center gap-3">
                <BotAvatar size={40} identity={b.id} color={b.color} avatarSet={b.avatarSet} />
                <strong className="me-auto min-w-0 truncate">{b.name}</strong>
                {admin && b.edit && (
                  <BotActions
                    item={b}
                    roster={roster}
                    act={(next) => {
                      choose(b.id);
                      pick(undefined);
                      setTarget(undefined);
                      setAction(next);
                    }}
                  />
                )}
              </div>
              <span className="max-w-full self-start rounded-full bg-muted px-2 py-1 text-caption text-muted-foreground [overflow-wrap:anywhere]">
                {roleName(b)}
              </span>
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
                {b.edit ? "配置 Bot" : "查看公开档案"}
              </Link>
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
            {action === "tools" && selected === "private" && <ArchivedBots />}
            {action === "tools" && selected === "public" && !!roster.retired?.length && (
              <RetiredServices items={roster.retired} />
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

function BotActions({
  item,
  roster,
  act,
}: {
  item: Instance;
  roster: Roster;
  act: (action: "assign" | "dispatch" | "transfer") => void;
}) {
  const [open, set] = useState(false);
  const dispatch = item.pending
    ? roster.teams.some((t) => t.id === item.team && t.edit)
    : item.kind === "private" &&
      !item.main &&
      !roster.bots.some((b) => b.linked && b.id === item.id) &&
      roster.teams.some((t) => t.edit);
  function choose(action: Parameters<typeof act>[0]) {
    set(false);
    act(action);
  }
  return (
    <Popover open={open} onOpenChange={set}>
      <PopoverTrigger
        render={
          <Button size="icon-sm" aria-label={`${item.name}的更多操作`} variant="ghost">
            <Ellipsis />
          </Button>
        }
      />
      <PopoverContent className="max-w-full gap-1" align="end" aria-label={`${item.name}的操作`}>
        {!item.pending && !(item.main && item.kind === "team") && (
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => choose("assign")}
          >
            设置/变更岗位与职责
          </Button>
        )}
        {dispatch && (
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => choose("dispatch")}
          >
            编入/调配组织
          </Button>
        )}
        <BotLifecycle
          item={item}
          roster={roster}
          transfer={() => choose("transfer")}
          done={() => set(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
