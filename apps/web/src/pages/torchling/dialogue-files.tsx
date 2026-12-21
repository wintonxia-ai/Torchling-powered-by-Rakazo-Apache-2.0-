import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { FileText, Paperclip } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ResumableUploadBar } from "../../components/doc-host/ResumableUploadBar";
import { FileCard } from "../../components/rich-preview/RichFilePreviewModal";
import { useSpaceQueries } from "../../lib/query/query";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { Timestamp } from "./ConversationPanel";
import { historyAction, useHistoryAction } from "./history-jump";

export type Message = {
  docId?: string;
  revisionId?: string;
  before?: string | null;
  replyTo?: string | null;
  quote?: string | null;
  mime?: string | null;
  size?: number | null;
  id: string;
  body: string;
  mine: boolean;
  createdAt: string;
};
export function dialogueUrl(peer: string) {
  return `/api/v1/torchling/dialogues/${encodeURIComponent(peer)}`;
}

class DialogueAccessError extends Error {}
export function dialogueErrorMessage(error: unknown) {
  if (error instanceof DialogueAccessError) return error.message;
  if (!error) return "你已无权查看此会话，请返回消息列表。";
  return "会话加载失败，请稍后重试。";
}

export async function dialoguePage(
  uid: string,
  peer: string,
  signal?: AbortSignal,
  before?: string,
  filter?: { q: string } | { around: string },
): Promise<Message[]> {
  const params = new URLSearchParams({ ...filter, ...(before ? { before } : {}) });
  const url = dialogueUrl(peer) + (params.size ? `?${params}` : "");
  const r = await fetch(url, { cache: "no-store", signal });
  const page = r.ok ? await r.json() : null;
  signal?.throwIfAborted();
  if (
    [401, 403, 404].includes(r.status) ||
    (page && (page.uid !== undefined || filter) && page.uid !== uid)
  ) {
    historyAction({ uid, channel: "human", conversation: peer, id: "", denied: true });
    throw new DialogueAccessError(
      r.status === 404
        ? "会话尚未创建，请返回消息列表重新选择同事。"
        : r.status === 401
          ? "登录已过期，请重新登录。"
          : "你无权查看此会话，请返回消息列表或联系企业管理员。",
    );
  }
  if (!page) throw Error("无法加载会话");
  const rows: Message[] = page.messages;
  if (rows[0] && page.nextBefore) rows[0].before = page.nextBefore;
  return rows;
}

export function useDialogueMessages(uid: string, peer: string) {
  const [denied, deny] = useState(false);
  useHistoryAction(uid, "human", peer, undefined, (action) => {
    if (action.denied) deny(true);
  });
  const query = useQuery({
    queryKey: ["torchling", "messages", uid, peer],
    queryFn: ({ signal }) => dialoguePage(uid, peer, signal),
    gcTime: 0,
    retry: false,
    refetchOnMount: false,
    refetchOnWindowFocus: "always",
  });
  return denied ? { ...query, data: undefined, isError: true } : query;
}

// Local files are scoped to a message. Do not fetch metadata for links pasted by a
// peer. The destination binds the space and checks access to the artifact.
function artifactPath(id: string, space: string) {
  return `/app/artifacts/${encodeURIComponent(id)}?spaceId=${encodeURIComponent(space)}`;
}
export function dialogueLinks(body: string, origin: string, space?: string | null) {
  const links = new Map<string, string>();
  for (const token of body.split(/\s+/)) {
    const path = token.startsWith(`${origin}/`) ? token.slice(origin.length) : token;
    const match =
      /^\/app\/artifacts\/([a-zA-Z0-9_-]{1,200})(?:\?spaceId=([a-zA-Z0-9_-]{1,200}))?$/.exec(path);
    if (!match?.[1]) continue;
    const target = match[2] ?? space;
    if (target) links.set(artifactPath(match[1], target), match[1]);
  }
  return links;
}

function FileCards({ links }: { links: Map<string, string> }) {
  return [...links].map(([to], index) => (
    <Link
      key={to}
      to={to}
      className="my-1 flex max-w-full items-center gap-3 rounded-xl border bg-card p-3 hover:bg-muted"
    >
      <FileText className="size-9 shrink-0 rounded-lg bg-primary/10 p-2 text-primary" />
      <span className="min-w-0 text-body-sm">
        <span className="block truncate">制品链接 {index + 1}</span>
        <span className="text-label text-muted-foreground">打开时核验空间权限</span>
      </span>
    </Link>
  ));
}
export function MessageFiles({ body }: { body: string }) {
  const space = useBoundSpaceId();
  return <FileCards links={dialogueLinks(body, window.location.origin, space)} />;
}

export function Attachment({
  message,
  peer,
  uid,
}: {
  message: Message;
  peer: string;
  uid: string;
}) {
  return (
    <FileCard
      key={uid + message.id}
      name={message.body}
      docId={message.docId}
      revisionId={message.revisionId}
      size={message.size ?? 0}
      mime={message.mime ?? ""}
      url={`${dialogueUrl(peer)}?file=${encodeURIComponent(message.id)}`}
    />
  );
}

