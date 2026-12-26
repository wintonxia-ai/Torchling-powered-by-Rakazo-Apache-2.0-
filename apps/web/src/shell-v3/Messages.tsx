import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { BotAvatarSet } from "@rakazo/contracts";
import { Badge, BotAvatar, Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellOff,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  PanelRight,
  Pin,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { TorchlingModal } from "../components/TorchlingModal";
import { useSave } from "../lib/query/query";
import { withSpaceHeaders } from "../lib/query/rpc";
import { useEventListener } from "../lib/use-event-listener";
import { MemberAvatar } from "../pages/settings/MemberAvatar";
import type { PublicGuide } from "../pages/shell/chat/PublicBotGuide";
import type { ConversationEntry, MessageFilter } from "../pages/torchling/bot-entries";
import { ConversationPanel, useConversationPanel } from "../pages/torchling/ConversationPanel";
import { Dialogue } from "../pages/torchling/Dialogue";
import { useContentSearch } from "../pages/torchling/DialogueSearch";
import { DialogueDetails } from "../pages/torchling/dialogue-files";
import { GroupApiError, listInboxGroups, setActiveSpaceId } from "../pages/torchling/groups/api";
import { CreateGroupDialog, GroupsPane, InvitationRow } from "../pages/torchling/groups/GroupsPane";
import {
  parseLiveMeetingCard,
  useLiveMeetingsEnabled,
} from "../pages/torchling/live-meetings/client";
import {
  GroupLiveMeetingButton,
  GroupMeetingCard,
} from "../pages/torchling/live-meetings/GroupMeetingCard";
import { ThreadMeetingCard } from "../pages/torchling/meetings/MeetingPreFlightCard";
import { ReviewConversations, useReviewBots } from "../pages/torchling/ReviewConversations";
import { useLiveRefresh } from "../stage-a/live/transport";
import { ConversationRow } from "./ConversationRow";
import type { Space } from "./directory";
import { SpaceSwitcher } from "./Embedded";
import { useKeepAliveActive, useKeepAliveRouteSnapshot } from "./KeepAliveHost";
import { authorizedList, keepScopedData } from "./navigation-cache";
import { ServiceChat } from "./ServiceChat";
import { historyReason, useAccountHistory, useServiceStatus } from "./service-status";
import { Divider, directoryStyle, PaneLayout } from "./workbench/columns";
import { CompanionDirectory, CompanionSession } from "./workbench/companion-session";
import { WorkbenchDocPaneProvider } from "./workbench/doc-pane-context";
import { ServiceContext } from "./workbench/insight-panels";
import { PublicBotServiceSummary } from "./workbench/public-bot-details";
import { useServicePreviews } from "./workbench/service-previews";
import type { Person, PublicBot } from "./workspace-context";
import { useWorkspace } from "./workspace-context";

const filters = [
  ["all", "全部"],
  ["human", "同事"],
  ["bot", "公共/项目 Bot"],
  ["group", "群"],
] as const;
type Preference = { kind: string; target: string; pinned: boolean; muted: boolean };
export type Contact = Person & {
  retired?: boolean;
  readOnlyReason?: "retired" | "suspended" | "revoked";
  hasHistory?: boolean;
  muted?: boolean;
  kind: ConversationEntry["audience"];
  projectId?: string;
  groupId?: string;
  spaceId?: string;
  color?: string;
  avatarSet?: BotAvatarSet;
};
const contactKey = (item: Contact) => `${item.kind}:${item.id}`;
const keyOf = { human: "person", bot: "bot", group: "group" };
const groupHint = "暂无可用的协作空间，加入企业共享空间或项目后可使用群聊";

// Decorate only the rendered row. A directory label is not a message or a chat target.
function directoryRow(person: Contact, picker = false): Contact {
  const bot = person.externalBot;
  if (person.kind !== "human" || bot?.identityClass !== "personal_external" || !bot.name.trim())
    return person;
  const label = `对外身份 Bot「${bot.name}」`;
  return {
    ...person,
    summary: !picker && person.summary ? `${person.summary} ｜ ${label}` : label,
  };
}

// The workspace search hook inherits the last selected space. Account-only
// searches must never inherit a workbench header or change its selection.
function useAccountSearch(uid: string, query: string, contacts: Contact[]) {
  const slotActive = useKeepAliveActive();
  const [term, update] = useState("");
  const [hidden, hide] = useState(document.hidden);
  useEventListener(document, "visibilitychange", () => hide(document.hidden));
  useTimeout(() => update(query), query === term ? null : 300, query);
  const bots = contacts.filter((c) => c.kind === "bot").map((c) => c.id);
  const enabled = !!term && term === query && !hidden && slotActive;
  const result = useQuery({
    queryKey: ["torchling", "search", uid, null, term, bots],
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      type Hit = { id: string; summary: string; messageId: string; createdAt: string };
      const hits = new Map<string, Hit>();
      const scan = async (bot: string | null) => {
        const path = bot ? `company-bots/${encodeURIComponent(bot)}/private-chat` : "dialogues";
        const response = await fetch(`/api/v1/torchling/${path}?q=${encodeURIComponent(term)}`, {
          headers: withSpaceHeaders(undefined, null),
          cache: "no-store",
          signal,
        });
        if (response.status === 403 || response.status === 404) return;
        if (!response.ok) throw Error("搜索暂不可用");
        const page: { uid: string; items: Hit[] } = await response.json();
        if (page.uid !== uid) throw Error("账号已变化");
        if (bot) {
          if (page.items[0]) hits.set(`bot:${bot}`, page.items[0]);
        } else {
          for (const hit of page.items) hits.set(`human:${hit.id}`, hit);
        }
      };
      let partial = false;
      const targets = [null, ...bots];
      for (let i = 0; i < targets.length; i += 4) {
        signal.throwIfAborted();
        const batch = await Promise.allSettled(targets.slice(i, i + 4).map(scan));
        if (batch.some((item) => item.status === "rejected")) partial = true;
      }
      return { hits, partial };
    },
  });
  const data = enabled && !result.isFetching && !result.isError ? result.data : undefined;
  return {
    hits: data?.hits,
    loading: !!query && (query !== term || result.isFetching),
    partial: enabled && (result.isError || data?.partial),
  };
}

