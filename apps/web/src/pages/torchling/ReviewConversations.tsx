import { Badge, Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useSave } from "../../lib/query/query";
import { withSpaceHeaders } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { bubble, Timestamp } from "./ConversationPanel";

type Grant = { reviewer: boolean; canSend: boolean; readOnly: boolean };
type Target = Grant & { id: string; name: string };
type Turn = { id: string; text: string; answer: string | null; createdAt: string; state: string };
const granted = (row: Grant) =>
  row.reviewer === true && row.readOnly === true && row.canSend === false;
const root = "/api/v1/torchling/";
const denied = "查阅权限已失效或会话不可用";
class AccessRevoked extends Error {}
const grantsKey = (uid: string, space: string | null) => [
  "torchling",
  "directory",
  uid,
  "review-bots",
  space,
];
async function read<T>(
  path: string,
  space: string,
  signal?: AbortSignal,
  body?: object,
): Promise<T> {
  const response = await fetch(root + path, {
    signal,
    cache: "no-store",
    headers: withSpaceHeaders(body ? { "Content-Type": "application/json" } : undefined, space),
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  if (response.status === 401 || response.status === 403) throw new AccessRevoked(denied);
  if (!response.ok) throw Error(denied);
  return response.json();
}
export function useReviewBots(uid: string, space: string | null) {
  const client = useQueryClient();
  const [hidden, hide] = useState(document.hidden);
  const catalog = useQuery({
    // Roster frames invalidate this same prefix in WorkspaceContextProvider.
    queryKey: grantsKey(uid, space),
    enabled: !!space && !hidden,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      try {
        const data = await read<{ bots: Target[] }>("review-bots", space ?? "", signal);
        return data.bots.filter(granted);
      } catch (error) {
        if (!(error instanceof AccessRevoked) || signal.aborted) throw error;
        client.removeQueries({ queryKey: ["torchling", "review-directory", uid, space] });
        return [];
      }
    },
  });
  const refresh = () => {
    hide(document.hidden);
    if (space && !document.hidden) void catalog.refetch();
  };
  useEventListener(document, "visibilitychange", refresh);
  useEventListener(window, "focus", refresh);
  useEventListener(window, "pagehide", () => hide(true));
  useEventListener(window, "pageshow", refresh);
  const checking = catalog.isFetching || hidden || catalog.isPending;
  return {
    checking,
    bots: checking || catalog.isError || !catalog.isFetchedAfterMount ? [] : (catalog.data ?? []),
    refresh,
  };
}
export function ReviewConversations({
  uid,
  bot,
  space,
  checking,
  back,
  refresh,
}: {
  uid: string;
  bot?: Target;
  space: string;
  checking: boolean;
  back: () => void;
  refresh: () => void;
}) {
  return (
    <section aria-label="指定查阅" className="torch-main-canvas flex min-w-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <Button size="icon" variant="ghost" aria-label="返回会话" onClick={back}>
          <ChevronLeft />
        </Button>
        <SectionHeading variant="title" className="flex items-center gap-2 text-tone-gold">
          <ShieldCheck className="size-4" />
          指定查阅
          <span className="size-1 rounded-full bg-current" aria-hidden />
          只读模式
        </SectionHeading>
        {bot && <Badge variant="violet">{bot.name}</Badge>}
      </header>
      {checking ? (
        <p role="status" className="p-6">
          正在核实查阅权限…
        </p>
      ) : bot ? (
        <Directory uid={uid} key={bot.id} bot={bot.id} space={space} refresh={refresh} />
      ) : (
        <p role="alert" className="p-6">
          {denied}{" "}
          <Button variant="outline" onClick={refresh}>
            重新核实
          </Button>
        </p>
      )}
    </section>
  );
}
function Directory({
  uid,
  bot,
  space,
  refresh,
}: {
  uid: string;
  bot: string;
  space: string;
  refresh: () => void;
}) {
  const client = useQueryClient();
  const clear = () => {
    client.setQueryData(grantsKey(uid, space), []);
    client.removeQueries({ queryKey: ["torchling", "review-directory", uid, space] });
  };
  const [selected, select] = useState("");
  const path = `company-bots/${encodeURIComponent(bot)}/private-chat/`;
  const directory = useQuery({
    queryKey: ["torchling", "review-directory", uid, space, bot],
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      try {
        const data = await read<Grant & { bot: string; conversations: Target[] }>(
          `${path}directory`,
          space,
          signal,
        );
        if (!granted(data) || data.bot !== bot) throw Error(denied);
        return data.conversations.filter(granted);
      } catch (error) {
        if (!signal.aborted && error instanceof AccessRevoked) clear();
        throw error;
      }
    },
  });
  if (directory.isError)
    return (
      <p role="alert" className="p-4">
        {denied} <Button onClick={refresh}>重新核实</Button>
      </p>
    );
  if (!directory.isFetchedAfterMount || directory.isFetching || !directory.data)
    return <p className="p-4">正在读取获权会话…</p>;
  const target = directory.data.find((row) => row.id === selected);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
      <section aria-label="获权会话" className="flex max-h-36 flex-wrap gap-2 overflow-auto">
        {directory.data.map((row) => (
          <Button
            key={row.id}
            variant={row.id === selected ? "secondary" : "outline"}
            aria-pressed={row.id === selected}
            onClick={() => select(row.id)}
          >
            {row.name}
          </Button>
        ))}
      </section>
      {target ? (
        <Reader
          key={target.id}
          path={path}
          bot={bot}
          space={space}
          target={target}
          refresh={clear}
        />
      ) : (
        <p className="text-muted-foreground">
          {directory.data.length ? "选择会话并填写查阅原因。查阅会留下审计记录。" : "暂无获权会话"}
        </p>
      )}
    </div>
  );
}
function Reader({
  path,
  bot,
  space,
  target,
  refresh,
}: {
  path: string;
  bot: string;
  space: string;
  target: Target;
  refresh: () => void;
}) {
  const [reason, change] = useState("");
  const [turns, show] = useState<Turn[]>();
  const [more, setMore] = useState(false);
  const inspect = useSave<string | undefined, Turn[]>({
    save: async (before) => {
      const conversation = target.id;
      const result = await read<Grant & { bot: string; conversation: string; turns: Turn[] }>(
        `${path}review`,
        space,
        undefined,
        { conversation, reason: reason.trim(), before },
      );
      if (!granted(result) || result.bot !== bot || result.conversation !== conversation)
        throw Error(denied);
      const verified = await read<Grant & { bot: string; conversation: { id: string } }>(
        `${path}directory/${encodeURIComponent(conversation)}`,
        space,
      );
      if (!granted(verified) || verified.bot !== bot || verified.conversation.id !== conversation)
        throw Error(denied);
      return result.turns;
    },
    onSaved: (items, before) => {
      show((prev) => [...items, ...(before && prev ? prev : [])]);
      setMore(items.length === 60);
    },
    onFailed: () => {
      show(undefined);
      refresh();
    },
    failed: denied,
  });
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="min-w-40 flex-1"
          aria-label="查阅原因"
          maxLength={180}
          placeholder="查阅原因（必填，计入审计）"
          disabled={inspect.pending}
          value={reason}
          onChange={(event) => {
            change(event.target.value);
            show(undefined);
          }}
        />
        <Button disabled={!reason.trim() || inspect.pending} onClick={() => inspect.run(undefined)}>
          查阅记录
        </Button>
      </div>
      {inspect.error ? (
        <p role="alert">{denied}</p>
      ) : inspect.pending ? (
        <p role="status">正在核验并读取…</p>
      ) : (
        turns && (
          <div
            role="log"
            aria-label="查阅记录"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto"
          >
            {more && (
              <Button variant="outline" onClick={() => inspect.run(turns[0]?.id)}>
                加载更早消息
              </Button>
            )}
            {!turns.length && "暂无消息"}
            {turns.map((turn) => (
              <article key={turn.id} className="space-y-2">
                <div className="flex gap-2">
                  {target.name}
                  <Timestamp date={turn.createdAt} />
                </div>
                <p className={bubble(false)}>{turn.text}</p>
                <p className="rounded-xl bg-tone-violet/10 p-3 whitespace-pre-wrap break-words">
                  {turn.answer ?? "暂无回复"}
                </p>
              </article>
            ))}
          </div>
        )
      )}
    </>
  );
}
