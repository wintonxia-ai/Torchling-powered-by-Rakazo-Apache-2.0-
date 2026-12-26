import "./companion-bootstrap";
import type { VisualCard } from "@rakazo/contracts/visual-studio";
import { Button } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { Palette } from "lucide-react";
import type { ReactNode } from "react";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { VisualDraftScope } from "../../components/visual-studio/visual-draft-store";
import { useSave } from "../../lib/query/query";
import { watch } from "../../stage-a/live/transport";
import { CollapsedDirectoryDrawer } from "./CollapsedDirectoryDrawer";
import { useColumns } from "./columns";
import {
  CompanionHostProvider,
  createCompanionHostStore,
  useCompanionHost,
  useCompanionHostSnapshot,
} from "./companion-host-adapter";
import { useSplitDocState, useWorkbenchDocPane } from "./doc-pane-context";

type Conversation = Omit<VisualDraftScope, "sessionId"> & { botId?: string };
type Host = {
  conversation: Conversation;
  hybrid?: boolean;
  open: (id: string) => void;
  refresh?: () => void;
};
const Context = createContext<Host | null>(null);
export const useVisualConversation = () => useContext(Context);
export const cardKey = (c: Conversation, id: string) =>
  ["visual-studio", "session", id, c.orgId, c.spaceId, c.scopeType, c.scopeId, c.userId] as const;

export function CompanionSession({
  hybrid,
  orgId,
  spaceId,
  userId,
  scopeId,
  botId,
  refresh,
  children,
}: {
  hybrid?: boolean;
  orgId?: string;
  spaceId?: string | null;
  userId?: string | null;
  scopeId?: string | null;
  botId?: string;
  refresh?: () => void;
  children: ReactNode;
}) {
  const pane = useWorkbenchDocPane();
  const client = useQueryClient();
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const host = useMemo(() => {
    if (!orgId || !spaceId || !userId || !scopeId || !pane) return null;
    const conversation: Conversation = {
      orgId,
      spaceId,
      userId,
      scopeId,
      botId,
      scopeType: botId ? "bot_thread" : "managed_group",
    };
    const open = (sessionId: string) =>
      pane.openCompanion({ ...conversation, skillSlotId: "visual-studio", sessionId });
    const store = createCompanionHostStore({
      async invalidateCard(id) {
        await client.invalidateQueries({ queryKey: cardKey(conversation, id), exact: true });
      },
      async openAsset(asset) {
        const { openVisualAsset } = await import("../../components/visual-studio/visual-turn");
        await openVisualAsset(conversation, asset, pane);
      },
    });
    return {
      conversation,
      hybrid,
      open,
      store,
      refresh: () => {
        if (botId) refreshRef.current?.();
        else
          void client.invalidateQueries({
            queryKey: ["torchling", "group-messages", userId, spaceId, scopeId],
            exact: true,
          });
      },
    };
  }, [orgId, spaceId, userId, scopeId, botId, pane, client, hybrid]);
  useEffect(() => {
    if (!host) return;
    return watch((event, domain) => {
      if (domain !== "conversation" || event !== "revoked") return;
      const id = host.store.getSnapshot().draftContext?.sessionId;
      if (id)
        host.store.revokeOrClose({
          reason: "revoked",
          skillSlotId: "visual-studio",
          sessionId: id,
        });
      client.removeQueries({ queryKey: ["visual-studio"] });
      void import("../../components/visual-studio/visual-draft-store").then(
        ({ visualDraftStore }) => visualDraftStore.destroyForUser(host.conversation.userId),
      );
    });
  }, [host, client]);
  if (!host) return children;
  return (
    <Context.Provider value={host}>
      <CompanionHostProvider store={host.store}>{children}</CompanionHostProvider>
    </Context.Provider>
  );
}

function NewSession({ host }: { host: Host }) {
  const { conversation: c } = host;
  const create = useSave({
    save: async () => {
      const { createVisualSession } = await import("../../components/visual-studio/api");
      return createVisualSession(
        c,
        c.botId
          ? { scopeType: "bot_thread", botId: c.botId, threadId: c.scopeId }
          : { scopeType: "managed_group", groupId: c.scopeId },
      );
    },
    onSaved: (session) => {
      host.open(session.sessionId);
      host.refresh?.();
    },
    failed: "无法发起视觉会话，请检查视觉助手权限",
  });
  return (
    <Button
      type="button"
      aria-label="发起视觉会话"
      title="发起视觉会话"
      size="icon-sm"
      variant="ghost"
      disabled={create.pending}
      onClick={() => create.run()}
    >
      <Palette />
    </Button>
  );
}
export function VisualLauncher() {
  const host = useVisualConversation();
  return host ? <NewSession host={host} /> : null;
}

const Card = lazy(async () => ({
  default: (await import("../../components/visual-studio/VisualStudioCard")).ConnectedVisualCard,
}));
export function VisualMessage({ card }: { card: VisualCard }) {
  const host = useVisualConversation();
  return host ? (
    <Suspense fallback={null}>
      <Card key={card.sessionId} card={card} />
    </Suspense>
  ) : null;
}

type VisualMember = { participantId: string; name: string; kind: "bot" | "human" };