// Directory membership is scoped to the signed-in enterprise. Never use a URL,
// a remembered space or the private address book as a group directory.
export function groupSpace(spaces: readonly Space[], active: string | null) {
  const current = spaces.find((s) => s.id === active);
  if (active && !current) return null;
  if (current && ["project", "shared"].includes(current.kind)) return current.id;
  if (current && current.kind !== "private") return null;
  const shared = spaces.filter((s) => s.kind === "shared" && s.id);
  return shared.length === 1 ? shared[0]!.id : null;
}

export function Messages() {
  const slotActive = useKeepAliveActive();
  const snapshot = useKeepAliveRouteSnapshot();
  const { data, activeSpaceId: liveWorkspaceId, messageSpaces, legacyAiOrgGroup } = useWorkspace();
  const workspaceId = slotActive ? liveWorkspaceId : snapshot.activeSpaceId;
  // A member's shared group route does not authorize unrelated space RPCs.
  const boundSpace = data.spaces.find((s) => s.id === workspaceId);
  const activeSpaceId = boundSpace?.kind === "shared" && !boundSpace.manager ? null : workspaceId;
  const meetingsEnabled = useLiveMeetingsEnabled(activeSpaceId ?? "");
  const { uid } = data;
  const client = useQueryClient();
  const [liveParams, setLive] = useSearchParams();
  const params = slotActive ? liveParams : snapshot.params;
  const set: typeof setLive = (next, opts) => {
    if (slotActive) setLive(next, opts);
  };
  const [filter, choose] = useState<MessageFilter>(params.has("project") ? "bot" : "all");
  const [query, search] = useState("");
  const [expanded, expand] = useState(false);
  const panel = useConversationPanel();
  const review = params.get("review");
  const catalog = useReviewBots(uid, data.canReviewBots === true ? activeSpaceId : null);

  const reviewing = review !== null;
  const back = () => set(activeSpaceId ? { spaceId: activeSpaceId } : {});
  const preference = useSave<{
    target: string;
    kind: string;
    field: "pinned" | "muted";
    value: boolean;
  }>({
    save: async (input) => {
      const response = await fetch("/api/v1/torchling/dialogues/settings/save", {
        method: "POST",
        headers: withSpaceHeaders({ "content-type": "application/json" }, activeSpaceId),
        body: JSON.stringify(input),
      });
      if (!response.ok) throw Error("无法保存会话设置");
    },
    stale: [["torchling", "recent", uid]],
    failed: "会话设置未保存",
  });
  const [start, compose] = useState(false);
  const [draft, setDraft] = useState<"private" | "project" | { createSpaceId: string } | null>(
    null,
  );
  const scope = JSON.stringify([uid, workspaceId, params.get("spaceId")]);
  const liveDraft = useRef(draft);
  const availableProjects = data.spaces.filter((s) => s.kind === "project" && s.id);
  const creationTarget = groupSpace(data.spaces, workspaceId);
  const collaboration = new Set(
    data.spaces.filter((s) => s.id && ["shared", "project"].includes(s.kind)).map((s) => s.id),
  );
  const requested = params.get("spaceId");
  const groupSpaceId =
    params.has("group") &&
    requested &&
    (collaboration.has(requested) ||
      (legacyAiOrgGroup === true &&
        data.spaces.some((s) => s.id === requested && s.kind === "ai-organization")))
      ? requested
      : creationTarget;
  const createSpaceId =
    draft &&
    typeof draft === "object" &&
    (creationTarget === draft.createSpaceId ||
      availableProjects.some((s) => s.id === draft.createSpaceId))
      ? draft.createSpaceId
      : null;
  useLayoutEffect(() => {
    setDraft(null);
  }, [scope]);
  useLayoutEffect(() => {
    if (draft && typeof draft === "object" && !createSpaceId) setDraft(null);
    liveDraft.current = draft;
    return () => {
      liveDraft.current = null;
    };
  }, [draft, createSpaceId]);
  const space = data.spaces.find((s) => s.id === activeSpaceId);
  const project = space?.kind === "project";
  const recent = useQuery({
    queryKey: ["torchling", "recent", uid, activeSpaceId],
    ...authorizedList,
    placeholderData: keepScopedData(uid, activeSpaceId),
    queryFn: async ({ signal }): Promise<{ items: Person[]; prefs?: Preference[] }> => {
      const r = await fetch("/api/v1/torchling/dialogues", {
        cache: "no-store",
        signal,
        headers: withSpaceHeaders(undefined, activeSpaceId),
      });
      if (!r.ok) throw Error("近期会话不可用");
      const result = await r.json();
      if (result.uid !== uid) throw Error("账号已变化");
      return result;
    },
  });
  useLiveRefresh(() => groups.isEnabled && groups.refetch({ cancelRefetch: false }));
  const groups = useQuery({
    queryKey: ["torchling", "groups-inbox", uid],
    enabled: slotActive && !!uid && collaboration.size > 0,
    queryFn: async ({ signal }) => {
      const page = await listInboxGroups(signal);
      if (page.me?.id !== uid) throw new GroupApiError("账号已变化", 401);
      return page;
    },
    refetchOnWindowFocus: "always",
    ...authorizedList,
  });
  const denied = groups.error instanceof GroupApiError && [401, 403].includes(groups.error.status);
  const groupList = !groups.isError && groups.data?.me?.id === uid ? groups.data : undefined;
  const refreshInbox = useCallback(() => {
    void client.invalidateQueries({ queryKey: ["torchling", "groups-inbox", uid] });
  }, [client, uid]);
  const invitations = groupList
    ? [
        ...new Map(
          (groupList.invitations ?? [])
            .filter(
              (i) =>
                i.state === "pending" &&
                i.target.id === uid &&
                collaboration.has(i.spaceId ?? groupSpaceId ?? ""),
            )
            .map((i) => [i.inviteId, i]),
        ).values(),
      ]
    : [];
  const projects = useQuery({
    queryKey: ["torchling", "project-bots", uid, activeSpaceId],
    enabled: project,
    refetchOnWindowFocus: "always",
    ...authorizedList,
    placeholderData: keepScopedData(uid, activeSpaceId),
    queryFn: async ({ signal }): Promise<PublicBot[]> => {
      const r = await fetch(
        "/api/v1/torchling/bot-access/projects/" +
          encodeURIComponent(activeSpaceId ?? "") +
          "/bots",
        { signal, cache: "no-store", headers: withSpaceHeaders(undefined, activeSpaceId) },
      );
      if (!r.ok) throw Error("项目 Bot 不可用");
      const response = await r.json();
      if (response.projectId !== activeSpaceId) throw Error("空间已变化");
      return response.bots.filter((b: PublicBot) => b.projectId === activeSpaceId);
    },
  });
  const peers = new Map(
    (recent.isError ? [] : (recent.data?.items ?? [])).map((item) => [item.id, item]),
  );
  const bots = new Map(
    [...data.publicBots, ...(projects.isError ? [] : (projects.data ?? []))]
      .filter(
        (b) =>
          !data.bots.some((p) => p.id === b.id) &&
          (b.scope === undefined || b.scope === "public" || b.scope === "project") &&
          (!b.projectId || (project && b.projectId === activeSpaceId)),
      )
      .map((b) => [b.id, b]),
  );
  const { states, overview } = useServiceStatus(data, [...bots.keys()]);
  // An open chat can learn about retirement before the roster refresh arrives.
  const [retirements, setRetirements] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const accessKey = useCallback(
    (bot: string) => JSON.stringify([uid, activeSpaceId, bot]),
    [uid, activeSpaceId],
  );
  const isRetired = (id: string) => states.get(id) === "retired" || retirements.has(accessKey(id));
  const inactive = (id: string) =>
    isRetired(id) || states.get(id) === "suspended" || states.get(id) === "revoked";
  const reviewBots = catalog.bots.filter(
    (bot) => !isRetired(bot.id) && bot.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const previews = useServicePreviews(uid, activeSpaceId, bots);
  const history = useAccountHistory(uid, activeSpaceId ? [] : [...bots.keys()].filter(inactive));
  // A revoked chat wins over a late preview until history explicitly reauthorizes it.
  const [blocked, setBlocked] = useState<ReadonlySet<string>>(() => new Set());
  const [botMeta, setBotMeta] = useState<{
    bot: string;
    guide: PublicGuide | null;
  } | null>(null);
  useEffect(() => {
    compose(false);
    setBotMeta(null);
  }, [activeSpaceId]);
  const onBotMeta = useCallback(({ bot, guide }: { bot: string; guide: PublicGuide | null }) => {
    setBotMeta({ bot, guide });
  }, []);
  const onAccess = useCallback(
    (bot: string, allowed: boolean, retiredHistory?: boolean) => {
      const key = accessKey(bot);
      setRetirements((current) => {
        if (!allowed || current.get(key) === retiredHistory) return current;
        const next = new Map(current);
        if (retiredHistory === undefined) next.delete(key);
        else next.set(key, retiredHistory);
        return next;
      });
      setBlocked((current) => {
        if (current.has(key) === !allowed) return current;
        const next = new Set(current);
        if (allowed) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [accessKey],
  );
  const contacts: Contact[] = [
    ...data.people
      .filter((p) => p.id !== uid)
      .map((p) => ({
        ...p,
        ...peers.get(p.id),
        externalBot: p.externalBot,
        kind: "human" as const,
      })),
    ...[...bots.values()]
      .filter(
        (b) => historyReason(b) || states.has(b.id) || (!b.projectId && params.get("bot") === b.id),
      )
      .map((b) => {
        const preview = blocked.has(accessKey(b.id)) ? undefined : previews.get(b.id);
        return {
          ...b,
          kind: "bot" as const,
          retired: isRetired(b.id) && !["revoked", "suspended"].includes(states.get(b.id) ?? ""),
          readOnlyReason:
            historyReason(b) ??
            (states.get(b.id) === "suspended" ? ("suspended" as const) : undefined),
          hasHistory: Boolean(
            historyReason(b) ||
              preview ||
              retirements.get(accessKey(b.id)) ||
              (!history.isError && history.data?.has(b.id)),
          ),
          summary: preview?.summary,
          createdAt: preview?.createdAt,
        };
      }),
    ...(groupList?.items ?? [])
      .filter((g) => collaboration.has(g.spaceId ?? groupSpaceId ?? ""))
      .map((g) => ({
        name: g.name,
        id: g.groupId,
        groupId: g.groupId,
        spaceId: g.spaceId ?? groupSpaceId ?? undefined,
        kind: "group" as const,
        pinned: g.cursor?.pinned,
        unread: g.unread,
        muted: g.cursor?.muted,
      })),
  ];
  const prefs = new Map(
    (recent.isError ? [] : (recent.data?.prefs ?? [])).map((p) => [`${p.kind}:${p.target}`, p]),
  );
  for (const c of contacts) {
    const pref = prefs.get(contactKey(c));
    if (pref && !c.retired) {
      c.pinned = pref.pinned;
      c.muted = pref.muted;
    }
  }
  const searchable = contacts.filter(
    (c) =>
      (filter === "all" || c.kind === filter) &&
      !(c.kind === "bot" && (blocked.has(accessKey(c.id)) || (inactive(c.id) && !c.hasHistory))),
  );
  const scoped = useContentSearch(
    uid,
    activeSpaceId,
    activeSpaceId ? query.trim() : "",
    searchable,
  );
  const account = useAccountSearch(
    uid,
    !activeSpaceId && filter !== "group" ? query.trim() : "",
    searchable,
  );
  const matches = activeSpaceId ? scoped : account;
  contacts.sort(
    (a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  );
  const term = query.trim().toLowerCase();
  const filtered = contacts.filter((c) => filter === "all" || filter === c.kind);
  const retired =
    term || start
      ? []
      : filtered.filter(
          (c) =>
            c.retired &&
            !blocked.has(accessKey(c.id)) &&
            (c.hasHistory || params.get("bot") === c.id),
        );
  const visible = filtered.filter((c) => {
    const hit = matches.hits?.has(contactKey(c));
    const named = c.name.toLowerCase().includes(term);
    if (c.readOnlyReason && c.readOnlyReason !== "retired")
      return !!c.hasHistory && !start && !blocked.has(accessKey(c.id)) && !!(named || hit);
    if (c.retired)
      return !!term && !start && !blocked.has(accessKey(c.id)) && (hit || (c.hasHistory && named));
    if (c.kind === "bot" && states.get(c.id) !== "active") return false;
    return named || hit;
  });
  const chosen = contacts.find((c) => params.get(keyOf[c.kind]) === c.id);
  const automatic =
    !reviewing && !params.has("bot") && !params.has("person") && !params.has("group");
  // On phones the list occupies the whole screen. Mount the log only after selection.
  const [wide] = useState(() => window.matchMedia("(min-width:768px)"));
  const [split, setSplit] = useState(wide.matches);
  useEventListener(wide, "change", (event) => setSplit(event.matches));
  const groupMismatch = filter === "group" && !params.has("group");
  const active =
    reviewing || groupMismatch
      ? undefined
      : (chosen ??
        (automatic && split && !recent.isPending
          ? visible.find((c) => !c.retired && (c.createdAt || c.summary))
          : undefined));
  const target = (c: Contact) => {
    const spaceId =
      c.kind === "group" ? (c.spaceId ?? groupSpaceId) : (c.projectId ?? activeSpaceId);
    return { [keyOf[c.kind]]: c.id, ...(spaceId ? { spaceId } : {}) };
  };
  const group = !reviewing && params.has("group");
  const activeGroupSpaceId =
    group && active?.kind === "group" ? (active.spaceId ?? groupSpaceId) : groupSpaceId;
  useLayoutEffect(() => {
    if (!slotActive) return;
    setActiveSpaceId(activeGroupSpaceId, groupList, refreshInbox);
    return () => setActiveSpaceId(null);
  }, [activeGroupSpaceId, groupList, slotActive, refreshInbox]);
  const startGroup = () => {
    if (creationTarget) setDraft({ createSpaceId: creationTarget });
    else if (availableProjects.length && data.spaces.some((s) => s.kind === "private"))
      setDraft("project");
    else set({ group: "" });
    compose(false);
  };
  const groupUnavailable =
    (group && (!activeGroupSpaceId || denied)) || (filter === "group" && !collaboration.size);
  const open = (c: Contact) => {
    if (panel.compact) panel.setOpen(false);
    if (c.retired) expand(true);
    const hit = matches.hits?.get(contactKey(c));
    set({ ...target(c), ...(hit && c.kind === "group" ? { messageId: hit.messageId } : {}) });
    search("");
    compose(false);
  };
  if (
    slotActive &&
    group &&
    activeGroupSpaceId &&
    (requested !== activeGroupSpaceId || params.getAll("spaceId").length !== 1)
  ) {
    const next = new URLSearchParams(params);
    next.set("spaceId", activeGroupSpaceId);
    return <Navigate replace to={{ search: next.toString() }} />;
  }
  if (slotActive && automatic && active)
    return <Navigate replace to={{ search: new URLSearchParams(target(active)).toString() }} />;
  const actions = (
    <>
      {active && active.kind !== "group" && !active.retired && !active.readOnlyReason && (
        <Button
          aria-label="会话详情"
          variant="ghost"
          size="icon"
          aria-pressed={panel.open}
          onClick={() => panel.setOpen(!panel.open)}
        >
          <PanelRight />
        </Button>
      )}
    </>
  );
  return (
    <PaneLayout>
      <CompanionDirectory unreadCount={contacts.reduce((n, c) => n + Number(c.unread ?? 0), 0)}>
        <aside
          aria-label="会话"
          className={
            (chosen || (group && groupSpaceId) || reviewing ? "hidden md:flex" : "flex") +
            ` ${directoryStyle} bg-dialog bg-linear-to-b from-tone-gold/3 to-transparent p-3`
          }
        >
          <div className="flex gap-2">
            <Input
              aria-label={slotActive ? "搜索会话" : undefined}
              value={query}
              placeholder="搜会话或消息正文"
              maxLength={120}
              onChange={(e) => search(e.target.value)}
            />
            <Button
              variant="secondary"
              size="icon"
              aria-label="发起会话"
              aria-expanded={start}
              onClick={() => compose(!start)}
            >
              <Plus />
            </Button>
          </div>
          {start && (
            <div className="flex gap-1 py-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft("private");
                  compose(false);
                }}
              >
                发起私聊
              </Button>
              <Button variant="ghost" onClick={startGroup}>
                创建群
              </Button>
            </div>
          )}
          <div className="my-3 flex flex-wrap gap-1">
            {filters.map(([id, label]) => (
              <Button
                key={id}
                variant="ghost"
                className="rounded-full border border-transparent aria-pressed:border-tone-jade/30 aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade"
                size="sm"
                aria-pressed={filter === id}
                onClick={() => {
                  choose(id);
                  if (
                    (id === "group" && !group) ||
                    (id !== "group" && group && (id !== "all" || !activeSpaceId))
                  )
                    back();
                }}
              >
                {label}
                {(id === "all" || id === "group") && invitations.length > 0 && (
                  <Badge variant="sky">{invitations.length}</Badge>
                )}
              </Button>
            ))}
          </div>
          {messageSpaces &&
            messageSpaces.length > 0 &&
            (filter === "group" || filter === "bot" || project || group || start) && (
              <div className="mb-2 flex min-w-0 items-center gap-2 text-label text-muted-foreground">
                <span className="shrink-0">所在空间</span>
                <SpaceSwitcher
                  to={(id) =>
                    "/w/messages?spaceId=" +
                    encodeURIComponent(id) +
                    (filter === "bot" ? "&project=1" : "")
                  }
                />
              </div>
            )}
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {(filter === "all" || filter === "group") &&
              invitations.map((inv) => (
                <InvitationRow
                  key={inv.inviteId}
                  uid={uid}
                  spaceId={inv.spaceId ?? groupSpaceId ?? ""}
                  inv={inv}
                />
              ))}
            {groupUnavailable && !split && (
              <p role="status" className="p-4 text-body-sm text-muted-foreground">
                {groupHint}
              </p>
            )}
            {(filter === "all" || filter === "bot") && reviewBots.length > 0 && (
              <section
                aria-label="获权查阅列表"
                className="mb-3 rounded-xl border border-tone-gold/20 bg-tone-gold/5 p-2"
              >
                <SectionHeading
                  variant="label"
                  className="flex items-center gap-2 px-2 py-1 text-tone-gold"
                >
                  <ShieldCheck className="size-4" />
                  指定查阅
                </SectionHeading>
                {reviewBots.map((bot) => (
                  <Button
                    key={bot.id}
                    className="w-full justify-start aria-pressed:bg-tone-jade/15"
                    variant="ghost"
                    aria-pressed={review === bot.id}
                    onClick={() => set({ review: bot.id, spaceId: activeSpaceId ?? "" })}
                  >
                    <span className="truncate">{bot.name}</span>
                    <Badge variant="gold" className="ms-auto">
                      只读
                    </Badge>
                  </Button>
                ))}
              </section>
            )}
            {visible.map((c) => (
              <ConversationRow
                key={contactKey(c)}
                item={directoryRow(c)}
                hit={matches.hits?.get(contactKey(c))}
                active={active === c}
                open={() => open(c)}
              />
            ))}
            {matches.loading && (
              <p role="status" className="p-3 text-label text-muted-foreground">
                正在搜索聊天记录…
              </p>
            )}
            {matches.partial && (
              <p role="status" className="p-3 text-label text-muted-foreground">
                部分聊天记录暂时无法检索
              </p>
            )}
            {!invitations.length &&
              !groupUnavailable &&
              !matches.loading &&
              !(filter === "group" && !query) &&
              !visible.length &&
              !retired.length &&
              !overview.isLoading &&
              !history.isLoading &&
              !(reviewBots.length && (filter === "all" || filter === "bot")) && (
                <p className="p-4 text-body-sm text-muted-foreground">
                  暂无匹配的会话
                  {query && (
                    <Button variant="ghost" onClick={() => search("")}>
                      清除搜索
                    </Button>
                  )}
                </p>
              )}
            {(overview.isError || history.isError) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (overview.isError) void overview.refetch();
                  if (history.isError) void history.refetch();
                }}
              >
                重新读取岗位会话
              </Button>
            )}
            {project && projects.isError && (
              <p role="status" className="p-3 text-body-sm text-muted-foreground">
                暂时无法读取项目 Bot
              </p>
            )}
          </div>
          {retired.length > 0 && (
            <section className="flex max-h-[45%] shrink-0 flex-col border-t pt-1">
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={expanded}
                className="w-full shrink-0 justify-start text-label text-muted-foreground"
                onClick={() => expand(!expanded)}
              >
                {expanded ? <ChevronDown /> : <ChevronRight />}
                已卸任会话（{retired.length}）
              </Button>
              {expanded && (
                <div className="min-h-0 overflow-y-auto">
                  {retired.map((c) => (
                    <ConversationRow
                      key={contactKey(c)}
                      item={c}
                      active={active === c}
                      open={() => open(c)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
          {filter === "group" && groupSpaceId && (!group || params.get("group")) && (
            <Button variant="outline" onClick={() => set({ group: "", spaceId: groupSpaceId })}>
              群邀请与创建
            </Button>
          )}
        </aside>
        <Divider side="left" />
      </CompanionDirectory>
      {reviewing ? (
        <ReviewConversations
          uid={uid}
          key={JSON.stringify([uid, activeSpaceId, review])}
          bot={catalog.bots.find((bot) => bot.id === review)}
          checking={catalog.checking}
          space={activeSpaceId ?? ""}
          back={back}
          refresh={catalog.refresh}
        />
      ) : groupUnavailable ? (
        split && (
          <p role="status" className="m-auto p-4 text-body-sm text-muted-foreground">
            {groupHint}
          </p>
        )
      ) : group ? (
        <WorkbenchDocPaneProvider
          key={JSON.stringify([uid, activeGroupSpaceId, params.get("group")])}
        >
          <CompanionSession
            orgId={data.visualStudioOrg}
            hybrid={data.visualStudioHybrid}
            userId={uid}
            spaceId={activeGroupSpaceId}
            scopeId={params.get("group")}
          >
            <GroupsPane
              key={JSON.stringify([uid, activeGroupSpaceId, params.get("group")])}
              uid={uid}
              spaceId={activeGroupSpaceId}
              embedded
              actions={actions}
            />
          </CompanionSession>
        </WorkbenchDocPaneProvider>
      ) : (
        <>
          <section
            className={
              (chosen ? "flex" : "hidden md:flex") +
              " torch-main-canvas min-h-0 min-w-0 flex-1 flex-col"
            }
          >
            {active?.kind === "bot" ? (
              <>
                {activeSpaceId && !active.retired && !active.readOnlyReason && (
                  <ThreadMeetingCard
                    key={active.id}
                    scope={{ uid, space: activeSpaceId }}
                    bot={active.id}
                  />
                )}
                <ServiceChat
                  key={JSON.stringify([uid, activeSpaceId, active.id])}
                  params={params}
                  change={set}
                  bot={active.id}
                  hasPreview={!!active.summary}
                  retired={active.retired}
                  onAccess={onAccess}
                  onMeta={onBotMeta}
                  projectId={active.projectId}
                  name={active.name}
                  headerActions={actions}
                  goalContext={params.has("goalId")}
                  openMenu={back}
                />
              </>
            ) : (
              <>
                <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
                  <Button
                    className="md:hidden"
                    variant="ghost"
                    size="icon"
                    aria-label="返回会话"
                    onClick={back}
                  >
                    <ChevronLeft />
                  </Button>
                  <SectionHeading variant="title" className="me-auto truncate">
                    {active?.name ?? "消息"}
                  </SectionHeading>
                  {meetingsEnabled && activeSpaceId && active?.kind === "human" && (
                    <GroupLiveMeetingButton spaceId={activeSpaceId} groupId={`dm:${active.id}`} />
                  )}
                  {actions}
                </header>
                {active?.kind === "human" ? (
                  <Dialogue
                    key={JSON.stringify([uid, activeSpaceId, active.id])}
                    renderMeeting={(body) => {
                      const card = parseLiveMeetingCard(body);
                      return activeSpaceId && card ? (
                        <GroupMeetingCard card={card} spaceId={activeSpaceId} />
                      ) : null;
                    }}
                    peer={active.id}
                    uid={uid}
                    other={active}
                    self={data.people.find((p) => p.id === uid)}
                  />
                ) : automatic && filter !== "group" ? (
                  <div className="m-auto flex flex-col items-center gap-3 p-4 text-center">
                    <MessageCircle aria-hidden className="size-7 text-muted-foreground" />
                    <p role="status" className="text-body-sm text-muted-foreground">
                      选择会话或发起私聊
                    </p>
                    <Button size="sm" onClick={startGroup}>
                      发起群聊
                    </Button>
                  </div>
                ) : (
                  <p role="status" className="m-auto text-muted-foreground">
                    {filter === "group"
                      ? visible.length
                        ? "选择一个群查看消息"
                        : query
                          ? null
                          : "暂无群"
                      : "当前会话不可用"}
                  </p>
                )}
              </>
            )}
          </section>
          {active && !active.retired && !active.readOnlyReason && (
            <ConversationPanel title="会话资料" panel={panel}>
              <Divider side="right" />
              <aside
                aria-label="会话资料"
                className="min-h-0 w-full shrink-0 space-y-3 overflow-y-auto border-s bg-dialog p-4 xl:w-(--desk-right)"
              >
                <SectionHeading variant="title">会话详情</SectionHeading>
                {(() => {
                  const activeGuide =
                    active.kind === "bot" && botMeta?.bot === active.id ? botMeta.guide : null;
                  const canInspectService = Boolean(
                    active.kind === "bot" &&
                      (data.admin ||
                        (active.projectId &&
                          data.spaces.some(
                            (s) => s.id === active.projectId && s.kind === "project" && s.manager,
                          ))),
                  );
                  return (
                    <>
                      <section
                        aria-label="会话名片"
                        className="torch-card-elevated space-y-3 rounded-2xl p-4"
                      >
                        <div className="flex items-start gap-3">
                          <div className="shrink-0">
                            {active.kind === "bot" && (activeGuide || active.projectId) ? (
                              <BotAvatar
                                size={44}
                                identity={active.id}
                                color={activeGuide?.color ?? active.color ?? "teal"}
                                avatarSet={activeGuide?.avatarSet ?? active.avatarSet ?? "rakazo"}
                              />
                            ) : (
                              <MemberAvatar name={active.name} image={active.image ?? null} />
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p
                              data-testid="session-detail-name"
                              className="break-words text-body-md font-semibold leading-snug"
                            >
                              {active.name}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={active.kind === "human" ? "sky" : "violet"}>
                                {active.kind === "human"
                                  ? "同事"
                                  : active.projectId
                                    ? "项目助手"
                                    : "公共 Bot"}
                              </Badge>
                              {active.kind === "bot" && (
                                <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                                  <span aria-hidden className="size-2 rounded-full bg-tone-jade" />
                                  在线
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {recent.isError && (
                          <Button variant="ghost" size="sm" onClick={() => void recent.refetch()}>
                            重新读取会话设置
                          </Button>
                        )}
                        <div data-testid="session-quick-actions" className="grid grid-cols-2 gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            disabled={
                              preference.pending ||
                              recent.isPending ||
                              recent.isFetching ||
                              recent.isError
                            }
                            onClick={() =>
                              preference.run({
                                target: active.id,
                                kind: active.kind,
                                field: "pinned",
                                value: !active.pinned,
                              })
                            }
                          >
                            <Pin className="size-3.5" />
                            {active.pinned ? "取消置顶" : "置顶"}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            disabled={
                              preference.pending ||
                              recent.isPending ||
                              recent.isFetching ||
                              recent.isError
                            }
                            onClick={() =>
                              preference.run({
                                target: active.id,
                                kind: active.kind,
                                field: "muted",
                                value: !active.muted,
                              })
                            }
                          >
                            {active.muted ? (
                              <Bell className="size-3.5" />
                            ) : (
                              <BellOff className="size-3.5" />
                            )}
                            {active.muted ? "恢复通知" : "静音"}
                          </Button>
                        </div>
                      </section>
                      {active.kind === "human" ? (
                        <DialogueDetails
                          key={JSON.stringify([uid, activeSpaceId, active.id])}
                          uid={uid}
                          peer={active.id}
                          onJump={() => {
                            if (panel.compact) panel.setOpen(false);
                          }}
                        />
                      ) : (
                        !blocked.has(accessKey(active.id)) &&
                        (canInspectService ? (
                          <ServiceContext
                            key={active.id}
                            uid={uid}
                            bot={active.id}
                            projectId={active.projectId}
                            admin={data.admin}
                            guide={activeGuide}
                          />
                        ) : (
                          <PublicBotServiceSummary
                            key={active.id}
                            bot={active.id}
                            projectId={active.projectId}
                            guide={activeGuide}
                          />
                        ))
                      )}
                    </>
                  );
                })()}
              </aside>
            </ConversationPanel>
          )}
        </>
      )}
      {draft === "project" && (
        <TorchlingModal title="选择群聊项目" size="sm" onClose={() => setDraft(null)}>
          <p role="status" className="text-body-sm text-muted-foreground">
            {availableProjects.length ? "没有可用的企业共享空间，请选择项目发起群聊。" : groupHint}
          </p>
          {availableProjects.map((s) => (
            <Button
              key={s.id}
              variant="ghost"
              className="min-w-0 justify-start"
              onClick={() => setDraft({ createSpaceId: s.id })}
            >
              <span className="truncate">{s.name}</span>
            </Button>
          ))}
        </TorchlingModal>
      )}
      {createSpaceId && (
        <CreateGroupDialog
          key={JSON.stringify([uid, createSpaceId])}
          uid={uid}
          spaceId={createSpaceId}
          onClose={() => setDraft(null)}
          onCreated={({ groupId }) => {
            if (liveDraft.current !== draft) return;
            setDraft(null);
            search("");
            choose("group");
            refreshInbox();
            void client.invalidateQueries({
              queryKey: ["torchling", "groups", uid, createSpaceId],
              refetchType: "none",
            });
            set({ group: groupId, spaceId: createSpaceId });
          }}
        />
      )}
      {draft === "private" && (
        <RecipientPicker
          contacts={contacts}
          onClose={() => setDraft(null)}
          onPick={(contact) => {
            setDraft(null);
            choose("human");
            open(contact);
          }}
        />
      )}
    </PaneLayout>
  );
}

function RecipientPicker({
  contacts,
  onClose,
  onPick,
}: {
  contacts: Contact[];
  onClose: () => void;
  onPick: (contact: Contact) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [name, change] = useState("");
  const term = name.trim().toLocaleLowerCase();
  const people = contacts.filter(
    (c) => c.kind === "human" && c.name.toLocaleLowerCase().includes(term),
  );
  return (
    <TorchlingModal
      size="sm"
      title="选择私聊收件人"
      initialFocus={input}
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          取消
        </Button>
      }
    >
      <Input
        ref={input}
        type="search"
        aria-label="搜索同事"
        placeholder="搜索同事"
        maxLength={120}
        value={name}
        onChange={(event) => change(event.target.value)}
      />
      <div className="min-h-0 overflow-y-auto">
        {people.map((person) => (
          <ConversationRow
            key={person.id}
            item={directoryRow(person, true)}
            active={false}
            open={() => onPick(person)}
          />
        ))}
        {!people.length && (
          <p role="status" className="text-body-sm text-muted-foreground">
            {term ? "没有匹配的同事" : "暂无可选同事"}
          </p>
        )}
      </div>
    </TorchlingModal>
  );
}