function DialogueSearch({ uid, peer, onJump }: { uid: string; peer: string; onJump?: () => void }) {
  const [search, setSearch] = useState("");
  const [term, update] = useState("");
  const [selected, select] = useState("");
  const query = search.trim();
  useTimeout(() => update(query), term === query ? null : 220, query);
  const result = useInfiniteQuery({
    queryKey: ["torchling", "search", uid, "dialogue", peer, term],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => dialoguePage(uid, peer, signal, pageParam, { q: term }),
    getNextPageParam: (rows, _pages, _last, cursors) => {
      const next = rows[0]?.before;
      return next && !cursors.includes(next) ? next : undefined;
    },
    enabled: !!term && query === term,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
  });
  const waiting =
    query !== term || result.isPending || (result.isFetching && !result.isFetchingNextPage);
  const matches =
    !waiting && !result.isError
      ? (result.data?.pages.flatMap((page) => page.slice().reverse()) ?? [])
      : [];
  return (
    <section className="space-y-2 border-t pt-4">
      <SectionHeading variant="label">查找聊天记录</SectionHeading>
      <Input
        aria-label="搜索聊天记录"
        placeholder="搜索聊天记录"
        value={search}
        maxLength={120}
        onChange={(e) => {
          setSearch(e.target.value);
          select("");
        }}
      />
      {query && !matches.length && (
        <p role="status" className="text-body-sm text-muted-foreground">
          {waiting ? "正在查找…" : result.isError ? "暂时无法查找消息" : "暂无匹配消息"}
        </p>
      )}
      {matches.map((m) => (
        <Button
          key={m.id}
          variant="ghost"
          type="button"
          aria-pressed={selected === m.id}
          className="grid w-full justify-items-start gap-1 whitespace-normal rounded-lg border border-transparent px-2 py-2 text-start hover:bg-accent aria-pressed:border-primary/50 aria-pressed:bg-primary/10"
          style={{ height: "auto" }}
          onClick={() => {
            select(m.id);
            historyAction({ uid, channel: "human", conversation: peer, id: m.id });
            onJump?.();
          }}
        >
          <span className="line-clamp-3 w-full wrap-anywhere text-body-sm">{m.body}</span>
          <Timestamp date={m.createdAt} />
        </Button>
      ))}
      {!!matches.length && result.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          disabled={result.isFetching}
          onClick={() => void result.fetchNextPage()}
        >
          更多匹配消息
        </Button>
      )}
    </section>
  );
}

export function DialogueDetails({
  uid,
  peer,
  onJump,
}: {
  uid: string;
  peer: string;
  onJump?: () => void;
}) {
  const space = useBoundSpaceId();
  const { data, isError, refetch } = useDialogueMessages(uid, peer);
  if (isError || !data) return null;
  const links = new Map(
    data
      .filter((m) => !m.mime)
      .flatMap((m) => [...dialogueLinks(m.body, window.location.origin, space)]),
  );
  return (
    <>
      <DialogueSearch uid={uid} peer={peer} onJump={onJump} />
      <section aria-label="会话文件" className="space-y-2 border-t pt-4">
        <div className="flex items-center justify-between">
          <SectionHeading variant="label">文件</SectionHeading>
          <ResumableUploadBar
            label="会话文件"
            target={{ ownerKind: "direct_dialogue", ownerObjectId: peer, space, actor: uid }}
            onUploaded={() => void refetch()}
            className="relative min-w-0"
          />
        </div>
        {data
          .filter((m) => m.mime)
          .map((m) => (
            <Attachment uid={uid} key={m.id} message={m} peer={peer} />
          ))}
        {links.size ? (
          <FileCards links={links} />
        ) : (
          !data.some((m) => m.mime) && (
            <p className="text-body-sm text-muted-foreground">近期消息中暂无文件</p>
          )
        )}
      </section>
    </>
  );
}

export function InsertArtifactLink({
  insert,
  disabled,
}: {
  insert: (text: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const space = useBoundSpaceId();
  const queries = useSpaceQueries();
  const list = useQuery(
    queries.artifacts.listSpace.queryOptions({
      input: { limit: 20, madeByBots: false },
      enabled: !!space && open && !disabled,
      retry: false,
      gcTime: 0,
      refetchOnWindowFocus: "always",
    }),
  );
  if (!space) return null;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="插入制品链接"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Paperclip />
      </Button>
      {open && !disabled && (
        <div className="max-h-48 w-full overflow-auto rounded-xl border p-2">
          <p className="text-label text-muted-foreground">
            当前空间最近的制品，接收者仍需空间访问权限
          </p>
          {list.isError ? (
            <p role="alert">制品暂不可用</p>
          ) : list.isFetching ? (
            <p>正在读取制品…</p>
          ) : list.data?.items.length ? (
            list.data.items.map((file) => (
              <Button
                key={file.id}
                type="button"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  insert(artifactPath(file.id, space));
                  setOpen(false);
                }}
              >
                <FileText />
                <span className="truncate">{file.name}</span>
              </Button>
            ))
          ) : (
            <p>暂无可用制品</p>
          )}
        </div>
      )}
    </>
  );
}