// Prefer the picker identity when a person and a Bot share a display name.
// A typed @name must be a complete roster name, never just a prefix.
export function resolveVisualMentions(
  text: string,
  members: readonly VisualMember[],
  mentions: readonly { participantId: string }[],
) {
  const selected = new Set(mentions.map((m) => m.participantId));
  let bot = false;
  let human = false;
  let prompt = "";
  let offset = 0;
  for (const match of text.matchAll(/@/gu)) {
    const start = match.index;
    if (start < offset) continue;
    const boundary = start === 0 || /\s/u.test(text[start - 1]!);
    const candidates = members.filter((m) => {
      if (!m.name || !text.startsWith(m.name, start + 1)) return false;
      const next = text[start + 1 + m.name.length];
      return (
        (boundary || selected.has(m.participantId)) && (!next || /[\s，。！？、,:：!?]/u.test(next))
      );
    });
    const picked = candidates.filter((m) => selected.has(m.participantId));
    const hits = picked.length ? picked : candidates;
    const longest = hits.reduce((n, m) => Math.max(n, m.name.length), 0);
    const exact = hits.filter((m) => m.name.length === longest);
    if (exact.some((m) => m.kind === "human")) human = true;
    if (!exact.some((m) => m.kind === "bot")) continue;
    bot = true;
    prompt += text.slice(offset, start);
    offset = start + 1 + longest;
  }
  return { bot, human: human && !bot, prompt: (prompt + text.slice(offset)).trim() };
}

type VisualGroup = { bot: boolean; human: boolean; replyId?: string };
export function groupVisualIntent(group: VisualGroup, checked: boolean, reply: boolean) {
  return !group.human && (group.bot || checked || reply);
}

const Tray = lazy(async () => ({
  default: (await import("../../components/visual-studio/CompanionDraftTray")).ConnectedDraftTray,
}));
export function useVisualComposer(group?: VisualGroup) {
  const host = useVisualConversation();
  const store = useCompanionHost();
  const { draftContext, reviewFirst } = useCompanionHostSnapshot();
  const [checked, setChecked] = useState<string>();
  const [notice, setNotice] = useState("");
  const split = useSplitDocState();
  const lock = useRef(false);
  const id = draftContext?.sessionId;
  const active = Boolean(host && id && draftContext?.hasActionableChanges);
  const firstTurn =
    !!id &&
    draftContext?.baseRoundNo === 0 &&
    split?.kind === "companion" &&
    split.sessionId === id;
  const targeted = !group || groupVisualIntent(group, checked === id, !!id && group.replyId === id);
  const consume = (active || firstTurn) && targeted;
  const submit = async (text: string) => {
    if (
      !host ||
      !store ||
      !id ||
      !draftContext ||
      lock.current ||
      !consume ||
      (!active && !text.trim())
    )
      return false;
    lock.current = true;
    try {
      const { submitVisualTurn } = await import("../../components/visual-studio/visual-turn");
      if (store.getSnapshot().draftContext !== draftContext) return false;
      const scope = { ...host.conversation, sessionId: id };
      await submitVisualTurn(scope, draftContext.baseRoundNo, text, store);
      setChecked(undefined);
      setNotice("");
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法提交修改");
      host.open(id);
      return false;
    } finally {
      lock.current = false;
    }
  };
  const tray =
    host && id ? (
      <Suspense fallback={null}>
        <Tray
          key={id}
          scope={{ ...host.conversation, sessionId: id }}
          humanMentionOnly={!!group && !targeted}
        />
        {(active || firstTurn) && group && !group.human ? (
          <label className="flex items-center gap-1 text-label">
            <input
              type="checkbox"
              checked={checked === id}
              onChange={(e) => setChecked(e.target.checked ? id : undefined)}
            />
            发给视觉助手生成新版
          </label>
        ) : null}
        {(active || firstTurn) && notice ? (
          <span role="status" className="text-label">
            {notice}
          </span>
        ) : null}
      </Suspense>
    ) : null;
  return {
    tray,
    submit,
    reviewFirst: reviewFirst || firstTurn,
    active,
    consume,
  };
}

export function VisualReturn() {
  const host = useVisualConversation();
  const split = useSplitDocState();
  const { draftContext: draft } = useCompanionHostSnapshot();
  if (!host || !draft?.hasActionableChanges || split?.kind === "companion") return null;
  return (
    <Button type="button" variant="ghost" size="xs" onClick={() => host.open(draft.sessionId)}>
      返回视觉工作台（草稿已暂存）
    </Button>
  );
}

export function CompanionDirectory({
  children,
  unreadCount,
}: {
  children: ReactNode;
  unreadCount: number;
}) {
  const layout = useColumns();
  const [open, setOpen] = useState(false);
  const collapsed = layout?.leftCollapsed;
  useEffect(() => {
    if (!collapsed) setOpen(false);
  }, [collapsed]);
  if (layout?.rightMode !== "companion") return children;
  return (
    <>
      {collapsed ? null : children}
      <CollapsedDirectoryDrawer
        unreadCount={unreadCount}
        overlayOpen={open}
        onOverlayOpenChange={setOpen}
        directory={children}
      />
    </>
  );
}

export function VisualChatTools() {
  const host = useVisualConversation();
  return host ? (
    <div data-visual-chat-tools="" className="mx-5 flex items-center gap-1">
      <VisualLauncher />
      <VisualReturn />
    </div>
  ) : null;
}
