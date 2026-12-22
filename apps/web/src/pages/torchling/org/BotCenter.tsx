import { Badge, BotAvatar, Button, Card } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext, useEffect, useLayoutEffect, useState } from "react";
import type { Location } from "react-router-dom";
import {
  Route,
  Routes,
  resolvePath,
  UNSAFE_NavigationContext,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { spaceQueries } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { useWorkspace, workingSpaces } from "../../../shell-v3/workspace-context";
import { EnterpriseProfile } from "../../role-workbench/enterprise-profile";
import { RoleWorkbenchPanel, tabs } from "../../role-workbench/role-workbench-panel";
import { BotSpecs } from "../../shell/chat/BotSpecs";
import { PublicLedger } from "../ledger/PublicLedger";
import { PassportSlot } from "../torchlink/slots";
import { BotFooter } from "./BotLifecycle";
import type { Instance } from "./studio";
import {
  botPath,
  groupPath,
  roleName,
  StudioAccessDenied,
  studio,
  useRoster,
  useStudio,
} from "./studio";

// Organization keys its entire subtree by the matched bot and active space.
// Give BrowserRouter a complete masked Location so only the address changes.
export function useOpenBot() {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const location = useLocation();
  return (id: string) => {
    const next: Location = {
      ...location,
      key: crypto.randomUUID(),
      state: { fromAiDirectory: true },
      mask: resolvePath(botPath(id)),
    };
    navigator.push(next);
  };
}

// Unmasked bookmarks and links from other modules enter through the shell's detail route.
export function BotCenter({ id }: { id: string }) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const location = useLocation();
  const roster = useRoster();
  const bot = roster.data?.bots.find((b) => b.id === id && !b.linked);
  const background = bot
    ? groupPath(bot.team, bot.kind === "project" ? "public" : bot.kind)
    : "/w/org/ai-orgs";
  useLayoutEffect(() => {
    if (roster.isPending) return;
    const { pathname, search, hash } = location;
    const next: Location = {
      ...resolvePath(background),
      key: location.key,
      state: null,
      mask: { pathname, search, hash },
    };
    navigator.replace(next);
  }, [background, location, navigator, roster.isPending]);
  return (
    <p role="status" className="p-5">
      正在读取 Bot…
    </p>
  );
}

export function BotOverlay() {
  useRefreshProfiles();
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const location = useLocation();
  const navigate = useNavigate();
  const { mask, pathname, search, hash } = location;
  if (!mask) return null;
  function close() {
    if (location.state?.fromAiDirectory) navigate(-1);
    else navigate({ pathname, search, hash }, { replace: true });
  }
  function changePanel(params: URLSearchParams) {
    const next: Location = {
      ...location,
      mask: resolvePath({ ...mask, search: params.toString() }),
    };
    navigator.replace(next);
  }
  return (
    <Routes location={mask}>
      <Route path="*" element={<BotDialog close={close} changePanel={changePanel} />} />
    </Routes>
  );
}

// Existing editors publish successful saves through directory refreshes or position cache writes.
// Keep listening in the directory so a late save can still update the tree after dismissal.
function useRefreshProfiles() {
  const client = useQueryClient();
  const { uid, home } = useStudio();
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        const [topic, name, user] = event.query.queryKey;
        if (topic !== "torchling" || user !== uid) return;
        if (name !== "directory" && name !== "position-settings" && name !== "positions/enterprise")
          return;
        if (!event.action.manual && event.query.state.dataUpdateCount < 2) return;
        for (const name of ["roster", "instance"])
          void client.invalidateQueries({ queryKey: ["org-studio", uid, home, name] });
      }),
    [client, uid, home],
  );
}

type DialogProps = { close: () => void; changePanel: (params: URLSearchParams) => void };

function BotDialog({ close, changePanel }: DialogProps) {
  const id = useMatch("/w/org/ai-orgs/bots/:botId")?.params.botId;
  if (!id) return null;
  return <BotDetails key={id} id={id} close={close} changePanel={changePanel} />;
}

function InstancePortrait({ item }: { item: Instance }) {
  const { uid } = useStudio();
  // Observe the same approved instance query as the editor without initiating a request.
  const bots = useQuery({
    ...spaceQueries(uid, item.space).bots.list.queryOptions(),
    enabled: false,
    gcTime: 0,
  });
  const bot =
    item.edit && !bots.isError
      ? bots.data?.find((b) => b.id === item.id && b.spaceId === item.space)
      : undefined;
  return (
    <BotAvatar
      size={44}
      identity={item.id}
      color={bot?.color ?? item.color}
      avatarSet={bot?.avatarSet}
    />
  );
}

function BotDetails({ id, close, changePanel }: DialogProps & { id: string }) {
  const { uid, home, admin } = useStudio();
  const { data } = useWorkspace();
  const [params] = useSearchParams();
  const query = useQuery({
    queryKey: ["org-studio", uid, home, "instance", id, admin],
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: ({ signal }) => studio<Instance>(home, { action: "detail", bot: id }, signal),
  });
  const item =
    query.isFetchedAfterMount && !query.isError && query.data?.id === id ? query.data : undefined;
  const space = workingSpaces(data).find((s) => s.id === item?.space);
  const denied = !item || (item.edit && item.kind !== "public" && !space);
  if (denied)
    return (
      <TorchlingModal
        title="Bot 配置"
        size="lg"
        layout="settings"
        closeLabel="关闭 Bot 配置"
        onClose={close}
      >
        <div className="p-5">
          {query.isFetching && !query.isFetchedAfterMount ? (
            <p role="status">正在核验实例权限…</p>
          ) : (
            <Notice tone="error">
              {query.error instanceof StudioAccessDenied
                ? "403　当前账号无权查看此 Bot。"
                : query.isError
                  ? "网络或请求异常，暂时无法读取 Bot 详情。"
                  : "指定 Bot 不存在或已不在当前空间。"}
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                重试
              </Button>
            </Notice>
          )}
        </div>
      </TorchlingModal>
    );
  const group =
    item.kind === "private"
      ? "我的私人 Bot"
      : item.kind === "public"
        ? "企业公共服务 Bot"
        : space?.name;
  const scoped = item.kind === "project" || item.kind === "public";
  const specs = scoped && params.get("panel") === "specs";
  const next = new URLSearchParams(params);
  next.delete("spec");
  if (specs) next.delete("panel");
  else next.set("panel", "specs");
  const initial = tabs.find((t) => t.id === params.get("panel"))?.id ?? "persona";
  return (
    <TorchlingModal
      size="lg"
      layout="settings"
      closeLabel="关闭 Bot 配置"
      onClose={close}
      icon={<InstancePortrait item={item} />}
      title={item.name}
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          {group}
          <Badge variant="outline">{roleName(item)}</Badge>
        </span>
      }
      actions={
        scoped && (
          <Button variant="outline" size="sm" onClick={() => changePanel(next)}>
            {specs ? "返回八项档案" : "规范接口"}
          </Button>
        )
      }
      footer={<BotFooter item={item} />}
    >
      <div
        key={[uid, id, item.space, item.edit, admin].join("/")}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain gap-4 bg-muted/30 p-3 md:p-5 [&>section]:rounded-2xl [&>section]:bg-card [&_label[for=capability-bot]]:hidden [&_label[for=capability-bot]+div]:hidden"
      >
        {!specs && item.kind === "public" && <PublicLedger ctx={{ uid, home, bot: id }} profile />}
        {specs ? (
          <BotSpecs
            key={JSON.stringify([uid, id, item.space, params.get("spec")])}
            space={item.kind === "public" ? home : item.space}
            initialSpec={params.get("spec") ?? undefined}
            url={`/api/v1/torchling/company-bots/${encodeURIComponent(id)}/private-chat/specs`}
          />
        ) : !admin || !item.edit ? (
          <Summary item={item} initial={initial} />
        ) : item.kind === "public" ? (
          <EnterpriseProfile botId={id} initial={initial} />
        ) : (
          <SpaceRpcProvider spaceId={item.space}>
            <EditableProfile key={initial} item={item} initial={initial} />
          </SpaceRpcProvider>
        )}
      </div>
    </TorchlingModal>
  );
}

function EditableProfile({
  item,
  initial,
}: {
  item: Instance;
  initial: (typeof tabs)[number]["id"];
}) {
  const { uid, admin, refreshDirectory } = useStudio();
  const { data } = useWorkspace();
  const bots = useQuery({
    ...spaceQueries(uid, item.space).bots.list.queryOptions(),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const current = bots.data?.find((b) => b.id === item.id && b.spaceId === item.space);
  if (bots.isPending || (!bots.isFetchedAfterMount && bots.isFetching))
    return (
      <p role="status" className="p-5">
        正在读取实例配置…
      </p>
    );
  if (
    bots.isError ||
    !current ||
    (item.kind === "private" && !data.bots.some((b) => b.id === item.id))
  )
    return (
      <Notice tone="error">
        {bots.isError ? "读取 Bot 配置失败，请检查网络与访问权限。" : "指定 Bot 已不在当前空间。"}
        <Button size="sm" variant="outline" onClick={() => void bots.refetch()}>
          重试
        </Button>
      </Notice>
    );
  return (
    <RoleWorkbenchPanel
      bots={[current]}
      canEditPassport={item.edit}
      botId={item.id}
      team={item.kind === "team"}
      positionKind={item.kind}
      projectProfile={item.projectProfile}
      admin={admin}
      initial={initial}
      onSelectBot={() => {}}
      refresh={refreshDirectory}
    />
  );
}
function Summary({ item, initial }: { item: Instance; initial: string }) {
  const { uid, home } = useStudio();
  const [active, choose] = useState(initial);
  return (
    <Card className="gap-5 rounded-2xl p-4 md:p-6">
      <nav aria-label="岗位工作台导航" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Button
            key={t.id}
            aria-pressed={active === t.id}
            variant={active === t.id ? "secondary" : "ghost"}
            onClick={() => choose(t.id)}
          >
            {t.title}
          </Button>
        ))}
      </nav>
      <p>仅可查看档案摘要</p>
      <p>
        {active === "positions"
          ? roleName(item)
          : active === "persona" || active === "card"
            ? item.name
            : "此项配置仅对获授权的管理者可见。"}
      </p>
      {active === "card" && (
        <PassportSlot
          uid={uid}
          spaceId={item.kind === "public" ? home : item.space}
          botId={item.id}
          canEdit={false}
        />
      )}
    </Card>
  );
}
